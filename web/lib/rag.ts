// Búsqueda RAG (05): encuentra entre los documentos del estudiante los fragmentos que responden una pregunta.
// Híbrida: por significado (vectores bge-m3, HNSW) y por palabras (texto completo en español e inglés), mezcladas
// con reciprocal rank fusion. Corre dentro de withUser(): RLS deja ver solo los fragmentos del estudiante.
import { sql, type SQL } from "drizzle-orm";
import type { AskScope } from "./api-types";
import type { Tx } from "./db";
import { notFound } from "./http";
import { inSubject, readingOfDocument } from "./salas";

/** Cuántos fragmentos llegan al modelo y desde qué similitud (coseno) se considera que hay algo. Las evals los ajustan. */
export const TOP_K = Number(process.env.RAG_TOP_K ?? 8);
export const MIN_SIMILARITY = Number(process.env.RAG_MIN_SIMILARITY ?? 0.45);
const ANY_WORD_CHARS = 500; // los comandos buscan con páginas enteras: con miles de palabras, «alguna» coincide con todo y es lenta
const CANDIDATES = 30; // por cada búsqueda
const RRF_K = 60;
const NEIGHBORS_OF = 3; // de cuántos de los mejores fragmentos se traen los vecinos: cada uno suma tokens que paga el estudiante

export type Fragment = {
  chunk_id: string;
  document_id: string;
  document_title: string;
  page_number: number;
  content: string;
  similarity: number | null; // null si solo apareció por palabras
  score: number; // RRF
};

/** Filtro SQL sobre `d` (documents) para el alcance pedido; 404 si la Sala, la página o el documento no son del usuario. */
export async function scopeFilter(tx: Tx, scope: AskScope): Promise<SQL> {
  if (scope.type === "library") return sql`true`; // RLS ya deja solo lo suyo
  const inRoom = (id: string) => inSubject(readingOfDocument(sql`d.id`), id);
  if (scope.type === "document") {
    const { rows } = await tx.execute(sql`select 1 from documents where id = ${scope.id} and deleted_at is null`);
    if (!rows.length) throw notFound();
    return sql`d.id = ${scope.id}`;
  }
  if (scope.type === "subject") {
    const { rows } = await tx.execute(sql`select 1 from subjects where id = ${scope.id} and deleted_at is null`);
    if (!rows.length) throw notFound();
    return inRoom(scope.id);
  }
  // Desde una página se busca en el PDF de su libro o en su Sala; si no tiene (suelta, o de un libro en papel), en toda la
  // biblioteca. Lo enlazado a la página suma en `search` (refuerzo).
  const { rows } = await tx.execute<{ subject_id: string | null; document_id: string | null }>(sql`
    select p.subject_id, r.document_id from pages p left join readings r on r.id = p.reading_id and r.deleted_at is null
    where p.id = ${scope.id} and p.deleted_at is null`);
  if (!rows.length) throw notFound();
  const { subject_id, document_id } = rows[0];
  return document_id ? sql`d.id = ${document_id}` : subject_id ? inRoom(subject_id) : sql`true`;
}

// Mismo texto con los espacios normalizados: el subrayado viene de la capa de texto del PDF y el fragmento de pypdf.
const norm = (col: SQL) => sql`regexp_replace(${col}, '\\s+', ' ', 'g')`;
const inChunk = (h: string) =>
  sql`${sql.raw(h)}.deleted_at is null and ${sql.raw(h)}.document_id = c.document_id and ${sql.raw(h)}.page_number = c.page_number
    and strpos(${norm(sql`c.content`)}, ${norm(sql.raw(`${h}.text`))}) > 0`;

/**
 * Suma un puesto de RRF (1/(RRF_K + 1)) a los fragmentos que contienen un subrayado vivo y, desde una página, otro a los
 * de documentos o subrayados que la página enlaza (sin romper). Una sola consulta; RLS deja ver solo lo del estudiante.
 */
async function boost(tx: Tx, merged: Map<string, Fragment>, pageId: string | null) {
  if (!merged.size) return;
  const ids = [...merged.keys()];
  const { rows } = await tx.execute(sql`
    select c.id as chunk_id,
      exists (select 1 from highlights h where ${inChunk("h")}) as highlighted,
      ${pageId ?? null}::uuid is not null and exists (
        select 1 from links l
        where l.source_type = 'page' and l.source_id = ${pageId ?? null}::uuid and not l.broken
          and ((l.target_type = 'document' and l.target_id = c.document_id)
            or (l.target_type = 'highlight' and exists (select 1 from highlights h where h.id = l.target_id and ${inChunk("h")})))
      ) as linked
    from chunks c
    where c.id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
  for (const r of rows as { chunk_id: string; highlighted: boolean; linked: boolean }[]) {
    const f = merged.get(r.chunk_id)!;
    f.score += (Number(r.highlighted) + Number(r.linked)) / (RRF_K + 1);
  }
}

type Row = { chunk_id: string; document_id: string; document_title: string; page_number: number; content: string; similarity?: number; all_words?: boolean };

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
      where ${usable} and c.embedding is not null -- un PDF sin vectores se encuentra solo por palabras
      order by c.embedding <=> ${vec}::halfvec
      limit ${CANDIDATES}`)
  ).rows as Row[];
  // Una pregunta casi nunca comparte todas sus palabras con el fragmento que la responde: basta con alguna; con todas va primero.
  const anyWord = (lang: string) => sql`replace(plainto_tsquery(${lang}::regconfig, ${question.slice(0, ANY_WORD_CHARS)})::text, ' & ', ' | ')::tsquery`;
  const byText = (
    await tx.execute(sql`
      with q as (
        select ${anyWord("spanish")} || ${anyWord("english")} as some,
          websearch_to_tsquery('spanish', ${question}) || websearch_to_tsquery('english', ${question}) as every)
      select ${cols}, c.search @@ q.every as all_words
      from chunks c join documents d on d.id = c.document_id, q
      where ${usable} and c.search @@ q.some
      order by all_words desc, ts_rank(c.search, q.some) desc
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
  await boost(tx, merged, scope.type === "page" ? scope.id : null);
  const fragments = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, TOP_K);
  const best = Math.max(-1, ...byVector.map((r) => Number(r.similarity)));
  // Sin nada parecido ni un fragmento con todas las palabras no se llama al modelo: «no está en tus documentos».
  return { fragments, found: fragments.length > 0 && (best >= MIN_SIMILARITY || byText.some((r) => r.all_words)), best };
}

/**
 * Añade el fragmento anterior y el siguiente de los mejores: los fragmentos no cruzan páginas, así que una explicación
 * puede quedar partida. `fragments` llega por puntuación; sale en orden de lectura, con el documento del mejor primero.
 */
export async function withNeighbors(tx: Tx, fragments: Fragment[]): Promise<Fragment[]> {
  if (!fragments.length) return [];
  const list = (fs: Fragment[]) => sql.join(fs.map((f) => sql`${f.chunk_id}::uuid`), sql`, `);
  const { rows } = await tx.execute(sql`
    select distinct c.id as chunk_id, c.document_id, d.title as document_title, c.page_number, c.content, c.chunk_index
    from chunks t
    join chunks c on c.document_id = t.document_id and c.chunk_index between t.chunk_index - 1 and t.chunk_index + 1
    join documents d on d.id = c.document_id
    where t.id in (${list(fragments)}) and (c.id = t.id or t.id in (${list(fragments.slice(0, NEIGHBORS_OF))}))
    order by c.chunk_index`);
  const hits = new Map(fragments.map((f) => [f.chunk_id, f]));
  const all = (rows as Row[]).map((r): Fragment => hits.get(r.chunk_id) ?? { ...r, similarity: null, score: 0 });
  const docs = [...new Set(fragments.map((f) => f.document_id))];
  return docs.flatMap((d) => all.filter((f) => f.document_id === d));
}
