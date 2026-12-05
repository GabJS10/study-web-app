// Servicio de páginas (00.2): árbol por materia, contenido de BlockNote con versión, mover y papelera.
import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { pages, subjects } from "../db/schema";
import type { MovePage, Page, PageSummary } from "./api-types";
import { type Tx, withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";
import { iso } from "./subjects";
import { plainText as extractText } from "./blocks";
import { contentError } from "./content";
import { detectLanguage } from "./page-text";
import { breakLinksTo, syncLinks } from "./links";

type Row = typeof pages.$inferSelect;
const toSummary = (r: Row): PageSummary => ({
  id: r.id,
  subject_id: r.subjectId,
  parent_page_id: r.parentPageId,
  title: r.title,
  icon: r.icon,
  position: r.position,
  updated_at: iso(r.updatedAt),
});
const toPage = (r: Row): Page => ({ ...toSummary(r), content: r.content as unknown[], version: r.version });
const alive = isNull(pages.deletedAt);
const MAX_CONTENT = 2_000_000; // bytes; el esquema limita pg_column_size(content) a ~2 MB

const tooLarge = () => new ApiErr(413, "too_large", "La página supera los 2 MB. Las imágenes van aparte, no dentro del texto.");

/** El JSON puede caber en 2 MB y el jsonb no (pg_column_size es mayor): el CHECK de la base también es 413. */
function rethrowTooLarge(e: unknown): never {
  const pg = ((e as { cause?: unknown }).cause ?? e) as { code?: string; constraint?: string };
  if (pg?.code === "23514" && pg.constraint === "pages_content_check") throw tooLarge();
  throw e;
}

/** Postgres rechaza \u0000 en text: 400 en vez de un 500. */
function noNul(fields: Record<string, string | null | undefined>) {
  const bad = Object.entries(fields).filter(([, s]) => s?.includes("\0"));
  if (bad.length) throw invalid(Object.fromEntries(bad.map(([k]) => [k, "no puede contener el carácter NUL"])));
}

/** Pone en fila los cambios al árbol de páginas de un usuario (crear, mover, borrar) hasta el fin de la transacción.
 * Sin esto, dos move cruzados crean un ciclo y un borrado en paralelo con una creación deja una huérfana viva. */
const lockTree = (tx: Tx, userId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pages:${userId}`}))`);

function textColumns(title: string, content: unknown[]) {
  const error = contentError(content);
  if (error) throw invalid({ content: error });
  if (Buffer.byteLength(JSON.stringify(content)) > MAX_CONTENT)
    throw tooLarge();
  const plainText = extractText(content);
  return { plainText, language: detectLanguage(`${title}\n${plainText}`) };
}

async function assertSubject(tx: Tx, id: string) {
  const [s] = await tx.select({ id: subjects.id }).from(subjects).where(and(eq(subjects.id, id), isNull(subjects.deletedAt)));
  if (!s) throw notFound();
}

async function alivePage(tx: Tx, id: string) {
  const [p] = await tx.select().from(pages).where(and(eq(pages.id, id), alive));
  return p;
}

/** La página y todos sus descendientes (incluye la propia). */
async function subtree(tx: Tx, id: string): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    WITH RECURSIVE d AS (
      SELECT id FROM pages WHERE id = ${id}
      -- UNION (no UNION ALL): termina aunque un dato viejo tenga un ciclo.
      UNION SELECT p.id FROM pages p JOIN d ON p.parent_page_id = d.id
    ) SELECT id FROM d`);
  return rows.map((r) => r.id);
}

export function tree(userId: string, subjectId: string) {
  return withUser(userId, async (tx) => {
    await assertSubject(tx, subjectId);
    const rows = await tx.select().from(pages).where(and(eq(pages.subjectId, subjectId), alive)).orderBy(asc(pages.position));
    return rows.map(toSummary);
  });
}

export async function create(userId: string, body: unknown): Promise<{ page: Page; created: boolean }> {
  const v = check(body);
  const input = {
    id: v.uuid("id"),
    subjectId: v.uuid("subject_id"),
    parentPageId: v.uuidOrNull("parent_page_id") ?? null,
    title: v.strOpt("title") ?? "",
    icon: v.strOrNull("icon", 32) ?? null,
    position: v.position(),
    content: v.arrayOpt("content") ?? [],
  };
  v.done();
  noNul({ title: input.title, icon: input.icon });
  const text = textColumns(input.title, input.content);
  return withUser(userId, async (tx) => {
    await lockTree(tx, userId);
    await assertSubject(tx, input.subjectId);
    if (input.parentPageId) {
      const parent = await alivePage(tx, input.parentPageId);
      if (!parent || parent.subjectId !== input.subjectId)
        throw invalid({ parent_page_id: "la página padre no existe en esa materia" });
    }
    const [row] = await tx
      .insert(pages)
      .values({ ...input, ...text, userId })
      .onConflictDoNothing({ target: pages.id })
      .returning()
      .catch(rethrowTooLarge);
    if (row) {
      await syncLinks(tx, userId, row.id, input.content);
      return { page: toPage(row), created: true };
    }
    const [prev] = await tx.select().from(pages).where(eq(pages.id, input.id));
    const same =
      prev &&
      !prev.deletedAt &&
      prev.subjectId === input.subjectId &&
      prev.parentPageId === input.parentPageId &&
      prev.title === input.title &&
      prev.icon === input.icon &&
      prev.position === input.position &&
      isDeepStrictEqual(prev.content, input.content);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { page: toPage(prev), created: false };
  });
}

export function get(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const p = await alivePage(tx, id);
    if (!p) throw notFound();
    return toPage(p);
  });
}

export async function update(userId: string, id: string, body: unknown) {
  const v = check(body);
  const baseVersion = v.int("base_version", 1, 2_147_483_647);
  const title = v.strOpt("title");
  const icon = v.strOrNull("icon", 32);
  const content = v.arrayOpt("content");
  v.done();
  noNul({ title, icon });
  return withUser(userId, async (tx) => {
    const current = await alivePage(tx, id);
    if (!current) throw notFound();
    const set: PgUpdateSetSource<typeof pages> = { updatedAt: sql`now()` };
    if (title !== undefined) set.title = title;
    if (icon !== undefined) set.icon = icon;
    if (content !== undefined) Object.assign(set, { content }, textColumns(title ?? current.title, content));
    // El trigger sube `version` si cambian el título o el contenido.
    const [row] = await tx
      .update(pages)
      .set(set)
      .where(and(eq(pages.id, id), eq(pages.version, baseVersion), alive))
      .returning({ version: pages.version, updated_at: pages.updatedAt })
      .catch(rethrowTooLarge);
    if (!row) {
      // Se relee: `current` es de antes del UPDATE y otra petición pudo subir la versión entretanto.
      const latest = await alivePage(tx, id);
      if (!latest) throw notFound();
      throw new ApiErr(409, "version_conflict", "La página cambió desde que la abriste.", { current_version: latest.version });
    }
    // Los enlaces de la página salen de sus menciones: se rehacen con el mismo contenido que se acaba de guardar.
    if (content !== undefined) await syncLinks(tx, userId, id, content);
    return { version: row.version, updated_at: iso(row.updated_at) };
  });
}

export async function move(userId: string, id: string, body: unknown) {
  const v = check(body);
  const input: MovePage = {
    subject_id: v.uuidOpt("subject_id"),
    parent_page_id: v.uuidOrNull("parent_page_id") as string | null,
    position: v.position(),
  };
  v.done();
  // El contrato lo exige (null = raíz): sin él, la página iría a la raíz sin que el cliente lo pidiera.
  if (input.parent_page_id === undefined) throw invalid({ parent_page_id: "obligatorio: un UUID o null para la raíz" });
  return withUser(userId, async (tx) => {
    await lockTree(tx, userId);
    const page = await alivePage(tx, id);
    if (!page) throw notFound();
    const subjectId = input.subject_id ?? page.subjectId;
    if (subjectId !== page.subjectId) await assertSubject(tx, subjectId);
    const family = await subtree(tx, id);
    if (input.parent_page_id) {
      if (family.includes(input.parent_page_id))
        throw invalid({ parent_page_id: "no se puede mover una página dentro de sí misma o de sus subpáginas" });
      const parent = await alivePage(tx, input.parent_page_id);
      if (!parent || parent.subjectId !== subjectId)
        throw invalid({ parent_page_id: "la página padre no existe en esa materia" });
    }
    const [row] = await tx
      .update(pages)
      .set({ subjectId, parentPageId: input.parent_page_id, position: input.position })
      .where(eq(pages.id, id))
      .returning();
    // Las subpáginas acompañan a la página a la otra materia.
    if (subjectId !== page.subjectId) await tx.update(pages).set({ subjectId }).where(inArray(pages.id, family));
    return toSummary(row);
  });
}

/** Papelera: la página y todas sus subpáginas. */
export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    await lockTree(tx, userId);
    if (!(await alivePage(tx, id))) throw notFound();
    const family = await subtree(tx, id);
    await tx
      .update(pages)
      .set({ deletedAt: sql`now()` })
      .where(and(inArray(pages.id, family), alive));
    await breakLinksTo(tx, "page", family);
  });
}
