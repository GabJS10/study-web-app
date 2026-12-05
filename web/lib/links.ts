// Enlaces y backlinks (fase 5, 00.2 y Notion 09): quién enlaza a quién entre páginas, notas, subrayados y documentos.
// Los enlaces de una página salen de su contenido (menciones de BlockNote, syncLinks al guardar); los de un subrayado o
// una nota se crean a mano con POST /links. Al mandar algo a la papelera, los enlaces que llegan quedan rotos.
import { and, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { documents, highlights, links, notes, pages } from "../db/schema";
import type { Backlink, EntityType, Link } from "./api-types";
import { plainText } from "./blocks";
import { type Tx, withUser } from "./db";
import { ApiErr, check, invalid, isUuid, notFound } from "./http";
import { iso } from "./subjects";

const MAX_BACKLINKS = 200; // tope por petición: cada uno puede cargar el contenido entero de su página de origen
export const ENTITY_TYPES: readonly EntityType[] = ["page", "note", "highlight", "document"];

type Row = typeof links.$inferSelect;
const toLink = (r: Row): Link => ({
  id: r.id,
  source_type: r.sourceType,
  source_id: r.sourceId,
  source_block_id: r.sourceBlockId,
  target_type: r.targetType,
  target_id: r.targetId,
  broken: r.broken,
  created_at: iso(r.createdAt),
});

export type Mention = { blockId: string; type: EntityType; id: string };

/** Menciones (inline content "mention" con props { type, id }) de un documento de BlockNote, con el id de su bloque.
 * Sin repetir y sin las mal formadas (tipo desconocido o id que no es UUID). */
export function readMentions(doc: unknown): Mention[] {
  const out = new Map<string, Mention>();
  const inline = (items: unknown, blockId: string) => {
    if (!Array.isArray(items)) return;
    for (const it of items as { type?: unknown; props?: { type?: unknown; id?: unknown }; content?: unknown }[]) {
      const p = it?.props;
      if (it?.type === "mention" && ENTITY_TYPES.includes(p?.type as EntityType) && typeof p?.id === "string" && isUuid(p.id)) {
        const m = { blockId, type: p.type as EntityType, id: p.id.toLowerCase() };
        out.set(`${blockId}|${m.type}|${m.id}`, m);
      }
      inline(it?.content, blockId);
    }
  };
  const walk = (blocks: unknown) => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks as { id?: unknown; content?: { type?: string; rows?: { cells?: unknown[] }[] } | unknown[]; children?: unknown }[]) {
      const blockId = typeof b?.id === "string" ? b.id : "";
      const c = b?.content;
      if (Array.isArray(c)) inline(c, blockId);
      else if (c?.type === "tableContent")
        for (const row of c.rows ?? []) for (const cell of row?.cells ?? []) inline(Array.isArray(cell) ? cell : (cell as { content?: unknown })?.content, blockId);
      walk(b?.children);
    }
  };
  walk(doc);
  return [...out.values()];
}

/** Ids del usuario (RLS) de ese tipo entre `ids`, con si están en la papelera. Un subrayado de un documento en la papelera también lo está.
 * `share`: FOR SHARE sobre las filas leídas, para quien va a escribir un enlace. Así espera a un borrado en curso (que
 * hace UPDATE de esas filas) y ve su resultado; sin esto, el borrado marca rotos los enlaces que ve y el nuestro queda vivo. */
async function lookup(tx: Tx, type: EntityType, ids: string[], share = false): Promise<Map<string, { deleted: boolean }>> {
  if (!ids.length) return new Map();
  let rows: { id: string; deleted: boolean }[];
  const lock = <Q extends { for: (s: "share") => unknown }>(q: Q) => (share ? (q.for("share") as Q) : q);
  const gone = (...cols: SQL[]) => sql<boolean>`(${sql.join(cols.map((c) => sql`${c} is not null`), sql` or `)})`;
  if (type === "page") rows = await lock(tx.select({ id: pages.id, deleted: gone(sql`${pages.deletedAt}`) }).from(pages).where(inArray(pages.id, ids)));
  else if (type === "note") rows = await lock(tx.select({ id: notes.id, deleted: gone(sql`${notes.deletedAt}`) }).from(notes).where(inArray(notes.id, ids)));
  else if (type === "document")
    rows = await lock(tx.select({ id: documents.id, deleted: gone(sql`${documents.deletedAt}`) }).from(documents).where(inArray(documents.id, ids)));
  else
    rows = await lock(
      tx
        .select({ id: highlights.id, deleted: gone(sql`${highlights.deletedAt}`, sql`${documents.deletedAt}`) })
        .from(highlights)
        .innerJoin(documents, eq(documents.id, highlights.documentId))
        .where(inArray(highlights.id, ids)),
    );
  return new Map(rows.map((r) => [r.id, { deleted: r.deleted }]));
}

/** Dónde se abre un elemento del usuario (chips de mención y backlinks, vía /app/go): página, lector o lector en el subrayado.
 * null si es ajeno, no existe, está en la papelera o es una nota sin subrayado (no tiene un lugar propio). */
export async function hrefOf(userId: string, type: EntityType, id: string): Promise<string | null> {
  return withUser(userId, async (tx) => {
    const hit = (await lookup(tx, type, [id])).get(id.toLowerCase());
    if (!hit || hit.deleted) return null;
    if (type === "page") return `/app/p/${id}`;
    if (type === "document") return `/app/d/${id}`;
    const hlId =
      type === "highlight" ? id : (await tx.select({ h: notes.highlightId }).from(notes).where(eq(notes.id, id)))[0]?.h;
    if (!hlId) return null;
    const [h] = await tx
      .select({ doc: highlights.documentId })
      .from(highlights)
      .innerJoin(documents, eq(documents.id, highlights.documentId))
      .where(and(eq(highlights.id, hlId), isNull(highlights.deletedAt), isNull(documents.deletedAt)));
    return h ? `/app/d/${h.doc}?h=${hlId}` : null;
  });
}

/** El elemento del usuario, vivo; si no (ajeno, inexistente o en la papelera), 404. */
export async function assertAlive(tx: Tx, type: EntityType, id: string) {
  const hit = (await lookup(tx, type, [id], true)).get(id.toLowerCase());
  if (!hit || hit.deleted) throw notFound();
}

/** Rehace los enlaces que salen de una página a partir de sus menciones (dentro de la transacción del PATCH).
 * Los destinos ajenos o inexistentes se descartan; los que están en la papelera se conservan como rotos. */
export async function syncLinks(tx: Tx, userId: string, pageId: string, content: unknown) {
  const mentions = readMentions(content).filter((m) => !(m.type === "page" && m.id === pageId));
  const found = new Map<EntityType, Map<string, { deleted: boolean }>>();
  // Primero los destinos (FOR SHARE) y después los enlaces, en el mismo orden que la papelera (destino y luego sus
  // enlaces): al revés, guardar y mandar a la papelera a la vez se bloquean entre sí y Postgres aborta uno.
  for (const t of ENTITY_TYPES) found.set(t, await lookup(tx, t, [...new Set(mentions.filter((m) => m.type === t).map((m) => m.id))], true));
  await tx.delete(links).where(and(eq(links.sourceType, "page"), eq(links.sourceId, pageId)));
  const rows = mentions.flatMap((m) => {
    const hit = found.get(m.type)!.get(m.id);
    return hit
      ? [{ userId, sourceType: "page" as const, sourceId: pageId, sourceBlockId: m.blockId, targetType: m.type, targetId: m.id, broken: hit.deleted }]
      : [];
  });
  if (rows.length) await tx.insert(links).values(rows).onConflictDoNothing();
}

/** Marca rotos los enlaces que llegan a esos elementos (se mandaron a la papelera). `ids`: lista o subconsulta. */
export async function breakLinksTo(tx: Tx, type: EntityType, ids: string[] | SQL) {
  await tx
    .update(links)
    .set({ broken: true })
    .where(and(eq(links.targetType, type), Array.isArray(ids) ? inArray(links.targetId, ids) : sql`${links.targetId} in (${ids})`));
}

export async function create(userId: string, body: unknown): Promise<{ link: Link; created: boolean }> {
  const v = check(body);
  const input = {
    id: v.uuid("id"),
    sourceType: v.oneOf("source_type", ["highlight", "note"] as const),
    sourceId: v.uuid("source_id"),
    targetType: v.oneOf("target_type", ENTITY_TYPES),
    targetId: v.uuid("target_id"),
  };
  v.done();
  if (input.sourceType === input.targetType && input.sourceId.toLowerCase() === input.targetId.toLowerCase())
    throw invalid({ target_id: "un elemento no puede enlazarse a sí mismo" });
  return withUser(userId, async (tx) => {
    await assertAlive(tx, input.sourceType, input.sourceId);
    await assertAlive(tx, input.targetType, input.targetId);
    const [row] = await tx.insert(links).values({ ...input, userId }).onConflictDoNothing().returning();
    if (row) return { link: toLink(row), created: true };
    // Reintento con el mismo id, o el mismo enlace con otro id: se devuelve el que ya existe.
    const same = and(
      eq(links.sourceType, input.sourceType),
      eq(links.sourceId, input.sourceId),
      eq(links.sourceBlockId, ""),
      eq(links.targetType, input.targetType),
      eq(links.targetId, input.targetId),
    );
    const [byId] = await tx.select().from(links).where(eq(links.id, input.id));
    if (byId) {
      const [ok] = await tx.select().from(links).where(and(eq(links.id, input.id), same));
      if (!ok) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
      return { link: toLink(ok), created: false };
    }
    const [existing] = await tx.select().from(links).where(same);
    // Ni por id ni por clave: el id choca con un enlace que RLS no deja ver (de otro usuario).
    if (!existing) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { link: toLink(existing), created: false };
  });
}

export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [l] = await tx.select().from(links).where(eq(links.id, id));
    if (!l) throw notFound();
    if (l.sourceType === "page") throw new ApiErr(409, "invalid_state", "Ese enlace sale de una página: se quita borrando la mención.");
    await tx.delete(links).where(eq(links.id, id));
  });
}

/** Texto visible del bloque `blockId` de una página (o el comienzo de la página si no aparece). */
function blockSnippet(content: unknown, blockId: string, fallback: string) {
  let hit: unknown = null;
  const walk = (blocks: unknown) => {
    if (!Array.isArray(blocks) || hit) return;
    for (const b of blocks as { id?: string; children?: unknown }[]) {
      if (b?.id === blockId) return void (hit = b);
      walk(b?.children);
    }
  };
  if (blockId) walk(content);
  return (hit ? plainText([{ ...(hit as object), children: [] }]) : fallback).slice(0, 200);
}

const firstLine = (s: string) => s.split("\n", 1)[0].slice(0, 80);

/** Referencias entrantes de un elemento del usuario (404 si no es suyo). Solo orígenes vivos; `broken` dice si el destino está en la papelera. */
export async function backlinks(userId: string, q: Record<string, string | undefined>): Promise<Backlink[]> {
  const v = check(q);
  const targetType = v.oneOf("target_type", ENTITY_TYPES);
  const targetId = v.uuid("target_id");
  v.done();
  return withUser(userId, async (tx) => {
    if (!(await lookup(tx, targetType, [targetId])).has(targetId.toLowerCase())) throw notFound();
    const rows = await tx
      .select()
      .from(links)
      .where(and(eq(links.targetType, targetType), eq(links.targetId, targetId)))
      .orderBy(links.createdAt)
      // shortcut: los primeros MAX_BACKLINKS, sin paginar; agregar cursor si la interfaz necesita ver más.
      .limit(MAX_BACKLINKS);
    const ids = (t: EntityType) => rows.filter((r) => r.sourceType === t).map((r) => r.sourceId);
    const pageRows = ids("page").length
      ? await tx
          .select({ id: pages.id, title: pages.title, content: pages.content, text: pages.plainText })
          .from(pages)
          .where(and(inArray(pages.id, ids("page")), isNull(pages.deletedAt)))
      : [];
    const noteRows = ids("note").length
      ? await tx.select({ id: notes.id, body: notes.body }).from(notes).where(and(inArray(notes.id, ids("note")), isNull(notes.deletedAt)))
      : [];
    const hlRows = ids("highlight").length
      ? await tx
          .select({ id: highlights.id, text: highlights.text, page: highlights.pageNumber, doc: documents.title })
          .from(highlights)
          .innerJoin(documents, eq(documents.id, highlights.documentId))
          .where(and(inArray(highlights.id, ids("highlight")), isNull(highlights.deletedAt), isNull(documents.deletedAt)))
      : [];
    const P = new Map(pageRows.map((p) => [p.id, p]));
    const N = new Map(noteRows.map((n) => [n.id, n]));
    const H = new Map(hlRows.map((h) => [h.id, h]));
    return rows.flatMap((r): Backlink[] => {
      const base = { link_id: r.id, source_type: r.sourceType, source_id: r.sourceId, source_block_id: r.sourceBlockId, broken: r.broken };
      if (r.sourceType === "page" && P.has(r.sourceId)) {
        const p = P.get(r.sourceId)!;
        return [{ ...base, source_title: p.title || "Sin título", snippet: blockSnippet(p.content, r.sourceBlockId, p.text) }];
      }
      if (r.sourceType === "note" && N.has(r.sourceId)) {
        const n = N.get(r.sourceId)!;
        return [{ ...base, source_title: firstLine(n.body), snippet: n.body.slice(0, 200) }];
      }
      if (r.sourceType === "highlight" && H.has(r.sourceId)) {
        const h = H.get(r.sourceId)!;
        return [{ ...base, source_title: `${h.doc} · p. ${h.page}`, snippet: h.text.slice(0, 200) }];
      }
      return []; // origen en la papelera (o un documento, que no enlaza)
    });
  });
}

/** Menú @: páginas por título, notas por texto, subrayados por texto y documentos por título. Solo lo vivo, 20 como máximo. */
export async function searchMentions(userId: string, q: Record<string, string | undefined>) {
  const v = check(q);
  const text = v.str("q", 1, 100);
  v.done();
  const types = q.types === undefined ? ENTITY_TYPES : q.types.split(",");
  if (!types.length || types.some((t) => !ENTITY_TYPES.includes(t as EntityType))) throw invalid({ types: `lista de: ${ENTITY_TYPES.join(", ")}` });
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const has = (t: EntityType) => types.includes(t);
  return withUser(userId, async (tx) => {
    const out: { type: EntityType; id: string; label: string; snippet: string }[] = [];
    if (has("page"))
      for (const p of await tx
        .select({ id: pages.id, title: pages.title, text: pages.plainText })
        .from(pages)
        .where(and(isNull(pages.deletedAt), sql`${pages.title} ilike ${like}`))
        .limit(20))
        out.push({ type: "page", id: p.id, label: p.title || "Sin título", snippet: p.text.slice(0, 120) });
    if (has("note"))
      for (const n of await tx.select({ id: notes.id, body: notes.body }).from(notes).where(and(isNull(notes.deletedAt), sql`${notes.body} ilike ${like}`)).limit(20))
        out.push({ type: "note", id: n.id, label: firstLine(n.body), snippet: n.body.slice(0, 120) });
    if (has("highlight"))
      for (const h of await tx
        .select({ id: highlights.id, text: highlights.text, page: highlights.pageNumber, doc: documents.title })
        .from(highlights)
        .innerJoin(documents, eq(documents.id, highlights.documentId))
        .where(and(isNull(highlights.deletedAt), isNull(documents.deletedAt), sql`${highlights.text} ilike ${like}`))
        .limit(20))
        out.push({ type: "highlight", id: h.id, label: firstLine(h.text), snippet: `${h.doc} · p. ${h.page}` });
    if (has("document"))
      for (const d of await tx
        .select({ id: documents.id, title: documents.title })
        .from(documents)
        .where(and(isNull(documents.deletedAt), sql`${documents.title} ilike ${like}`))
        .limit(20))
        out.push({ type: "document", id: d.id, label: d.title, snippet: "" });
    return { items: out.slice(0, 20) };
  });
}
