// Servicio de páginas (00.2), los cuadernos de Atril: cada árbol es de una Sala, de un libro o de ninguno (sueltas); contenido de BlockNote con versión, mover y papelera.
import { isDeepStrictEqual } from "node:util";
import { generateNKeysBetween } from "fractional-indexing";
import { and, asc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { flashcards, pages, quizzes, readings, subjects } from "../db/schema";
import type { MovePage, Page, PageSummary } from "./api-types";
import { lockUser, type Tx, withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";
import { iso } from "./subjects";
import { plainText as extractText } from "./blocks";
import { contentError } from "./content";
import { detectLanguage } from "./page-text";
import { breakLinksTo, syncLinks } from "./links";

type Row = typeof pages.$inferSelect;
const toSummary = (r: Omit<Row, "content" | "plainText" | "search">): PageSummary => ({
  id: r.id,
  subject_id: r.subjectId,
  reading_id: r.readingId,
  parent_page_id: r.parentPageId,
  title: r.title,
  icon: r.icon,
  position: r.position,
  updated_at: iso(r.updatedAt),
});
const toPage = (r: Row): Page => ({ ...toSummary(r), content: r.content as unknown[], version: r.version });
const alive = isNull(pages.deletedAt);
const MAX_CONTENT = 2_000_000; // bytes; el esquema limita pg_column_size(content) a ~2 MB

const tooLarge = () => new ApiErr(413, "too_large", "La página supera los 2 MB. Las imágenes van aparte, no dentro del texto.");

/** El JSON puede caber en 2 MB y el jsonb no (pg_column_size es mayor): el CHECK de la base también es 413. */
function rethrowTooLarge(e: unknown): never {
  const pg = ((e as { cause?: unknown }).cause ?? e) as { code?: string; constraint?: string };
  if (pg?.code === "23514" && pg.constraint === "pages_content_check") throw tooLarge();
  throw e;
}

/** Postgres rechaza \u0000 en text: 400 en vez de un 500. */
function noNul(fields: Record<string, string | null | undefined>) {
  const bad = Object.entries(fields).filter(([, s]) => s?.includes("\0"));
  if (bad.length) throw invalid(Object.fromEntries(bad.map(([k]) => [k, "no puede contener el carácter NUL"])));
}

/** Crear, mover y borrar páginas, y guardar su contenido (que rehace sus enlaces), van en fila por usuario (lockUser). */
const lockTree = lockUser;

function textColumns(title: string, content: unknown[]) {
  const error = contentError(content);
  if (error) throw invalid({ content: error });
  if (Buffer.byteLength(JSON.stringify(content)) > MAX_CONTENT)
    throw tooLarge();
  const plainText = extractText(content);
  return { plainText, language: detectLanguage(`${title}\n${plainText}`) };
}

/** Dónde vive una página: en una Sala, en un libro o suelta (los dos null). Las subpáginas, donde su página. */
type Place = { subjectId: string | null; readingId: string | null };
const samePlace = (a: Place, b: Place) => a.subjectId === b.subjectId && a.readingId === b.readingId;

async function assertPlace(tx: Tx, { subjectId, readingId }: Place) {
  if (subjectId && readingId) throw invalid({ reading_id: "pasa subject_id o reading_id, no los dos" });
  const [found] = subjectId
    ? await tx.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.id, subjectId), isNull(subjects.deletedAt)))
    : readingId
      ? await tx.select({ id: readings.id }).from(readings).where(and(eq(readings.id, readingId), isNull(readings.deletedAt)))
      : [true];
  if (!found) throw notFound();
}

const loose = and(isNull(pages.subjectId), isNull(pages.readingId), alive);

/** Deja sueltas las páginas vivas de una Sala o un libro que se manda a la papelera, después de las que ya lo estaban.
 * Quien llama ya tomó lockUser. */
export async function loosen(tx: Tx, where: SQL) {
  const roots = await tx.select({ id: pages.id }).from(pages).where(and(where, alive, isNull(pages.parentPageId))).orderBy(asc(pages.position), asc(pages.id));
  const [{ last }] = await tx.select({ last: sql<string | null>`max(${pages.position})` }).from(pages).where(and(loose, isNull(pages.parentPageId)));
  const keys = generateNKeysBetween(last, null, roots.length);
  for (const [i, r] of roots.entries()) await tx.update(pages).set({ position: keys[i] }).where(eq(pages.id, r.id));
  await tx.update(pages).set({ subjectId: null, readingId: null }).where(and(where, alive));
}

async function alivePage(tx: Tx, id: string) {
  const [p] = await tx.select().from(pages).where(and(eq(pages.id, id), alive));
  return p;
}

/** La página y todos sus descendientes (incluye la propia). */
async function subtree(tx: Tx, id: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH RECURSIVE d AS (
      SELECT id FROM pages WHERE id = ${id}
      -- UNION (no UNION ALL): termina aunque un dato viejo tenga un ciclo.
      UNION SELECT p.id FROM pages p JOIN d ON p.parent_page_id = d.id
    ) SELECT id FROM d`);
  return rows.map((r) => r.id);
}

// Sin `content`: puede pesar 2 MB por página y el árbol no lo usa.
const list = (tx: Tx, where: SQL | undefined) =>
  tx.query.pages
    .findMany({ where: and(where, alive), columns: { content: false, plainText: false, search: false }, orderBy: asc(pages.position) })
    .then((rows) => rows.map(toSummary));

export function tree(userId: string, subjectId: string) {
  return withUser(userId, async (tx) => {
    await assertPlace(tx, { subjectId, readingId: null });
    return list(tx, eq(pages.subjectId, subjectId));
  });
}

/** Las páginas de un libro, o todas las del usuario. */
export function listAll(userId: string, q: Record<string, string | undefined>) {
  const v = check(q);
  const readingId = v.uuidOpt("reading_id");
  v.done();
  return withUser(userId, async (tx) => {
    if (readingId) await assertPlace(tx, { subjectId: null, readingId });
    return list(tx, readingId ? eq(pages.readingId, readingId) : undefined);
  });
}

export async function create(userId: string, body: unknown): Promise<{ page: Page; created: boolean }> {
  const v = check(body);
  const input = {
    id: v.uuid("id"),
    subjectId: v.uuidOrNull("subject_id") ?? null,
    readingId: v.uuidOrNull("reading_id") ?? null,
    parentPageId: v.uuidOrNull("parent_page_id") ?? null,
    title: v.strOpt("title") ?? "",
    icon: v.strOrNull("icon", 32) ?? null,
    position: v.position(),
    content: v.arrayOpt("content") ?? [],
  };
  v.done();
  noNul({ title: input.title, icon: input.icon });
  const text = textColumns(input.title, input.content);
  return withUser(userId, async (tx) => {
    await lockTree(tx, userId);
    await assertPlace(tx, input);
    if (input.parentPageId) {
      const parent = await alivePage(tx, input.parentPageId);
      if (!parent || !samePlace(parent, input))
        throw invalid({ parent_page_id: "la página padre no existe en ese lugar" });
    }
    const [row] = await tx
      .insert(pages)
      .values({ ...input, ...text, userId })
      .onConflictDoNothing({ target: pages.id })
      .returning()
      .catch(rethrowTooLarge);
    if (row) {
      await syncLinks(tx, userId, row.id, input.content);
      return { page: toPage(row), created: true };
    }
    const [prev] = await tx.select().from(pages).where(eq(pages.id, input.id));
    const same =
      prev &&
      !prev.deletedAt &&
      samePlace(prev, input) &&
      prev.parentPageId === input.parentPageId &&
      prev.title === input.title &&
      prev.icon === input.icon &&
      prev.position === input.position &&
      isDeepStrictEqual(prev.content, input.content);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { page: toPage(prev), created: false };
  });
}

export function get(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const p = await alivePage(tx, id);
    if (!p) throw notFound();
    return toPage(p);
  });
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const baseVersion = v.int("base_version", 1, 2_147_483_647);
  const title = v.strOpt("title");
  const icon = v.strOrNull("icon", 32);
  const content = v.arrayOpt("content");
  v.done();
  noNul({ title, icon });
  return withUser(userId, async (tx) => {
    // Con contenido se rehacen sus enlaces: en fila con las papeleras y otros guardados, antes del UPDATE de la fila.
    if (content !== undefined) await lockTree(tx, userId);
    const current = await alivePage(tx, id);
    if (!current) throw notFound();
    const set: PgUpdateSetSource<typeof pages> = { updatedAt: sql`now()` };
    if (title !== undefined) set.title = title;
    if (icon !== undefined) set.icon = icon;
    if (content !== undefined) Object.assign(set, { content }, textColumns(title ?? current.title, content));
    // El trigger sube `version` si cambian el título o el contenido.
    const [row] = await tx
      .update(pages)
      .set(set)
      .where(and(eq(pages.id, id), eq(pages.version, baseVersion), alive))
      .returning({ version: pages.version, updated_at: pages.updatedAt })
      .catch(rethrowTooLarge);
    if (!row) {
      // Se relee: `current` es de antes del UPDATE y otra petición pudo subir la versión entretanto.
      const latest = await alivePage(tx, id);
      if (!latest) throw notFound();
      throw new ApiErr(409, "version_conflict", "La página cambió desde que la abriste.", { current_version: latest.version });
    }
    // Los enlaces de la página salen de sus menciones: se rehacen con el mismo contenido que se acaba de guardar.
    if (content !== undefined) await syncLinks(tx, userId, id, content);
    return { version: row.version, updated_at: iso(row.updated_at) };
  });
}

export async function move(userId: string, id: string, body: unknown) {
  const v = check(body);
  const input: MovePage = {
    subject_id: v.uuidOrNull("subject_id"),
    reading_id: v.uuidOrNull("reading_id"),
    parent_page_id: v.uuidOrNull("parent_page_id") as string | null,
    position: v.position(),
  };
  v.done();
  // El contrato lo exige (null = raíz): sin él, la página iría a la raíz sin que el cliente lo pidiera.
  if (input.parent_page_id === undefined) throw invalid({ parent_page_id: "obligatorio: un UUID o null para la raíz" });
  return withUser(userId, async (tx) => {
    await lockTree(tx, userId);
    const page = await alivePage(tx, id);
    if (!page) throw notFound();
    // Sin subject_id ni reading_id se queda donde está; con alguno, va justo ahí (null: suelta).
    const stays = input.subject_id === undefined && input.reading_id === undefined;
    const place: Place = stays ? page : { subjectId: input.subject_id ?? null, readingId: input.reading_id ?? null };
    const moves = !samePlace(place, page);
    if (moves) await assertPlace(tx, place);
    const family = await subtree(tx, id);
    if (input.parent_page_id) {
      if (family.includes(input.parent_page_id))
        throw invalid({ parent_page_id: "no se puede mover una página dentro de sí misma o de sus subpáginas" });
      const parent = await alivePage(tx, input.parent_page_id);
      if (!parent || !samePlace(parent, place))
        throw invalid({ parent_page_id: "la página padre no existe en ese lugar" });
    }
    const [row] = await tx
      .update(pages)
      .set({ subjectId: place.subjectId, readingId: place.readingId, parentPageId: input.parent_page_id, position: input.position })
      .where(eq(pages.id, id))
      .returning();
    // Las subpáginas acompañan a la página, y sus tarjetas y quizzes también.
    if (moves) {
      await tx.update(pages).set({ subjectId: place.subjectId, readingId: place.readingId }).where(inArray(pages.id, family));
      for (const t of [flashcards, quizzes])
        await tx
          .update(t)
          .set({ subjectId: place.subjectId })
          .where(and(inArray(t.pageId, family), sql`${t.subjectId} is not distinct from ${page.subjectId}::uuid`)); // no las de otra materia ya borrada
    }
    return toSummary(row);
  });
}

/** Papelera: la página y todas sus subpáginas. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await lockTree(tx, userId);
    if (!(await alivePage(tx, id))) throw notFound();
    const family = await subtree(tx, id);
    await tx
      .update(pages)
      .set({ deletedAt: sql`now()` })
      .where(and(inArray(pages.id, family), alive));
    await breakLinksTo(tx, "page", family);
  });
}
