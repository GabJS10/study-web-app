// Búsqueda básica (fase 5b, 00.2 y Notion 11): una consulta de texto completo de Postgres sobre páginas, notas de
// subrayados, subrayados y texto de PDFs, en español e inglés a la vez. Solo lo vivo y del usuario (RLS).
import { sql } from "drizzle-orm";
import type { EntityType, SearchResult } from "./api-types";
import { withUser } from "./db";
import { check, invalid } from "./http";
import { ENTITY_TYPES } from "./links";
import { firstSubject, inSubject, readingOfDocument } from "./salas";
import { assertSubject } from "./tasks";

const LIMIT = 20;
const MAX_LIMIT = 50;
// El cliente cambia \u0001…\u0002 por <mark>: nunca se arma HTML con texto de PDFs.
const HEADLINE = "StartSel=\u0001, StopSel=\u0002, MaxWords=30, MinWords=12, MaxFragments=2, FragmentDelimiter=\" … \"";

type Row = {
  type: EntityType;
  id: string;
  title: string;
  snippet: string;
  subject_id: string | null;
  document_id: string | null;
  page_number: number | null;
  score: number;
};

export async function search(userId: string, q: Record<string, string | undefined>): Promise<{ items: SearchResult[] }> {
  const v = check(q);
  const text = v.str("q", 1, 200);
  const subjectId = v.uuidOpt("subject_id");
  v.done();
  const types = q.types === undefined ? ENTITY_TYPES : q.types.split(",");
  if (!types.length || types.some((t) => !ENTITY_TYPES.includes(t as EntityType))) throw invalid({ types: `lista de: ${ENTITY_TYPES.join(", ")}` });
  const limit = q.limit === undefined ? LIMIT : Number(q.limit);
  if (!/^\d+$/.test(q.limit ?? "1") || limit < 1 || limit > MAX_LIMIT) throw invalid({ limit: `entero de 1 a ${MAX_LIMIT}` });
  const has = (t: EntityType) => types.includes(t);
  const words = text.trim().split(/\s+/);
  const any = (s: string) => sql`(websearch_to_tsquery('spanish', ${s}) || websearch_to_tsquery('english', ${s}) || websearch_to_tsquery('simple', ${s}))`;
  // La última palabra también como prefijo («equil» → «equilibrio»), junto con las anteriores (Y, no O), solo con letras y
  // números, desde 3, y nunca si es una exclusión «-palabra» o hay comillas. Con 1 o 2 letras coincidiría con casi todo.
  const last = words.at(-1)!;
  const prefix = last.startsWith("-") || text.includes('"') ? "" : last.replace(/[^\p{L}\p{N}]/gu, "");
  const tsq =
    prefix.length >= 3 ? sql`${any(text)} || (${any(words.slice(0, -1).join(" "))} && to_tsquery('simple', ${prefix} || ':*'))` : any(text);
  // Solo exclusiones («-fijos»): coincidiría con todo.
  const positive = words.some((w) => !w.startsWith("-") && /[\p{L}\p{N}]/u.test(w));
  const ofPage = subjectId ? sql`and (p.subject_id = ${subjectId} or ${inSubject(sql`p.reading_id`, subjectId)})` : sql``;
  const ofDocument = subjectId ? sql`and ${inSubject(readingOfDocument(sql`d.id`), subjectId)}` : sql``;
  // Lo guardado como 'simple' (textos cortos sin idioma detectado) se compara además en español e inglés, para que
  // «estudiando» encuentre la nota «Estudio». shortcut: va calculado al vuelo y sin índice; agregar columnas generadas
  // por idioma si pesa. El texto de los PDFs no lo necesita: el worker detecta el idioma de cada fragmento.
  const vec = (search: string, lang: string, body: string) =>
    sql.raw(`(case when ${lang} = 'simple'::regconfig then ${search} || to_tsvector('spanish', ${body}) || to_tsvector('english', ${body}) else ${search} end)`);
  const match = (search: string, lang: string, body: string) =>
    sql`(${sql.raw(search)} @@ q.q or (${sql.raw(lang)} = 'simple'::regconfig and ${vec(search, lang, body)} @@ q.q))`;
  const rank = (search: string, lang: string, body: string) => sql`ts_rank(${vec(search, lang, body)}, q.q)`;

  return withUser(userId, async (tx) => {
    await assertSubject(tx, subjectId, false); // lectura: sin el bloqueo que coordina con la papelera
    if (!positive) return { items: [] };
    const rows = (
      await tx.execute(sql`
        with q as (select ${tsq} as q),
        hits as (
          select 'page' as type, p.id, coalesce(nullif(p.title, ''), 'Sin título') as title, p.plain_text as body, p.language as lang, p.subject_id, p.reading_id,
                 null::uuid as document_id, null::int as page_number,
                 ${rank("p.search", "p.language", "p.title || ' ' || p.plain_text")} as score, p.updated_at as at
          from pages p, q
          where ${has("page")} and p.deleted_at is null ${ofPage}
            and ${match("p.search", "p.language", "p.title || ' ' || p.plain_text")}
          union all
          select 'note', n.id, d.title || ' · p. ' || h.page_number, n.body, n.language, null, null,
                 d.id, null, ${rank("n.search", "n.language", "n.body")}, n.updated_at
          from notes n
          join highlights h on h.id = n.highlight_id and h.deleted_at is null
          join documents d on d.id = h.document_id and d.deleted_at is null, q
          where ${has("note")} and n.deleted_at is null ${ofDocument}
            and ${match("n.search", "n.language", "n.body")}
          union all
          select 'highlight', h.id, d.title || ' · p. ' || h.page_number, h.text, h.language, null, null,
                 d.id, h.page_number, ${rank("h.search", "h.language", "h.text")}, h.updated_at
          from highlights h join documents d on d.id = h.document_id and d.deleted_at is null, q
          where ${has("highlight")} and h.deleted_at is null ${ofDocument}
            and ${match("h.search", "h.language", "h.text")}
          union all
          -- Un resultado por página del libro: su mejor fragmento.
          select * from (
            select distinct on (c.document_id, c.page_number) 'document', d.id, d.title, c.content, c.language, null::uuid, null::uuid,
                   d.id, c.page_number, ts_rank(c.search, q.q), d.created_at
            from chunks c join documents d on d.id = c.document_id, q
            where ${has("document")} and d.status = 'ready' and d.deleted_at is null ${ofDocument}
              and c.search @@ q.q
            order by c.document_id, c.page_number, ts_rank(c.search, q.q) desc
          ) c
        ),
        top as (select * from hits order by score desc, at desc limit ${limit})
        -- ts_headline solo sobre los resultados finales. Lo 'simple' se marca con el diccionario con el que coincidió.
        select top.type, top.id, top.title, coalesce(top.subject_id, ${firstSubject(sql`coalesce(top.reading_id, ${readingOfDocument(sql`top.document_id`)})`)}) as subject_id, top.document_id, top.page_number, top.score,
               ts_headline(
                 case when top.lang <> 'simple'::regconfig then top.lang
                      when to_tsvector('spanish', top.body) @@ q.q then 'spanish'::regconfig else 'english'::regconfig end,
                 translate(top.body, chr(1) || chr(2), ''), q.q, ${HEADLINE}) as snippet
        from top, q
        order by top.score desc, top.at desc`)
    ).rows as Row[];
    return {
      items: rows.map((r) => ({
        type: r.type,
        id: r.id,
        title: r.title,
        snippet: r.snippet,
        subject_id: r.subject_id,
        ...(r.document_id && { document_id: r.document_id }),
        ...(r.page_number != null && { page_number: r.page_number }),
        score: Number(r.score),
      })),
    };
  });
}
