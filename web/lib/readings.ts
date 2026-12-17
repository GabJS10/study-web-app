// Servicio de lecturas (fase 2, docs/plan-fase2.md). Todo pasa por withUser(): RLS limita cada consulta.
import { and, asc, eq, gt, gte, isNull, lte, sql, type SQL } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { documents, readingLog, readings } from "../db/schema";
import type { Reading, ReadingStatus } from "./api-types";
import { type Tx, withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";
import { iso } from "./subjects";
import { assertSubject, listQuery } from "./tasks";

const STATUSES: readonly ReadingStatus[] = ["to_read", "reading", "done"];
const MAX_PAGES = 100_000;

type Row = typeof readings.$inferSelect;
export const toReading = (r: Row): Reading => ({
  id: r.id,
  subject_id: r.subjectId,
  document_id: r.documentId,
  title: r.title,
  author: r.author,
  total_pages: r.totalPages,
  pages_read: r.pagesRead,
  status: r.status,
  target_date: r.targetDate,
  position: r.position,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});
const alive = isNull(readings.deletedAt);

/** Documento para enlazar: ajeno (no se ve) → 404; propio en la papelera → 400. */
async function assertDocument(tx: Tx, id: string | null | undefined) {
  if (!id) return;
  const [d] = await tx.select({ deletedAt: documents.deletedAt }).from(documents).where(eq(documents.id, id));
  if (!d) throw notFound();
  if (d.deletedAt) throw invalid({ document_id: "el documento está en la papelera" });
}

/** Páginas coherentes; al pasar a "leída" sin páginas leídas, se completan con el total. */
/** `fill`: la lectura pasa a «leída» sin páginas leídas → se completan con el total (solo en esa transición). */
function settlePages(r: Pick<Row, "totalPages" | "pagesRead" | "status">, fill: boolean) {
  if (fill && r.status === "done" && r.pagesRead === 0 && r.totalPages) r.pagesRead = r.totalPages;
  if (r.totalPages !== null && r.pagesRead > r.totalPages) throw invalid({ pages_read: "no puede pasar de total_pages" });
}

const statusOf = (v: ReturnType<typeof check>, body: unknown) =>
  (body as Record<string, unknown> | null)?.status === undefined ? undefined : v.oneOf("status", STATUSES);
const intOrNull = (v: ReturnType<typeof check>, body: unknown, k: string, min: number) => {
  const x = (body as Record<string, unknown> | null)?.[k];
  return x === undefined || x === null ? (x as null | undefined) : v.int(k, min, MAX_PAGES);
};

/** Mismos filtros que las tareas; el rango se aplica a target_date (calendario). */
export async function list(userId: string, q: Record<string, string | undefined>) {
  const { from, to, subjectId, status, limit, cursor } = listQuery(q, STATUSES);
  return withUser(userId, async (tx) => {
    const where: (SQL | undefined)[] = [alive];
    if (subjectId) where.push(eq(readings.subjectId, subjectId));
    if (status) where.push(eq(readings.status, status as ReadingStatus));
    if (from && to) {
      where.push(gte(readings.targetDate, from), lte(readings.targetDate, to));
      const rows = await tx.select().from(readings).where(and(...where)).orderBy(asc(readings.targetDate), asc(readings.position));
      return { items: rows.map(toReading), next_cursor: null };
    }
    if (cursor) where.push(gt(readings.id, cursor));
    const rows = await tx.select().from(readings).where(and(...where)).orderBy(asc(readings.id)).limit(limit + 1);
    const items = rows.slice(0, limit).map(toReading);
    return { items, next_cursor: rows.length > limit ? items.at(-1)!.id : null };
  });
}

export async function create(userId: string, body: unknown): Promise<{ reading: Reading; created: boolean }> {
  const v = check(body);
  const values = {
    id: v.uuid("id"),
    title: v.str("title", 1, 300),
    position: v.position(),
    subjectId: v.uuidOrNull("subject_id") ?? null,
    documentId: v.uuidOrNull("document_id") ?? null,
    author: v.strOrNull("author", 300) ?? null,
    totalPages: intOrNull(v, body, "total_pages", 1) ?? null,
    pagesRead: intOrNull(v, body, "pages_read", 0) ?? 0,
    status: statusOf(v, body) ?? "to_read",
    targetDate: v.dateOrNull("target_date") ?? null,
  };
  v.done();
  settlePages(values, values.pagesRead === 0);
  return withUser(userId, async (tx) => {
    await assertSubject(tx, values.subjectId);
    await assertDocument(tx, values.documentId);
    const [row] = await tx.insert(readings).values({ ...values, userId }).onConflictDoNothing({ target: readings.id }).returning();
    if (row) return { reading: toReading(row), created: true };
    const [prev] = await tx.select().from(readings).where(eq(readings.id, values.id));
    const same = prev && !prev.deletedAt && isDeepStrictEqual(pick(toReading(prev)), pick(toReading({ ...prev, ...values })));
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { reading: toReading(prev), created: false };
  });
}
const pick = ({ created_at: _c, updated_at: _u, ...rest }: Reading) => rest; // eslint-disable-line @typescript-eslint/no-unused-vars

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const patch = {
    title: v.strOpt("title", 1, 300),
    position: v.positionOpt(),
    subjectId: v.uuidOrNull("subject_id"),
    documentId: v.uuidOrNull("document_id"),
    author: v.strOrNull("author", 300),
    totalPages: intOrNull(v, body, "total_pages", 1),
    pagesRead: (body as Record<string, unknown> | null)?.pages_read === undefined ? undefined : v.int("pages_read", 0, MAX_PAGES),
    status: statusOf(v, body),
    targetDate: v.dateOrNull("target_date"),
  };
  v.done();
  const set = Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined)) as Partial<Row>;
  return withUser(userId, async (tx) => {
    // FOR UPDATE: dos PATCH simultáneos se validan uno tras otro contra el valor real (sin 500 ni cambios perdidos).
    const [cur] = await tx.select().from(readings).where(and(eq(readings.id, id), alive)).for("update");
    if (!cur) throw notFound();
    if (!Object.keys(set).length) return toReading(cur); // PATCH {}: sin cambios
    const next = { totalPages: cur.totalPages, pagesRead: cur.pagesRead, status: cur.status, ...set };
    settlePages(next, set.status === "done" && cur.status !== "done" && set.pagesRead === undefined);
    if (next.pagesRead !== cur.pagesRead) set.pagesRead = next.pagesRead; // solo si cambia: no pisar con un valor viejo
    if (set.subjectId) await assertSubject(tx, set.subjectId);
    if (set.documentId) await assertDocument(tx, set.documentId);
    const [row] = await tx.update(readings).set(set).where(eq(readings.id, id)).returning();
    // Historial para «páginas leídas hoy» en Hoy: la diferencia, también si se corrige hacia atrás.
    if (row.pagesRead !== cur.pagesRead) await tx.insert(readingLog).values({ userId, readingId: id, pages: row.pagesRead - cur.pagesRead });
    return toReading(row);
  });
}

/** Papelera. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [row] = await tx.update(readings).set({ deletedAt: sql`now()` }).where(and(eq(readings.id, id), alive)).returning({ id: readings.id });
    if (!row) throw notFound();
  });
}
