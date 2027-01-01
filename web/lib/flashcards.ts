// Flashcards con repaso espaciado FSRS (fase 6, docs/plan-fase6.md). Todo pasa por withUser() (RLS).
import { and, asc, eq, isNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { fsrs, type Card, type Grade } from "ts-fsrs";
import { documents, flashcardReviews, flashcards, highlights, pages, subjects } from "../db/schema";
import type { DueCount, Flashcard, FlashcardRating, FlashcardReview, FlashcardState } from "./api-types";
import { withUser, type Tx } from "./db";
import { CLOCK_SKEW_MS, timestamp } from "./focus";
import { aliveHighlight } from "./highlights";
import { ApiErr, assertTimeZone, check, invalid, notFound } from "./http";
import { firstSubject, inSubject, readingOfSource } from "./salas";
import { iso } from "./subjects";
import { assertSubject } from "./tasks";

const STATES: FlashcardState[] = ["new", "learning", "review", "relearning"];
const scheduler = fsrs(); // parámetros por defecto
const lower = (s: string | null | undefined) => s?.toLowerCase() ?? null;
const idConflict = () => new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");

/** Sala que se guarda en una tarjeta o un quiz: la del cuaderno de origen, o la elegida si no tiene origen. Lo que sale de un
 * subrayado o del cuaderno de un libro es de su libro y no guarda ninguna. El origen debe estar vivo. */
export async function resolveSubject(tx: Tx, src: { subjectId?: string | null; highlightId: string | null; pageId: string | null }) {
  if (src.highlightId && src.pageId) throw invalid({ page_id: "pasa highlight_id o page_id, no los dos" });
  const chosen = src.subjectId?.toLowerCase() ?? null;
  if (!src.highlightId && !src.pageId) {
    if (!chosen) throw invalid({ subject_id: "pasa subject_id, highlight_id o page_id" });
    await assertSubject(tx, chosen);
    return chosen;
  }
  let own: string | null = null;
  if (src.highlightId) await aliveHighlight(tx, src.highlightId);
  else {
    const [p] = await tx.select({ subjectId: pages.subjectId }).from(pages).where(and(eq(pages.id, src.pageId!), isNull(pages.deletedAt)));
    if (!p) throw notFound();
    own = p.subjectId;
  }
  if (chosen && chosen !== own) {
    const reading = readingOfSource({ highlightId: sql`${src.highlightId}::uuid`, pageId: sql`${src.pageId}::uuid` });
    const { rows } = await tx.execute<{ ok: boolean }>(sql`select ${inSubject(reading, chosen)} as ok`);
    if (!rows[0].ok) throw invalid({ subject_id: "no es la Sala del origen" });
  }
  return own;
}

/** Sala con la que se muestra: la suya o la primera de su libro. */
export const shownSubject = (t: { subjectId: SQLWrapper; highlightId: SQLWrapper; pageId: SQLWrapper }) =>
  sql<string | null>`coalesce(${t.subjectId}, ${firstSubject(readingOfSource(t))})`;
/** ¿Es de esa Sala, directamente o por alguna de las de su libro? */
export const ofSubject = (t: { subjectId: SQLWrapper; highlightId: SQLWrapper; pageId: SQLWrapper }, id: string) =>
  sql`(${t.subjectId} = ${id} or ${inSubject(readingOfSource(t), id)})`;

/** ¿El origen (subrayado, su documento o la página) está en la papelera? */
export const sourceTrashed = (t: { highlightId: SQLWrapper; pageId: SQLWrapper }) => sql<boolean>`coalesce(
  (select h.deleted_at is not null or d.deleted_at is not null from ${highlights} h join ${documents} d on d.id = h.document_id where h.id = ${t.highlightId}),
  (select p.deleted_at is not null from ${pages} p where p.id = ${t.pageId}),
  false)`;

/** El libro y la página del subrayado, o el cuaderno, del que sale la tarjeta. El título del documento es el de su libro. */
const sourceOf = sql<Flashcard["source"]>`coalesce(
  (select json_build_object('title', d.title, 'page', h.page_number) from ${highlights} h join ${documents} d on d.id = h.document_id where h.id = ${flashcards.highlightId}),
  (select json_build_object('title', p.title, 'page', null) from ${pages} p where p.id = ${flashcards.pageId}))`;

type Row = typeof flashcards.$inferSelect;
const toFlashcard = ({ f: r, subject, source, trashed }: { f: Row; subject: string | null; source: Flashcard["source"]; trashed: boolean }): Flashcard => ({
  id: r.id,
  subject_id: subject,
  front: r.front,
  back: r.back,
  highlight_id: r.highlightId,
  page_id: r.pageId,
  source,
  origin: r.origin as Flashcard["origin"],
  due: iso(r.due),
  state: STATES[r.state],
  reps: r.reps,
  lapses: r.lapses,
  source_trashed: trashed,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});

/** Tarjetas vivas, salvo las que se fueron a la papelera con su materia (así funcionaba antes de las Salas). */
const visible = and(isNull(flashcards.deletedAt), isNull(subjects.deletedAt));
const select = (tx: Tx, where: SQL | undefined) =>
  tx
    .select({ f: flashcards, subject: shownSubject(flashcards), source: sourceOf, trashed: sourceTrashed(flashcards) })
    .from(flashcards)
    .leftJoin(subjects, eq(subjects.id, flashcards.subjectId))
    .where(and(visible, where));

/** Fin del día local de `now` en `tz`: las tarjetas que vencen antes «tocan hoy». */
const endOfToday = (tz: string, now: Date) => sql`(((${now.toISOString()}::timestamptz at time zone ${tz})::date + 1)::timestamp at time zone ${tz})`;

const TS = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?([+-]\d{2}(:?\d{2})?|Z)$/; // timestamptz de Postgres
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Cursor opaco `base64url(due|id)`; false si no se entiende. */
function parseCursor(c: string): { due: string; id: string } | false {
  const [due, id, extra] = Buffer.from(c, "base64url").toString().split("|");
  return extra === undefined && id && UUID.test(id) && TS.test(due) ? { due, id: id.toLowerCase() } : false;
}

/** Lista por (due, id), de 50 en 50 por cursor. `due=today` deja solo las que vencen hasta el fin del día en `tz`. */
export async function list(userId: string, q: Record<string, string | undefined>, now = new Date()) {
  const v = check(q);
  const subjectId = v.uuidOpt("subject_id");
  const cursor = q.cursor === undefined ? null : parseCursor(q.cursor);
  if (cursor === false) throw invalid({ cursor: "cursor inválido" });
  const due = q.due === undefined ? undefined : v.oneOf("due", ["today"] as const);
  v.done();
  const tz = due ? await assertTimeZone(q.tz ?? "UTC") : null;
  return withUser(userId, async (tx) => {
    if (subjectId) await assertSubject(tx, subjectId, false);
    // El cursor trae (due, id) de la última fila: calificar o borrar esa tarjeta no mueve el punto de corte.
    const after = cursor ? sql`(${flashcards.due}, ${flashcards.id}) > (${cursor.due}::timestamptz, ${cursor.id}::uuid)` : undefined;
    const rows = await select(
      tx,
      and(subjectId ? ofSubject(flashcards, subjectId) : undefined, tz ? sql`${flashcards.due} < ${endOfToday(tz, now)}` : undefined, after),
    )
      .orderBy(asc(flashcards.due), asc(flashcards.id))
      .limit(51);
    const items = rows.slice(0, 50).map(toFlashcard);
    const last = rows[49]?.f; // `due` tal cual viene de Postgres (microsegundos): el ISO de la respuesta los recorta
    return { items, next_cursor: rows.length > 50 && last ? Buffer.from(`${last.due}|${last.id}`).toString("base64url") : null };
  });
}

export async function dueCount(userId: string, q: Record<string, string | undefined>, now = new Date()): Promise<DueCount> {
  const tz = await assertTimeZone(q.tz ?? "UTC");
  return withUser(userId, async (tx) => {
    const rows = await tx
      .select({ subject_id: shownSubject(flashcards), count: sql<number>`count(*)::int` })
      .from(flashcards)
      .leftJoin(subjects, eq(subjects.id, flashcards.subjectId))
      .where(and(visible, sql`${flashcards.due} < ${endOfToday(tz, now)}`))
      .groupBy(sql`1`)
      .orderBy(sql`1`);
    return { count: rows.reduce((n, r) => n + r.count, 0), by_subject: rows };
  });
}

/** De 1 a 20 tarjetas por pedido. Idempotente por id: repetir con los mismos datos devuelve lo creado. */
export async function create(userId: string, body: unknown): Promise<{ items: Flashcard[]; created: boolean }> {
  const v = check(body);
  const raw = v.arrayOpt("items");
  v.done();
  if (!raw || raw.length < 1 || raw.length > 20) throw invalid({ items: "de 1 a 20 tarjetas" });
  const items = raw.map((it) => {
    const c = check(it);
    const item = {
      id: c.uuid("id"),
      subjectId: c.uuidOrNull("subject_id") ?? null,
      front: c.str("front", 1, 1000),
      back: c.str("back", 1, 4000),
      highlightId: c.uuidOrNull("highlight_id") ?? null,
      pageId: c.uuidOrNull("page_id") ?? null,
      origin: c.oneOf("origin", ["ai", "manual"] as const),
    };
    c.done();
    return item;
  });
  if (new Set(items.map((i) => i.id.toLowerCase())).size !== items.length) throw invalid({ items: "ids repetidos" });

  return withUser(userId, async (tx) => {
    let created = false;
    const out: Flashcard[] = [];
    for (const it of items) {
      const subjectId = await resolveSubject(tx, it);
      const values = { ...it, userId, subjectId };
      const [row] = await tx.insert(flashcards).values(values).onConflictDoNothing({ target: flashcards.id }).returning({ id: flashcards.id });
      if (row) created = true;
      else {
        const [prev] = await tx.select().from(flashcards).where(eq(flashcards.id, it.id));
        const same =
          prev &&
          !prev.deletedAt &&
          prev.front === it.front &&
          prev.back === it.back &&
          prev.origin === it.origin &&
          prev.subjectId === subjectId &&
          prev.highlightId === lower(it.highlightId) &&
          prev.pageId === lower(it.pageId);
        if (!same) throw idConflict();
      }
      const [r] = await select(tx, eq(flashcards.id, it.id));
      out.push(toFlashcard(r));
    }
    return { items: out, created };
  });
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const front = v.strOpt("front", 1, 1000);
  const back = v.strOpt("back", 1, 4000);
  v.done();
  if (front === undefined && back === undefined) throw invalid({ body: "pasa front o back" });
  return withUser(userId, async (tx) => {
    const [row] = await tx
      .update(flashcards)
      .set({ ...(front !== undefined && { front }), ...(back !== undefined && { back }) })
      .where(and(eq(flashcards.id, id), isNull(flashcards.deletedAt), sql`not exists (select 1 from ${subjects} s where s.id = ${flashcards.subjectId} and s.deleted_at is not null)`))
      .returning({ id: flashcards.id });
    if (!row) throw notFound();
    const [r] = await select(tx, eq(flashcards.id, id));
    return toFlashcard(r);
  });
}

export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [row] = await tx
      .update(flashcards)
      .set({ deletedAt: sql`now()` })
      .where(and(eq(flashcards.id, id), isNull(flashcards.deletedAt)))
      .returning({ id: flashcards.id });
    if (!row) throw notFound();
  });
}

const toCard = (r: Row): Card => ({
  due: new Date(r.due),
  stability: r.stability,
  difficulty: r.difficulty,
  scheduled_days: r.scheduledDays,
  learning_steps: r.learningSteps,
  reps: r.reps,
  lapses: r.lapses,
  state: r.state as Card["state"],
  last_review: r.lastReview ? new Date(r.lastReview) : undefined,
});
const toReview = (r: typeof flashcardReviews.$inferSelect): FlashcardReview => ({
  id: r.id,
  flashcard_id: r.flashcardId,
  rating: r.rating as FlashcardRating,
  reviewed_at: iso(r.reviewedAt),
});

/** Califica una tarjeta: FSRS calcula el próximo repaso en el servidor. Idempotente por el id del repaso. */
export async function review(userId: string, cardId: string, body: unknown, now = Date.now()) {
  const v = check(body);
  const id = v.uuid("id");
  const rating = v.int("rating", 1, 4) as FlashcardRating;
  const at = timestamp((body as Record<string, unknown> | null)?.reviewed_at);
  v.done();
  if (at === null) throw invalid({ reviewed_at: "fecha ISO 8601 con hora y zona" });
  if (at > now + CLOCK_SKEW_MS) throw invalid({ reviewed_at: "no puede estar en el futuro" });

  return withUser(userId, async (tx) => {
    const [card] = await tx
      .select({ f: flashcards })
      .from(flashcards)
      .leftJoin(subjects, eq(subjects.id, flashcards.subjectId))
      .where(and(eq(flashcards.id, cardId), visible))
      .for("update", { of: flashcards });
    if (!card) throw notFound();
    const [prev] = await tx.select().from(flashcardReviews).where(eq(flashcardReviews.id, id));
    if (prev) {
      if (prev.flashcardId !== cardId.toLowerCase() || prev.rating !== rating || Date.parse(prev.reviewedAt) !== at) throw idConflict();
      const [r] = await select(tx, eq(flashcards.id, cardId));
      return { flashcard: toFlashcard(r), review: toReview(prev), created: false };
    }
    if (card.f.lastReview && at < Date.parse(card.f.lastReview)) throw invalid({ reviewed_at: "anterior al último repaso" });
    if (at < Date.parse(card.f.createdAt) - CLOCK_SKEW_MS) throw invalid({ reviewed_at: "anterior a la creación de la tarjeta" });

    const next = scheduler.next(toCard(card.f), new Date(at), rating as Grade).card;
    const f = card.f; // estado anterior, para poder deshacer
    const state = { due: f.due, stability: f.stability, difficulty: f.difficulty, scheduled_days: f.scheduledDays, learning_steps: f.learningSteps, reps: f.reps, lapses: f.lapses, state: f.state, last_review: f.lastReview };
    const [rev] = await tx
      .insert(flashcardReviews)
      .values({ id, userId, flashcardId: cardId, rating, reviewedAt: new Date(at).toISOString(), prev: state })
      .onConflictDoNothing({ target: flashcardReviews.id })
      .returning();
    if (!rev) throw idConflict(); // el id ya existe y no es visible: de otro usuario
    await tx
      .update(flashcards)
      .set({
        due: next.due.toISOString(),
        stability: next.stability,
        difficulty: next.difficulty,
        scheduledDays: next.scheduled_days,
        learningSteps: next.learning_steps,
        reps: next.reps,
        lapses: next.lapses,
        state: next.state,
        lastReview: new Date(at).toISOString(),
      })
      .where(eq(flashcards.id, cardId));
    const [r] = await select(tx, eq(flashcards.id, cardId));
    return { flashcard: toFlashcard(r), review: toReview(rev), created: true };
  });
}
