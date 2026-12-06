// Servicio de tareas y exámenes (fase 2, docs/plan-fase2.md). Todo pasa por withUser(): RLS limita cada consulta.
import { and, asc, eq, gt, isNull, lte, gte, sql, type SQL } from "drizzle-orm";
import { isDeepStrictEqual } from "node:util";
import { subjects, tasks } from "../db/schema";
import type { Task, TaskKind, TaskStatus } from "./api-types";
import { type Tx, withUser } from "./db";
import { ApiErr, check, day, invalid, notFound } from "./http";
import { iso } from "./subjects";

const KINDS: readonly TaskKind[] = ["task", "exam"];
export const STATUSES: readonly TaskStatus[] = ["todo", "doing", "done"];
const MAX_RANGE_DAYS = 62;

type Row = typeof tasks.$inferSelect;
export const toTask = (r: Row): Task => ({
  id: r.id,
  subject_id: r.subjectId,
  kind: r.kind,
  title: r.title,
  notes: r.notes,
  due_date: r.dueDate,
  due_time: r.dueTime?.slice(0, 5) ?? null, // Postgres da "HH:MM:SS"; el contrato es "HH:MM"
  status: r.status,
  position: r.position,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});
const alive = isNull(tasks.deletedAt);

/** Materia para asignar: ajena (no se ve) → 404; propia en la papelera → 400. */
export async function assertSubject(tx: Tx, id: string | null | undefined, lock = true) {
  if (!id) return;
  // FOR SHARE: quien crea algo en la materia sin tomar lockUser (tareas, lecturas, documentos) espera a una papelera en
  // curso y ve la materia ya borrada; si no, lo nuevo queda vivo en una materia en la papelera. Una lectura no lo necesita.
  const q = tx.select({ deletedAt: subjects.deletedAt }).from(subjects).where(eq(subjects.id, id));
  const [s] = await (lock ? q.for("share") : q);
  if (!s) throw notFound();
  if (s.deletedAt) throw invalid({ subject_id: "la materia está en la papelera" });
}

/** Filtros y rango (calendario) o paginación por cursor (tabla). Comparte forma con lecturas. */
export function listQuery(q: Record<string, string | undefined>, statuses: readonly string[]) {
  const v = check(q);
  const from = v.dateOrNull("from");
  const to = v.dateOrNull("to");
  const subjectId = v.uuidOpt("subject_id");
  const status = q.status === undefined ? undefined : v.oneOf("status", statuses);
  const limit = q.limit === undefined ? 50 : Number(q.limit);
  const cursor = v.uuidOpt("cursor");
  v.done();
  const fields: Record<string, string> = {};
  if ((from === undefined) !== (to === undefined)) fields[from === undefined ? "from" : "to"] = "from y to van juntos";
  else if (from && to) {
    const days = (day(to)! - day(from)!) / 86_400_000 + 1;
    if (days < 1) fields.to = "debe ser igual o posterior a from";
    else if (days > MAX_RANGE_DAYS) fields.to = `el rango es de ${MAX_RANGE_DAYS} días como máximo`;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) fields.limit = "entero de 1 a 200";
  if (Object.keys(fields).length) throw invalid(fields);
  return { from, to, subjectId, status, limit, cursor };
}

export async function list(userId: string, q: Record<string, string | undefined>) {
  const { from, to, subjectId, status, limit, cursor } = listQuery(q, STATUSES);
  const v = check(q);
  const kind = q.kind === undefined ? undefined : v.oneOf("kind", KINDS);
  v.done();
  return withUser(userId, async (tx) => {
    const where: (SQL | undefined)[] = [alive];
    if (subjectId) where.push(eq(tasks.subjectId, subjectId));
    if (status) where.push(eq(tasks.status, status as TaskStatus));
    if (kind) where.push(eq(tasks.kind, kind));
    if (from && to) {
      // Calendario: todo el rango de una vez, por día y hora.
      where.push(gte(tasks.dueDate, from), lte(tasks.dueDate, to));
      const rows = await tx.select().from(tasks).where(and(...where))
        .orderBy(asc(tasks.dueDate), sql`${tasks.dueTime} nulls first`, asc(tasks.position));
      return { items: rows.map(toTask), next_cursor: null };
    }
    // Tabla: por id (UUIDv7, ordenado por tiempo de creación), de a `limit`.
    if (cursor) where.push(gt(tasks.id, cursor));
    const rows = await tx.select().from(tasks).where(and(...where)).orderBy(asc(tasks.id)).limit(limit + 1);
    const items = rows.slice(0, limit).map(toTask);
    return { items, next_cursor: rows.length > limit ? items.at(-1)!.id : null };
  });
}

export async function create(userId: string, body: unknown): Promise<{ task: Task; created: boolean }> {
  const v = check(body);
  const values = {
    id: v.uuid("id"),
    kind: v.oneOf("kind", KINDS),
    title: v.str("title", 1, 300),
    position: v.position(),
    subjectId: v.uuidOrNull("subject_id") ?? null,
    notes: v.strOpt("notes", 0, 20000) ?? "",
    dueDate: v.dateOrNull("due_date") ?? null,
    dueTime: v.timeOrNull("due_time") ?? null,
    status: (body as Record<string, unknown> | null)?.status === undefined ? ("todo" as const) : v.oneOf("status", STATUSES),
  };
  v.done();
  if (values.dueTime && !values.dueDate) throw invalid({ due_time: "solo con due_date" });
  return withUser(userId, async (tx) => {
    await assertSubject(tx, values.subjectId);
    const [row] = await tx.insert(tasks).values({ ...values, userId }).onConflictDoNothing({ target: tasks.id }).returning();
    if (row) return { task: toTask(row), created: true };
    // El id ya existe: es un reintento si es nuestro, está vivo y trae los mismos datos.
    const [prev] = await tx.select().from(tasks).where(eq(tasks.id, values.id));
    const same = prev && !prev.deletedAt && isDeepStrictEqual(pick(toTask(prev)), pick(toTask({ ...prev, ...values })));
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { task: toTask(prev), created: false };
  });
}
const pick = ({ created_at: _c, updated_at: _u, ...rest }: Task) => rest; // eslint-disable-line @typescript-eslint/no-unused-vars

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const patch = {
    kind: (body as Record<string, unknown> | null)?.kind === undefined ? undefined : v.oneOf("kind", KINDS),
    title: v.strOpt("title", 1, 300),
    position: v.positionOpt(),
    subjectId: v.uuidOrNull("subject_id"),
    notes: v.strOpt("notes", 0, 20000),
    dueDate: v.dateOrNull("due_date"),
    dueTime: v.timeOrNull("due_time"),
    status: (body as Record<string, unknown> | null)?.status === undefined ? undefined : v.oneOf("status", STATUSES),
  };
  v.done();
  const set = Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined)) as Partial<Row>;
  return withUser(userId, async (tx) => {
    // FOR UPDATE: la regla «hora solo con día» se valida contra el valor real aunque haya otro PATCH a la vez.
    const [cur] = await tx.select().from(tasks).where(and(eq(tasks.id, id), alive)).for("update");
    if (!cur) throw notFound();
    if (!Object.keys(set).length) return toTask(cur); // PATCH {}: sin cambios
    if (set.dueDate === null && set.dueTime === undefined) set.dueTime = null; // quitar el día quita la hora
    if ((set.dueTime === undefined ? cur.dueTime : set.dueTime) && !(set.dueDate === undefined ? cur.dueDate : set.dueDate))
      throw invalid({ due_time: "solo con due_date" });
    if (set.subjectId) await assertSubject(tx, set.subjectId);
    const [row] = await tx.update(tasks).set(set).where(eq(tasks.id, id)).returning();
    return toTask(row);
  });
}

/** Papelera. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [row] = await tx.update(tasks).set({ deletedAt: sql`now()` }).where(and(eq(tasks.id, id), alive)).returning({ id: tasks.id });
    if (!row) throw notFound();
  });
}
