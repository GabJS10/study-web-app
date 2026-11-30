// Servicio de materias (00.2). Todo pasa por withUser(): RLS limita cada consulta al usuario.
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { documents, pages, subjects } from "../db/schema";
import type { CreateSubject, Subject, UpdateSubject } from "./api-types";
import { withUser } from "./db";
import { ApiErr, check, notFound } from "./http";

type Row = typeof subjects.$inferSelect;
const toSubject = (r: Row): Subject => ({
  id: r.id,
  name: r.name,
  color: r.color,
  icon: r.icon,
  position: r.position,
  created_at: r.createdAt,
  updated_at: r.updatedAt,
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
    color: v.strOpt("color", 0, 32),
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
    color: v.strOrNull("color", 32),
    icon: v.strOrNull("icon", 32),
    position: v.positionOpt(),
  };
  v.done();
  return withUser(userId, async (tx) => {
    const [row] = await tx
      .update(subjects)
      .set(Object.fromEntries(Object.entries(patch).filter(([, x]) => x !== undefined)))
      .where(and(eq(subjects.id, id), alive))
      .returning();
    if (!row) throw notFound();
    return toSubject(row);
  });
}

/** Papelera: la materia, sus páginas y sus documentos. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const now = sql`now()`;
    const [row] = await tx
      .update(subjects)
      .set({ deletedAt: now })
      .where(and(eq(subjects.id, id), alive))
      .returning({ id: subjects.id });
    if (!row) throw notFound();
    await tx.update(pages).set({ deletedAt: now }).where(and(eq(pages.subjectId, id), isNull(pages.deletedAt)));
    await tx.update(documents).set({ deletedAt: now }).where(and(eq(documents.subjectId, id), isNull(documents.deletedAt)));
  });
}
