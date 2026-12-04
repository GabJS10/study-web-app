// Búsqueda RAG (05): encuentra entre los documentos del estudiante los fragmentos que responden una pregunta.
// Híbrida: por significado (vectores bge-m3, HNSW) y por palabras (texto completo en español e inglés), mezcladas
// con reciprocal rank fusion. Corre dentro de withUser(): RLS deja ver solo los fragmentos del estudiante.
import { sql, type SQL } from "drizzle-orm";
import type { AskScope } from "./api-types";
import type { Tx } from "./db";
import { notFound } from "./http";

/** Cuántos fragmentos llegan al modelo y desde qué similitud (coseno) se considera que hay algo. Las evals los ajustan. */
export const TOP_K = Number(process.env.RAG_TOP_K ?? 8);
export const MIN_SIMILARITY = Number(process.env.RAG_MIN_SIMILARITY ?? 0.45);
const CANDIDATES = 30; // por cada búsqueda
const RRF_K = 60;

export type Fragment = {
  chunk_id: string;
  document_id: string;
  document_title: string;
  page_number: number;
  content: string;
  similarity: number | null; // null si solo apareció por palabras
  score: number; // RRF
};

/** Filtro SQL sobre `d` (documents) para el alcance pedido; 404 si la materia, la página o el documento no son del estudiante. */
export async function scopeFilter(tx: Tx, scope: AskScope): Promise<SQL> {
  if (scope.type === "document") {
    const { rows } = await tx.execute(sql`select 1 from documents where id = ${scope.id} and deleted_at is null`);
    if (!rows.length) throw notFound();
    return sql`d.id = ${scope.id}`;
  }
  // Desde una página se busca en su materia (el refuerzo a lo enlazado llega con la fase 5).
  const { rows } =
    scope.type === "page"
      ? await tx.execute(sql`select subject_id from pages where id = ${scope.id} and deleted_at is null`)
      : await tx.execute(sql`select id as subject_id from subjects where id = ${scope.id} and deleted_at is null`);
  if (!rows.length) throw notFound();
  return sql`d.subject_id = ${(rows[0] as { subject_id: string }).subject_id}`;
}

type Row = { chunk_id: string; document_id: string; document_title: string; page_number: number; content: string; similarity?: number };

export async function search(tx: Tx, scope: AskScope, question: string, vector: number[]) {
  const filter = await scopeFilter(tx, scope);
  const usable = sql`d.status = 'ready' and d.deleted_at is null and ${filter}`;
  const cols = sql`c.id as chunk_id, c.document_id, d.title as document_title, c.page_number, c.content`;
  const vec = `[${vector.join(",")}]`;
  // Con filtro, HNSW puede devolver menos de lo pedido: el escaneo iterativo sigue buscando hasta llenar el límite.
  await tx.execute(sql`set local hnsw.iterative_scan = relaxed_order`);
  const byVector = (
    await tx.execute(sql`
      select ${cols}, 1 - (c.embedding <=> ${vec}::halfvec) as similarity
      from chunks c join documents d on d.id = c.document_id
      where ${usable}
      order by c.embedding <=> ${vec}::halfvec
      limit ${CANDIDATES}`)
  ).rows as Row[];
  const byText = (
    await tx.execute(sql`
      with q as (select websearch_to_tsquery('spanish', ${question}) || websearch_to_tsquery('english', ${question}) as q)
      select ${cols}
      from chunks c join documents d on d.id = c.document_id, q
      where ${usable} and c.search @@ q.q
      order by ts_rank(c.search, q.q) desc
      limit ${CANDIDATES}`)
  ).rows as Row[];

  const merged = new Map<string, Fragment>();
  const add = (rows: Row[]) =>
    rows.forEach((r, i) => {
      const f = merged.get(r.chunk_id) ?? { ...r, similarity: null, score: 0 };
      f.score += 1 / (RRF_K + i + 1);
      if (r.similarity !== undefined) f.similarity = Number(r.similarity);
      merged.set(r.chunk_id, f);
    });
  add(byVector);
  add(byText);
  const fragments = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, TOP_K);
  const best = Math.max(-1, ...byVector.map((r) => Number(r.similarity)));
  // Sin nada parecido ni coincidencias por palabras no se llama al modelo: «no está en tus documentos».
  return { fragments, found: fragments.length > 0 && (best >= MIN_SIMILARITY || byText.length > 0), best };
}
