// Servicio de materias, las Salas de Atril (00.2, docs/plan-lectores.md). Todo pasa por withUser(): RLS limita cada consulta al usuario.
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { flashcards, notes, pages, quizzes, subjectReadings, subjects, tasks } from "../db/schema";
import type { CreateSubject, Subject, UpdateSubject } from "./api-types";
import { lockUser, withUser } from "./db";
import { ApiErr, check, notFound } from "./http";
import { loosen } from "./pages";

type Row = typeof subjects.$inferSelect;
// Postgres devuelve "2026-11-30 23:22:13.84+00"; el contrato pide ISO 8601 UTC.
export const iso = (ts: string) => new Date(ts).toISOString();
const toSubject = (r: Row): Subject => ({
  id: r.id,
  name: r.name,
  color: r.color,
  icon: r.icon,
  position: r.position,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});
const alive = isNull(subjects.deletedAt);

export function list(userId: string) {
  return withUser(userId, async (tx) =>
    (await tx.select().from(subjects).where(alive).orderBy(asc(subjects.position))).map(toSubject),
  );
}

export async function create(userId: string, body: unknown): Promise<{ subject: Subject; created: boolean }> {
  const v = check(body);
  const input: CreateSubject = {
    id: v.uuid("id"),
    name: v.str("name", 1, 120),
    color: v.hexOrNull("color") ?? undefined,
    icon: v.strOpt("icon", 0, 32),
    position: v.position(),
  };
  v.done();
  return withUser(userId, async (tx) => {
    const values = { ...input, color: input.color ?? null, icon: input.icon ?? null, userId };
    const [row] = await tx.insert(subjects).values(values).onConflictDoNothing({ target: subjects.id }).returning();
    if (row) return { subject: toSubject(row), created: true };
    // El id ya existe: es un reintento si es nuestro, está vivo y trae los mismos datos.
    const [prev] = await tx.select().from(subjects).where(eq(subjects.id, input.id));
    const same =
      prev &&
      !prev.deletedAt &&
      prev.name === values.name &&
      prev.color === values.color &&
      prev.icon === values.icon &&
      prev.position === values.position;
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { subject: toSubject(prev), created: false };
  });
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const patch: UpdateSubject = {
    name: v.strOpt("name", 1, 120),
    color: v.hexOrNull("color"),
    icon: v.strOrNull("icon", 32),
    position: v.positionOpt(),
  };
  v.done();
  const set = Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined));
  return withUser(userId, async (tx) => {
    const where = and(eq(subjects.id, id), alive);
    // Sin campos no hay nada que cambiar: se devuelve la materia tal cual (o 404 si no es tuya).
    const [row] = Object.keys(set).length
      ? await tx.update(subjects).set(set).where(where).returning()
      : await tx.select().from(subjects).where(where);
    if (!row) throw notFound();
    return toSubject(row);
  });
}

/** Papelera: solo la Sala. Sus libros siguen en la biblioteca, y lo que era suyo (cuadernos, tareas, tarjetas, quizzes y
 * notas sueltas) se queda sin Sala. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    // En fila con crear páginas, guardar su contenido, enlazar y las otras papeleras del usuario (lockUser).
    await lockUser(tx, userId);
    const [row] = await tx.update(subjects).set({ deletedAt: sql`now()` }).where(and(eq(subjects.id, id), alive)).returning({ id: subjects.id });
    if (!row) throw notFound();
    await tx.delete(subjectReadings).where(eq(subjectReadings.subjectId, id));
    await loosen(tx, eq(pages.subjectId, id));
    for (const t of [tasks, flashcards, quizzes, notes]) await tx.update(t).set({ subjectId: null }).where(and(eq(t.subjectId, id), isNull(t.deletedAt)));
  });
}
