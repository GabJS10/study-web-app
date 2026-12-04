// Servicio de materias (00.2). Todo pasa por withUser(): RLS limita cada consulta al usuario.
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { documents, highlights, notes, pages, readings, subjects, tasks } from "../db/schema";
import type { CreateSubject, Subject, UpdateSubject } from "./api-types";
import { withUser } from "./db";
import { ApiErr, check, notFound } from "./http";
import { breakLinksTo } from "./links";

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

/** Papelera: la materia, sus páginas y sus documentos. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    // Mismo candado que pages.ts (lockTree): mandar la materia a la papelera no puede cruzarse con crear una página en ella.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pages:${userId}`}))`);
    const now = sql`now()`;
    const [row] = await tx
      .update(subjects)
      .set({ deletedAt: now })
      .where(and(eq(subjects.id, id), alive))
      .returning({ id: subjects.id });
    if (!row) throw notFound();
    await tx.update(pages).set({ deletedAt: now }).where(and(eq(pages.subjectId, id), isNull(pages.deletedAt)));
    await tx.update(documents).set({ deletedAt: now }).where(and(eq(documents.subjectId, id), isNull(documents.deletedAt)));
    await tx.update(tasks).set({ deletedAt: now }).where(and(eq(tasks.subjectId, id), isNull(tasks.deletedAt)));
    await tx.update(readings).set({ deletedAt: now }).where(and(eq(readings.subjectId, id), isNull(readings.deletedAt)));
    await tx.update(notes).set({ deletedAt: now }).where(and(eq(notes.subjectId, id), isNull(notes.deletedAt)));
    // Todo lo de la materia queda en la papelera: los enlaces que llegan a eso quedan rotos.
    const docs = tx.select({ id: documents.id }).from(documents).where(eq(documents.subjectId, id));
    await breakLinksTo(tx, "page", tx.select({ id: pages.id }).from(pages).where(eq(pages.subjectId, id)).getSQL());
    await breakLinksTo(tx, "document", docs.getSQL());
    await breakLinksTo(tx, "highlight", tx.select({ id: highlights.id }).from(highlights).where(inArray(highlights.documentId, docs)).getSQL());
    await breakLinksTo(tx, "note", tx.select({ id: notes.id }).from(notes).where(eq(notes.subjectId, id)).getSQL());
  });
}
