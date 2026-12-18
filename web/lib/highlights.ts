// Subrayados de un PDF (fase 5, 00.2) y el significado editable de sus colores. Todo pasa por withUser() (RLS).
import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { documents, highlightLabels, highlights, notes } from "../db/schema";
import type { Highlight, HighlightColor, HighlightLabels, HighlightPosition, HighlightRect } from "./api-types";
import { lockUser, type Tx, withUser } from "./db";
import { ApiErr, check, invalid, isUuid, notFound } from "./http";
import { breakLinksTo } from "./links";
import { detectLanguage } from "./page-text";
import { iso } from "./subjects";

export const COLORS: readonly HighlightColor[] = ["yellow", "green", "blue", "red", "purple"];
export const DEFAULT_LABELS: HighlightLabels = { yellow: "Definición", green: "Fórmula", blue: "Ejemplo", red: "Duda", purple: "Importante" };
const MAX_RECTS = 200;

type Row = typeof highlights.$inferSelect;
const toHighlight = (r: Row): Highlight => ({
  id: r.id,
  document_id: r.documentId,
  page_number: r.pageNumber,
  color: r.color,
  text: r.text,
  position: r.position as HighlightPosition,
  created_at: iso(r.createdAt),
  updated_at: iso(r.updatedAt),
});
const alive = isNull(highlights.deletedAt);

/** null si `p` es una posición válida en la página `page` (coordenadas normalizadas 0..1); si no, el problema. */
export function positionError(p: unknown, page: number): string | null {
  const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
  const rectOk = (r: unknown) =>
    isObj(r) &&
    ["x1", "y1", "x2", "y2", "width", "height"].every((k) => typeof r[k] === "number" && Number.isFinite(r[k]) && r[k] >= 0 && r[k] <= 1) &&
    r.pageNumber === page &&
    (r.x1 as number) < (r.x2 as number) &&
    (r.y1 as number) < (r.y2 as number);
  if (!isObj(p)) return "debe ser un objeto { boundingRect, rects, pageNumber }";
  if (p.pageNumber !== page) return "pageNumber debe ser igual a page_number";
  if (!rectOk(p.boundingRect)) return "boundingRect: números de 0 a 1 y pageNumber de la página";
  if (!Array.isArray(p.rects) || p.rects.length < 1 || p.rects.length > MAX_RECTS) return `rects: de 1 a ${MAX_RECTS} rectángulos`;
  if (!p.rects.every(rectOk)) return "rects: números de 0 a 1 y pageNumber de la página";
  return null;
}

/** Documento vivo del usuario (404 si no); `ready`: además procesado, con su número de páginas. */
async function aliveDocument(tx: Tx, id: string) {
  const [d] = await tx.select().from(documents).where(and(eq(documents.id, id), isNull(documents.deletedAt)));
  if (!d) throw notFound();
  return d;
}

/** Subrayado vivo de un documento vivo. */
export async function aliveHighlight(tx: Tx, id: string, lock = false) {
  const q = tx
    .select({ h: highlights, subjectId: documents.subjectId })
    .from(highlights)
    .innerJoin(documents, eq(documents.id, highlights.documentId))
    .where(and(eq(highlights.id, id), alive, isNull(documents.deletedAt)));
  const [r] = await (lock ? q.for("update", { of: highlights }) : q);
  if (!r) throw notFound();
  return r;
}

export const MAX_SELECTION = 20; // subrayados de una selección que cruza páginas (uno por página)

/** Lista de IDs de subrayado de una selección: de 1 a MAX_SELECTION UUID distintos. */
export const isHighlightIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length >= 1 && v.length <= MAX_SELECTION && v.every((x) => typeof x === "string" && isUuid(x)) && new Set(v.map((x) => x.toLowerCase())).size === v.length;

/** Los subrayados de una selección, vivos y del mismo documento, por página. Ajeno o en la papelera: 404. */
export async function aliveHighlights(tx: Tx, ids: string[], field = "highlight_ids") {
  const hs: Row[] = [];
  for (const id of ids) hs.push((await aliveHighlight(tx, id)).h);
  if (hs.some((h) => h.documentId !== hs[0].documentId)) throw invalid({ [field]: "deben ser del mismo documento" });
  return hs.sort((a, b) => a.pageNumber - b.pageNumber);
}

export function list(userId: string, documentId: string) {
  return withUser(userId, async (tx) => {
    await aliveDocument(tx, documentId);
    const rows = await tx
      .select()
      .from(highlights)
      .where(and(eq(highlights.documentId, documentId), alive))
      .orderBy(asc(highlights.pageNumber), asc(highlights.id));
    return rows.map(toHighlight);
  });
}

export async function create(userId: string, body: unknown): Promise<{ highlight: Highlight; created: boolean }> {
  const v = check(body);
  const input = {
    id: v.uuid("id"),
    documentId: v.uuid("document_id"),
    pageNumber: v.int("page_number", 1, 100_000),
    color: v.oneOf("color", COLORS),
    text: v.str("text", 1, 10_000),
  };
  v.done();
  const raw = (body as Record<string, unknown>).position;
  const error = positionError(raw, input.pageNumber);
  if (error) throw invalid({ position: error });
  // Solo las claves conocidas: lo demás no se guarda (si no, cualquiera mete MB de basura en la fila y vuelve en cada GET).
  const p = raw as HighlightPosition;
  const rect = (r: HighlightRect): HighlightRect => ({ x1: r.x1, y1: r.y1, x2: r.x2, y2: r.y2, width: r.width, height: r.height, pageNumber: r.pageNumber });
  const position: HighlightPosition = { boundingRect: rect(p.boundingRect), rects: p.rects.map(rect), pageNumber: p.pageNumber };
  return withUser(userId, async (tx) => {
    const doc = await aliveDocument(tx, input.documentId);
    if (doc.status !== "ready" || !doc.pageCount) throw new ApiErr(409, "invalid_state", "El PDF todavía no está listo.");
    if (input.pageNumber > doc.pageCount) throw invalid({ page_number: `de 1 a ${doc.pageCount}` });
    const values = { ...input, position, userId, language: detectLanguage(input.text) };
    const [row] = await tx.insert(highlights).values(values).onConflictDoNothing({ target: highlights.id }).returning();
    if (row) return { highlight: toHighlight(row), created: true };
    const [prev] = await tx.select().from(highlights).where(eq(highlights.id, input.id));
    const same =
      prev &&
      !prev.deletedAt &&
      prev.documentId === input.documentId.toLowerCase() &&
      prev.pageNumber === input.pageNumber &&
      prev.color === input.color &&
      prev.text === input.text &&
      isDeepStrictEqual(prev.position, position);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { highlight: toHighlight(prev), created: false };
  });
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const color = v.oneOf("color", COLORS);
  v.done();
  return withUser(userId, async (tx) => {
    await aliveHighlight(tx, id);
    const [row] = await tx.update(highlights).set({ color }).where(eq(highlights.id, id)).returning();
    return toHighlight(row);
  });
}

/** Papelera: el subrayado y sus notas (sin él no tienen lugar); los enlaces que llegan a ellos quedan rotos. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await lockUser(tx, userId); // papelera: en fila con quien escribe enlaces
    await aliveHighlight(tx, id);
    await tx.update(highlights).set({ deletedAt: sql`now()` }).where(eq(highlights.id, id));
    await breakLinksTo(tx, "highlight", [id]);
    await tx
      .update(notes)
      .set({ deletedAt: sql`now()` })
      .where(and(eq(notes.highlightId, id), isNull(notes.deletedAt)));
    // Subconsulta, no lista de ids: sin tope de parámetros. Las que ya estaban en la papelera ya tenían sus enlaces rotos.
    await breakLinksTo(tx, "note", tx.select({ id: notes.id }).from(notes).where(eq(notes.highlightId, id)).getSQL());
  });
}

/** Significados del usuario en `tx`. Se toma color por color: un JSON viejo o incompleto no deja colores sin nombre. */
export async function labelsIn(tx: Tx): Promise<HighlightLabels> {
  const [r] = await tx.select().from(highlightLabels);
  const saved = (r?.labels ?? {}) as Partial<HighlightLabels>;
  return Object.fromEntries(COLORS.map((c) => [c, typeof saved[c] === "string" ? saved[c] : DEFAULT_LABELS[c]])) as HighlightLabels;
}

export function getLabels(userId: string): Promise<HighlightLabels> {
  return withUser(userId, labelsIn);
}

export async function putLabels(userId: string, body: unknown): Promise<HighlightLabels> {
  const v = check(body);
  const labels = Object.fromEntries(COLORS.map((c) => [c, v.str(c, 1, 40)])) as HighlightLabels;
  v.done();
  if (Object.keys(body as object).some((k) => !COLORS.includes(k as HighlightColor)))
    throw invalid({ body: `solo los colores: ${COLORS.join(", ")}` });
  return withUser(userId, async (tx) => {
    await tx.insert(highlightLabels).values({ userId, labels }).onConflictDoUpdate({ target: highlightLabels.userId, set: { labels } });
    return labels;
  });
}
