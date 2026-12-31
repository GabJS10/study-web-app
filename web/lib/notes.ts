// Notas (fase 5, 00.2): texto plano, sueltas en una materia o de un subrayado (y entonces, de su libro). Todo pasa por withUser() (RLS).
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { documents, highlights, notes } from "../db/schema";
import type { Note } from "./api-types";
import { lockUser, withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";
import { aliveHighlight } from "./highlights";
import { breakLinksTo } from "./links";
import { detectLanguage } from "./page-text";
import { inSubject, readingOfDocument } from "./salas";
import { iso } from "./subjects";
import { assertSubject } from "./tasks";

type Row = typeof notes.$inferSelect;
const toNote = (r: Row): Note => ({
  id: r.id,
  subject_id: r.subjectId,
  highlight_id: r.highlightId,
  body: r.body,
  origin: r.origin,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});
const alive = isNull(notes.deletedAt);

/** Notas de un subrayado, de una materia o de los subrayados vivos de un documento (una de las tres), de 50 en 50 por cursor. */
export async function list(userId: string, q: Record<string, string | undefined>) {
  const v = check(q);
  const highlightId = v.uuidOpt("highlight_id");
  const subjectId = v.uuidOpt("subject_id");
  const documentId = v.uuidOpt("document_id");
  const cursor = v.uuidOpt("cursor");
  const limit = q.limit === undefined ? 50 : Number(q.limit);
  v.done();
  if ([highlightId, subjectId, documentId].filter(Boolean).length !== 1)
    throw invalid({ highlight_id: "pasa highlight_id, subject_id o document_id (uno de los tres)" });
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw invalid({ limit: "entero de 1 a 200" });
  return withUser(userId, async (tx) => {
    if (highlightId) await aliveHighlight(tx, highlightId);
    else if (subjectId) await assertSubject(tx, subjectId);
    else {
      const [d] = await tx.select({ id: documents.id }).from(documents).where(and(eq(documents.id, documentId!), isNull(documents.deletedAt)));
      if (!d) throw notFound();
    }
    const of = highlightId
      ? eq(notes.highlightId, highlightId)
      : subjectId
        ? or(eq(notes.subjectId, subjectId), inSubject(sql`(select ${readingOfDocument(sql`h_.document_id`)} from highlights h_ where h_.id = ${notes.highlightId})`, subjectId))
        : inArray(
            notes.highlightId,
            tx
              .select({ id: highlights.id })
              .from(highlights)
              .where(and(eq(highlights.documentId, documentId!), isNull(highlights.deletedAt))),
          );
    const rows = await tx
      .select()
      .from(notes)
      .where(and(alive, of, cursor ? gt(notes.id, cursor) : undefined))
      .orderBy(asc(notes.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit).map(toNote);
    return { items, next_cursor: rows.length > limit ? items.at(-1)!.id : null };
  });
}

export async function create(userId: string, body: unknown): Promise<{ note: Note; created: boolean }> {
  const v = check(body);
  const id = v.uuid("id");
  const text = v.str("body", 1, 20_000);
  const highlightId = v.uuidOrNull("highlight_id") ?? null;
  let subjectId = v.uuidOrNull("subject_id") ?? null;
  v.done();
  if (!highlightId && !subjectId) throw invalid({ subject_id: "pasa highlight_id o subject_id" });
  return withUser(userId, async (tx) => {
    // En fila con las papeleras: la del subrayado o la de la materia también mandan sus notas.
    await lockUser(tx, userId);
    if (highlightId) {
      const { h } = await aliveHighlight(tx, highlightId);
      if (subjectId) {
        const { rows } = await tx.execute<{ ok: boolean }>(sql`select ${inSubject(readingOfDocument(sql`${h.documentId}::uuid`), subjectId)} as ok`);
        if (!rows[0].ok) throw invalid({ subject_id: "no es la materia del documento del subrayado" });
      }
      subjectId = null; // las Salas son las de su libro
    }
    await assertSubject(tx, subjectId);
    const values = { id, userId, body: text, highlightId, subjectId, language: detectLanguage(text) };
    const [row] = await tx.insert(notes).values(values).onConflictDoNothing({ target: notes.id }).returning();
    if (row) return { note: toNote(row), created: true };
    const [prev] = await tx.select().from(notes).where(eq(notes.id, id));
    const same = prev && !prev.deletedAt && prev.body === text && prev.highlightId === (highlightId?.toLowerCase() ?? null) && prev.subjectId === (subjectId?.toLowerCase() ?? null);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { note: toNote(prev), created: false };
  });
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const text = v.str("body", 1, 20_000);
  v.done();
  return withUser(userId, async (tx) => {
    const [row] = await tx
      .update(notes)
      .set({ body: text, language: detectLanguage(text) })
      .where(and(eq(notes.id, id), alive))
      .returning();
    if (!row) throw notFound();
    return toNote(row);
  });
}

/** Papelera: la nota; los enlaces que llegan a ella quedan rotos. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await lockUser(tx, userId); // papelera: en fila con quien escribe enlaces
    const [row] = await tx.update(notes).set({ deletedAt: sql`now()` }).where(and(eq(notes.id, id), alive)).returning({ id: notes.id });
    if (!row) throw notFound();
    await breakLinksTo(tx, "note", [id]);
  });
}
