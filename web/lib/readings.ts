// Servicio de libros (docs/plan-lectores.md): `readings` es la ficha de un libro, con o sin PDF. La de un PDF la crea la
// subida (documents.createUpload); aquí se crean las de los libros en papel. Todo pasa por withUser(): RLS limita cada consulta.
import { and, asc, eq, gt, gte, isNull, lte, notInArray, sql, type SQL } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { documents, pages, readingLog, readings, subjectReadings } from "../db/schema";
import type { Reading, ReadingStatus } from "./api-types";
import { lockUser, type Tx, withUser } from "./db";
import { trash as trashDocument } from "./documents";
import { ApiErr, check, invalid, isUuid, notFound } from "./http";
import { loosen } from "./pages";
import { inSubject, subjectsOf } from "./salas";
import { iso } from "./subjects";
import { assertSubject, listQuery } from "./tasks";

const STATUSES: readonly ReadingStatus[] = ["to_read", "reading", "done"];
const MAX_PAGES = 100_000;
const MAX_SUBJECTS = 100; // Salas de un libro
/** En un PDF, un cambio mayor entre dos guardados es moverse por el libro, no leer: no cuenta como páginas leídas. */
const MAX_READ_STEP = 20;

type Row = typeof readings.$inferSelect;
type Full = { r: Row; pageCount: number | null; subjectIds: string[]; cover: string | null };
/** El número de páginas de un libro con PDF lo dice el PDF. */
const totalOf = (r: Pick<Row, "totalPages">, pageCount: number | null) => pageCount ?? r.totalPages;
export const toReading = ({ r, pageCount, subjectIds, cover }: Full): Reading => ({
  id: r.id,
  subject_ids: subjectIds,
  document_id: r.documentId,
  title: r.title,
  author: r.author,
  total_pages: totalOf(r, pageCount),
  pages_read: r.pagesRead,
  page_offset: r.pageOffset,
  status: r.status,
  favorite: r.favorite,
  target_date: r.targetDate,
  last_read_at: r.lastReadAt && iso(r.lastReadAt),
  cover_url: cover && `/api/v1/images/${cover}`,
  cover_color: r.coverColor,
  position: r.position,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});
const alive = isNull(readings.deletedAt);

export const columns = {
  r: readings,
  pageCount: documents.pageCount,
  subjectIds: subjectsOf(readings.id),
  cover: sql<string | null>`(select i.id from images i where i.reading_id = ${readings.id} and i.uploaded order by i.created_at desc, i.id desc limit 1)`,
};
const select = (tx: Tx, where: SQL | undefined) =>
  tx.select(columns).from(readings).leftJoin(documents, eq(documents.id, readings.documentId)).where(where);
async function one(tx: Tx, id: string) {
  const [row] = await select(tx, eq(readings.id, id));
  return toReading(row);
}

/** Libro vivo del usuario; si no, 404. */
export async function assertReading(tx: Tx, id: string | null | undefined) {
  if (!id) return;
  const [r] = await tx.select({ id: readings.id }).from(readings).where(and(eq(readings.id, id), alive));
  if (!r) throw notFound();
}

/** `fill`: el libro pasa a «leído» sin páginas leídas → se completan con el total (solo en esa transición). */
function settlePages(r: Pick<Row, "pagesRead" | "status">, total: number | null, fill: boolean) {
  if (fill && r.status === "done" && r.pagesRead === 0 && total) r.pagesRead = total;
  if (total !== null && r.pagesRead > total) throw invalid({ pages_read: "no puede pasar de total_pages" });
}

type Body = Record<string, unknown> | null;
const statusOf = (v: ReturnType<typeof check>, body: unknown) =>
  (body as Body)?.status === undefined ? undefined : v.oneOf("status", STATUSES);
const intOrNull = (v: ReturnType<typeof check>, body: unknown, k: string, min: number) => {
  const x = (body as Body)?.[k];
  return x === undefined || x === null ? (x as null | undefined) : v.int(k, min, MAX_PAGES);
};
/** Lista de Salas sin repetir; ausente → undefined. */
function subjectIdsOf(v: ReturnType<typeof check>) {
  const ids = v.arrayOpt("subject_ids");
  if (!Array.isArray(ids)) return undefined; // si vino mal, done() ya da el 400
  if (ids.length > MAX_SUBJECTS || !ids.every((x) => typeof x === "string" && isUuid(x))) throw invalid({ subject_ids: `hasta ${MAX_SUBJECTS} UUID` });
  return [...new Set(ids.map((x) => (x as string).toLowerCase()))].sort(); // en orden: dos peticiones bloquean las Salas igual
}

/** Deja el libro justo en esas Salas (ajena → 404; en la papelera → 400). */
export async function putInSubjects(tx: Tx, userId: string, readingId: string, ids: string[]) {
  for (const id of ids) await assertSubject(tx, id);
  await tx.delete(subjectReadings).where(and(eq(subjectReadings.readingId, readingId), ids.length ? notInArray(subjectReadings.subjectId, ids) : undefined));
  if (ids.length) await tx.insert(subjectReadings).values(ids.map((subjectId) => ({ userId, readingId, subjectId }))).onConflictDoNothing();
}

/** Mismos filtros que las tareas; el rango se aplica a target_date (calendario). */
export async function list(userId: string, q: Record<string, string | undefined>) {
  const { from, to, subjectId, status, limit, cursor } = listQuery(q, STATUSES);
  return withUser(userId, async (tx) => {
    const where: (SQL | undefined)[] = [alive];
    if (subjectId) where.push(inSubject(readings.id, subjectId));
    if (status) where.push(eq(readings.status, status as ReadingStatus));
    if (from && to) {
      where.push(gte(readings.targetDate, from), lte(readings.targetDate, to));
      const rows = await select(tx, and(...where)).orderBy(asc(readings.targetDate), asc(readings.position));
      return { items: rows.map(toReading), next_cursor: null };
    }
    if (cursor) where.push(gt(readings.id, cursor));
    const rows = await select(tx, and(...where)).orderBy(asc(readings.id)).limit(limit + 1);
    const items = rows.slice(0, limit).map(toReading);
    return { items, next_cursor: rows.length > limit ? items.at(-1)!.id : null };
  });
}

export function get(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await assertReading(tx, id);
    return one(tx, id);
  });
}

/** Un libro en papel. El de un PDF lo crea su subida, así que aquí no se acepta document_id. */
export async function create(userId: string, body: unknown): Promise<{ reading: Reading; created: boolean }> {
  const v = check(body);
  const subjectIds = subjectIdsOf(v) ?? [];
  const values = {
    id: v.uuid("id"),
    title: v.str("title", 1, 300),
    position: v.position(),
    author: v.strOrNull("author", 300) ?? null,
    totalPages: intOrNull(v, body, "total_pages", 1) ?? null,
    pagesRead: intOrNull(v, body, "pages_read", 0) ?? 0,
    status: statusOf(v, body) ?? "to_read",
    targetDate: v.dateOrNull("target_date") ?? null,
  };
  v.done();
  if ((body as Body)?.document_id != null) throw invalid({ document_id: "el libro de un PDF se crea al subirlo" });
  settlePages(values, values.totalPages, values.pagesRead === 0);
  return withUser(userId, async (tx) => {
    const [row] = await tx.insert(readings).values({ ...values, userId }).onConflictDoNothing({ target: readings.id }).returning({ id: readings.id });
    if (row) {
      await putInSubjects(tx, userId, values.id, subjectIds);
      return { reading: await one(tx, values.id), created: true };
    }
    const [prev] = await select(tx, eq(readings.id, values.id));
    const known = prev && Object.fromEntries(Object.keys(values).map((k) => [k, prev.r[k as keyof Row]]));
    const same = prev && !prev.r.deletedAt && !prev.r.documentId && isDeepStrictEqual([known, prev.subjectIds.toSorted()], [values, subjectIds]);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { reading: toReading(prev), created: false };
  });
}

/** El libro bloqueado y las páginas de su PDF. FOR UPDATE: dos escrituras simultáneas se validan una tras otra. */
async function lockReading(tx: Tx, id: string) {
  const [cur] = await tx.select().from(readings).where(and(eq(readings.id, id), alive)).for("update");
  if (!cur) throw notFound();
  if (!cur.documentId) return { cur, pageCount: null };
  const [d] = await tx.select({ pageCount: documents.pageCount }).from(documents).where(eq(documents.id, cur.documentId));
  return { cur, pageCount: d.pageCount };
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const subjectIds = subjectIdsOf(v);
  const patch = {
    title: v.strOpt("title", 1, 300),
    position: v.positionOpt(),
    author: v.strOrNull("author", 300),
    totalPages: intOrNull(v, body, "total_pages", 1),
    pagesRead: (body as Body)?.pages_read === undefined ? undefined : v.int("pages_read", 0, MAX_PAGES),
    status: statusOf(v, body),
    favorite: (body as Body)?.favorite === undefined ? undefined : v.bool("favorite"),
    targetDate: v.dateOrNull("target_date"),
    coverColor: v.hexOrNull("cover_color")?.toLowerCase() ?? ((body as Body)?.cover_color === null ? null : undefined),
  };
  const autorSiFalta = v.strOpt("author_if_empty", 1, 300);
  v.done();
  const set = Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined)) as Partial<Row>;
  return withUser(userId, async (tx) => {
    await lockUser(tx, userId); // en fila con la papelera: ella bloquea el PDF y luego el libro, y aquí es al revés
    const { cur, pageCount } = await lockReading(tx, id);
    if (cur.documentId && set.totalPages !== undefined) throw invalid({ total_pages: "lo dice el PDF" });
    if (autorSiFalta && !cur.author && set.author === undefined) set.author = autorSiFalta;
    if (subjectIds) await putInSubjects(tx, userId, id, subjectIds);
    if (Object.keys(set).length) {
      const next = { pagesRead: cur.pagesRead, status: cur.status, ...set };
      settlePages(next, totalOf({ totalPages: cur.totalPages, ...set }, pageCount), set.status === "done" && cur.status !== "done" && set.pagesRead === undefined);
      if (next.pagesRead !== cur.pagesRead) Object.assign(set, { pagesRead: next.pagesRead, pageOffset: 0, lastReadAt: sql`now()` }); // solo si cambia: no pisar con un valor viejo
      await tx.update(readings).set(set).where(eq(readings.id, id));
      // Las citas y la búsqueda muestran el título del PDF: es el mismo libro.
      if (set.title !== undefined && cur.documentId) await tx.update(documents).set({ title: set.title }).where(eq(documents.id, cur.documentId));
      // Historial para «páginas leídas hoy»: la diferencia, también si se corrige hacia atrás.
      if (next.pagesRead !== cur.pagesRead) await tx.insert(readingLog).values({ userId, readingId: id, pages: next.pagesRead - cur.pagesRead });
    }
    return one(tx, id);
  });
}

/** Dónde va la lectura: página y punto dentro de ella. Empieza un libro por leer, y la última página lo termina. */
export async function savePosition(userId: string, id: string, body: unknown) {
  const v = check(body);
  const page = v.int("page", 1, MAX_PAGES);
  v.done();
  const offset = (body as Body)?.offset ?? 0;
  if (typeof offset !== "number" || !(offset >= -1 && offset <= 1)) throw invalid({ offset: "número de -1 a 1" });
  return withUser(userId, async (tx) => {
    const { cur, pageCount } = await lockReading(tx, id);
    const total = totalOf(cur, pageCount);
    if (total !== null && page > total) throw invalid({ page: `de 1 a ${total}` });
    const status = page === total ? "done" : cur.status === "to_read" ? "reading" : cur.status;
    await tx.update(readings).set({ pagesRead: page, pageOffset: offset, lastReadAt: sql`now()`, status }).where(eq(readings.id, id));
    const pages = page - cur.pagesRead;
    if (pages && (!cur.documentId || Math.abs(pages) <= MAX_READ_STEP)) await tx.insert(readingLog).values({ userId, readingId: id, pages });
    return one(tx, id);
  });
}

/** Papelera: el libro con su PDF. Sus cuadernos se quedan, sueltos. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await lockUser(tx, userId); // en fila con las otras papeleras y con quien escribe enlaces
    const [cur] = await tx.select().from(readings).where(and(eq(readings.id, id), alive));
    if (!cur) throw notFound();
    if (cur.documentId) return trashDocument(tx, cur.documentId);
    await tx.update(readings).set({ deletedAt: sql`now()` }).where(eq(readings.id, id));
    await loosen(tx, eq(pages.readingId, id));
  });
}
