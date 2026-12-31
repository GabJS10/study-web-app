// API de la fase 5 (subrayados, notas, enlaces, backlinks y menciones), contra study_test como study_app (`make test`).
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db, lockUser, withUser } from "../../lib/db";
import * as documents from "../../lib/documents";
import * as highlights from "../../lib/highlights";
import { positionError } from "../../lib/highlights";
import * as links from "../../lib/links";
import { readMentions } from "../../lib/links";
import * as notes from "../../lib/notes";
import * as pages from "../../lib/pages";
import * as subjects from "../../lib/subjects";
import { documents as documentsT, links as linksT, notes as notesT, pages as pagesT, subjects as subjectsT } from "../schema";
import type { Tx } from "../../lib/db";
import { insertarPdf } from "./libro";

const id = () => randomUUID();
afterAll(() => db.$client.end());

const usuario = async () =>
  (await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } })).user.id;
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Historia", position: "a0" })).subject.id;
async function documento(u: string, subjectId: string, extra: Partial<typeof documentsT.$inferInsert> = {}) {
  const docId = id();
  await withUser(u, (tx) =>
    insertarPdf(tx, {
      id: docId,
      userId: u,
      subjectId,
      title: "Libro de prueba",
      fileName: "libro.pdf",
      s3Key: `pdfs/${u}/${docId}.pdf`,
      bytes: 1,
      pageCount: 10,
      status: "ready",
      ...extra,
    }),
  );
  return docId;
}
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number, code?: string) =>
  expect.objectContaining({ ok: false, e: expect.objectContaining({ status, ...(code && { code }) }) });

const rect = (page: number, x1 = 0.1, y1 = 0.2) => ({ x1, y1, x2: x1 + 0.3, y2: y1 + 0.02, width: 1, height: 1, pageNumber: page });
const posicion = (page: number) => ({ boundingRect: rect(page), rects: [rect(page)], pageNumber: page });
const subrayado = (document_id: string, extra: object = {}) => ({
  id: id(),
  document_id,
  page_number: 3,
  color: "yellow",
  text: "El punto de equilibrio",
  position: posicion(3),
  ...extra,
});
/** Una materia con un documento listo de 10 páginas y un subrayado en la página 3. */
async function conSubrayado(u: string) {
  const s = await materia(u);
  const d = await documento(u, s);
  const { highlight } = await highlights.create(u, subrayado(d));
  return { s, d, h: highlight.id };
}
const mention = (type: string, mid: string) => ({ type: "mention", props: { type, id: mid, label: "x" } });
const parrafo = (blockId: string, ...inline: object[]) => ({ id: blockId, type: "paragraph", props: {}, content: [{ type: "text", text: "ver ", styles: {} }, ...inline], children: [] });
async function pagina(u: string, s: string, content: unknown[] = []) {
  return (await pages.create(u, { id: id(), subject_id: s, title: "Apuntes", position: "a0", content })).page;
}
/** Corre `escribir` mientras otra transacción ya hizo `papelera` y tarda en confirmar (como un DELETE en curso). */
async function durantePapelera<T>(u: string, papelera: (tx: Tx) => Promise<unknown>, escribir: () => Promise<T>) {
  let hecho!: () => void;
  const empezo = new Promise<void>((r) => (hecho = r));
  const t = withUser(u, async (tx) => {
    await lockUser(tx, u); // como las papeleras reales
    await papelera(tx);
    hecho();
    await new Promise((r) => setTimeout(r, 300));
  });
  await empezo;
  const r = await settle(escribir());
  await t;
  return r;
}
const enlacesDe = (u: string, pageId: string) =>
  withUser(u, (tx) => tx.select().from(linksT).where(eq(linksT.sourceId, pageId)));

describe("lógica pura", () => {
  it("readMentions: bloques anidados y celdas de tabla, sin repetir, sin las mal formadas", () => {
    const a = id();
    const b = id();
    const doc = [
      { ...parrafo("b1", mention("page", a), mention("page", a)), children: [parrafo("b2", mention("note", b))] },
      { id: "t1", type: "table", content: { type: "tableContent", rows: [{ cells: [[mention("highlight", a)], { content: [mention("document", b)] }] }] } },
      parrafo("b3", mention("raro", a), mention("page", "no-es-uuid"), { type: "mention", props: null }),
    ];
    expect(readMentions(doc)).toEqual([
      { blockId: "b1", type: "page", id: a },
      { blockId: "b2", type: "note", id: b },
      { blockId: "t1", type: "highlight", id: a },
      { blockId: "t1", type: "document", id: b },
    ]);
  });

  it("positionError: forma válida, NaN, fuera de 0..1, demasiados rectángulos y otra página", () => {
    expect(positionError(posicion(3), 3)).toBeNull();
    expect(positionError({ ...posicion(3), boundingRect: { ...rect(3), x1: NaN } }, 3)).not.toBeNull();
    expect(positionError({ ...posicion(3), rects: [{ ...rect(3), y2: 1.5 }] }, 3)).not.toBeNull();
    expect(positionError({ ...posicion(3), rects: Array.from({ length: 201 }, () => rect(3)) }, 3)).not.toBeNull();
    expect(positionError({ ...posicion(3), rects: [] }, 3)).not.toBeNull();
    expect(positionError(posicion(4), 3)).not.toBeNull();
    expect(positionError([], 3)).not.toBeNull();
    // Rectángulos vacíos o invertidos (CodeRabbit, PR #5).
    expect(positionError({ ...posicion(3), rects: [{ ...rect(3), x2: 0.1 }] }, 3)).not.toBeNull();
    expect(positionError({ ...posicion(3), boundingRect: { ...rect(3), y1: 0.5, y2: 0.4 } }, 3)).not.toBeNull();
  });
});

describe("subrayados", () => {
  it("crear con el mismo id da lo mismo; con otros datos, id_conflict; se listan por página", async () => {
    const u = await usuario();
    const d = await documento(u, await materia(u));
    const body = subrayado(d);
    const a = await highlights.create(u, body);
    const b = await highlights.create(u, body);
    expect(a.created).toBe(true);
    expect(b).toEqual({ highlight: a.highlight, created: false });
    expect(await settle(highlights.create(u, { ...body, color: "red" }))).toEqual(apiErr(409, "id_conflict"));
    await highlights.create(u, subrayado(d, { page_number: 1, position: posicion(1) }));
    expect((await highlights.list(u, d)).map((h) => h.page_number)).toEqual([1, 3]);
  });

  it("datos inválidos → 400", async () => {
    const u = await usuario();
    const d = await documento(u, await materia(u));
    for (const extra of [
      { page_number: 0 },
      { page_number: 11, position: posicion(11) }, // el documento tiene 10 páginas
      { page_number: 2.5 },
      { color: "orange" },
      { text: "" },
      { text: "a\u0000b" },
      { position: { ...posicion(3), rects: Array.from({ length: 201 }, () => rect(3)) } },
      { position: { ...posicion(3), boundingRect: { ...rect(3), x1: "0.1" } } },
      { position: posicion(4) },
    ])
      expect(await settle(highlights.create(u, subrayado(d, extra))), JSON.stringify(extra).slice(0, 80)).toEqual(apiErr(400));
  });

  it("documento ajeno o en la papelera → 404; sin procesar → 409", async () => {
    const u = await usuario();
    const s = await materia(u);
    const d = await documento(u, s);
    const otro = await usuario();
    expect(await settle(highlights.create(otro, subrayado(d)))).toEqual(apiErr(404));
    expect(await settle(highlights.list(otro, d))).toEqual(apiErr(404));
    const pendiente = await documento(u, s, { status: "processing", pageCount: null });
    expect(await settle(highlights.create(u, subrayado(pendiente)))).toEqual(apiErr(409, "invalid_state"));
    const { highlight } = await highlights.create(u, subrayado(d));
    await documents.remove(u, d);
    expect(await settle(highlights.create(u, subrayado(d)))).toEqual(apiErr(404));
    expect(await settle(highlights.list(u, d))).toEqual(apiErr(404));
    expect(await settle(highlights.update(u, highlight.id, { color: "red" }))).toEqual(apiErr(404));
  });

  it("cambiar el color y mandar a la papelera; ajeno → 404", async () => {
    const u = await usuario();
    const { d, h } = await conSubrayado(u);
    expect((await highlights.update(u, h, { color: "green" })).color).toBe("green");
    expect(await settle(highlights.update(u, h, { color: "negro" }))).toEqual(apiErr(400));
    expect(await settle(highlights.update(await usuario(), h, { color: "red" }))).toEqual(apiErr(404));
    await highlights.remove(u, h);
    expect(await highlights.list(u, d)).toEqual([]);
    expect(await settle(highlights.remove(u, h))).toEqual(apiErr(404));
  });

  it("significados de los colores: por defecto, editables, validados y de cada usuario", async () => {
    const u = await usuario();
    expect(await highlights.getLabels(u)).toEqual({ yellow: "Definición", green: "Fórmula", blue: "Ejemplo", red: "Duda", purple: "Importante" });
    const mios = { yellow: "Idea", green: "Fórmula", blue: "Ejemplo", red: "Pregunta", purple: "Examen" };
    expect(await highlights.putLabels(u, mios)).toEqual(mios);
    expect(await highlights.getLabels(u)).toEqual(mios);
    for (const malo of [{ ...mios, red: "" }, { ...mios, red: "x".repeat(41) }, { ...mios, orange: "Otro" }, { yellow: "Solo uno" }, []])
      expect(await settle(highlights.putLabels(u, malo)), JSON.stringify(malo)).toEqual(apiErr(400));
    expect((await highlights.getLabels(await usuario())).red).toBe("Duda");
  });
});

describe("notas", () => {
  it("desde un subrayado es de su libro y no guarda materia; se listan por subrayado y por materia", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "Repasar esto", highlight_id: h });
    expect(note).toMatchObject({ highlight_id: h, subject_id: null, body: "Repasar esto", origin: "user" });
    const suelta = (await notes.create(u, { id: id(), body: "Nota suelta", subject_id: s })).note;
    expect((await notes.list(u, { highlight_id: h })).items.map((n) => n.id)).toEqual([note.id]);
    expect((await notes.list(u, { subject_id: s })).items.map((n) => n.id).sort()).toEqual([note.id, suelta.id].sort());
    expect((await notes.update(u, note.id, { body: "Cambiada" })).body).toBe("Cambiada");
  });

  it("validación: sin subrayado ni materia, materia distinta, texto vacío → 400; subrayado ajeno → 404; idempotente", async () => {
    const u = await usuario();
    const { h } = await conSubrayado(u);
    expect(await settle(notes.create(u, { id: id(), body: "x" }))).toEqual(apiErr(400));
    expect(await settle(notes.create(u, { id: id(), body: "x", highlight_id: h, subject_id: await materia(u) }))).toEqual(apiErr(400));
    expect(await settle(notes.create(u, { id: id(), body: "", highlight_id: h }))).toEqual(apiErr(400));
    expect(await settle(notes.create(await usuario(), { id: id(), body: "x", highlight_id: h }))).toEqual(apiErr(404));
    expect(await settle(notes.list(u, {}))).toEqual(apiErr(400));
    const body = { id: id(), body: "Una", highlight_id: h };
    const a = await notes.create(u, body);
    expect(await notes.create(u, body)).toEqual({ note: a.note, created: false });
    expect(await settle(notes.create(u, { ...body, body: "Otra" }))).toEqual(apiErr(409, "id_conflict"));
    // Una nota suelta (sin subrayado) repetida también es idempotente (CodeRabbit, PR #5).
    const suelta = { id: id(), body: "Suelta", subject_id: await materia(u) };
    const b = await notes.create(u, suelta);
    expect(await notes.create(u, suelta)).toEqual({ note: b.note, created: false });
  });

  it("crear una nota mientras su materia se manda a la papelera → 400, no queda viva (CodeRabbit, PR #5)", async () => {
    const u = await usuario();
    const s = await materia(u);
    const r = await durantePapelera(
      u,
      (tx) => tx.update(subjectsT).set({ deletedAt: sql`now()` }).where(eq(subjectsT.id, s)),
      () => notes.create(u, { id: id(), body: "x", subject_id: s }),
    );
    expect(r).toEqual(apiErr(400));
  });
});

describe("enlaces", () => {
  it("POST /links: idempotente; destino ajeno → 404; a sí mismo → 400; desde una página → 400", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const p = await pagina(u, s);
    const body = { id: id(), source_type: "highlight", source_id: h, target_type: "page", target_id: p.id };
    const a = await links.create(u, body);
    expect(a.created).toBe(true);
    expect(await links.create(u, body)).toEqual({ link: a.link, created: false });
    // El mismo enlace con otro id devuelve el que ya existe.
    expect((await links.create(u, { ...body, id: id() })).link.id).toBe(a.link.id);
    expect(await settle(links.create(u, { ...body, id: a.link.id, target_id: (await pagina(u, s)).id }))).toEqual(apiErr(409, "id_conflict"));

    const otro = await usuario();
    const pOtro = await pagina(otro, await materia(otro));
    expect(await settle(links.create(u, { ...body, id: id(), target_id: pOtro.id }))).toEqual(apiErr(404));
    expect(await settle(links.create(u, { ...body, id: id(), target_type: "highlight", target_id: h }))).toEqual(apiErr(400));
    expect(await settle(links.create(u, { ...body, id: id(), source_type: "page", source_id: p.id, target_type: "highlight", target_id: h }))).toEqual(apiErr(400));
    // El id de un enlace de otro usuario (RLS no lo deja ver) → 409, no un 500 (CodeRabbit, PR #5).
    const { h: hOtro } = await conSubrayado(otro);
    const ajeno = await links.create(otro, { id: id(), source_type: "highlight", source_id: hOtro, target_type: "page", target_id: pOtro.id });
    expect(await settle(links.create(u, { ...body, id: ajeno.link.id, target_id: (await pagina(u, s)).id }))).toEqual(apiErr(409, "id_conflict"));
  });

  it("un enlace creado mientras su destino se manda a la papelera no queda vivo (CodeRabbit, PR #5)", async () => {
    const u = await usuario();
    const { h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "destino", highlight_id: h });
    const r = await durantePapelera(
      u,
      async (tx) => {
        await tx.update(notesT).set({ deletedAt: sql`now()` }).where(eq(notesT.id, note.id));
        await links.breakLinksTo(tx, "note", [note.id]);
      },
      () => links.create(u, { id: id(), source_type: "highlight", source_id: h, target_type: "note", target_id: note.id }),
    );
    expect(r).toEqual(apiErr(404));
  });

  it("guardar una página mientras el destino de una mención se manda a la papelera: sin deadlock, el enlace queda roto (CodeRabbit, PR #5)", async () => {
    const u = await usuario();
    const s = await materia(u);
    const destino = await pagina(u, s);
    const content = [parrafo("b1", mention("page", destino.id))];
    const p = await pagina(u, s, content);
    // Como la papelera: primero bloquea el destino y, más tarde, toca los enlaces que llegan a él.
    let hecho!: () => void;
    const empezo = new Promise<void>((r) => (hecho = r));
    const papelera = settle(
      withUser(u, async (tx) => {
        await lockUser(tx, u); // como las papeleras reales
        await tx.select().from(pagesT).where(eq(pagesT.id, destino.id)).for("update");
        hecho();
        await new Promise((r) => setTimeout(r, 300));
        await links.breakLinksTo(tx, "page", [destino.id]);
        await tx.update(pagesT).set({ deletedAt: sql`now()` }).where(eq(pagesT.id, destino.id));
      }),
    );
    await empezo;
    const guardar = await settle(pages.update(u, p.id, { base_version: 1, title: "Otra", content }));
    expect(await papelera).toEqual(expect.objectContaining({ ok: true }));
    expect(guardar).toEqual(expect.objectContaining({ ok: true }));
    expect(await enlacesDe(u, p.id)).toEqual([expect.objectContaining({ targetId: destino.id, broken: true })]);
  });

  it("crear una página con menciones ya crea sus enlaces (CodeRabbit, PR #5)", async () => {
    const u = await usuario();
    const s = await materia(u);
    const destino = await pagina(u, s);
    const p = await pagina(u, s, [parrafo("b1", mention("page", destino.id))]);
    expect(await enlacesDe(u, p.id)).toEqual([expect.objectContaining({ targetType: "page", targetId: destino.id, broken: false })]);
  });

  it("origen o destino en la papelera → 404", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const p = await pagina(u, s);
    await pages.remove(u, p.id);
    expect(await settle(links.create(u, { id: id(), source_type: "highlight", source_id: h, target_type: "page", target_id: p.id }))).toEqual(apiErr(404));
    const p2 = await pagina(u, s);
    await highlights.remove(u, h);
    expect(await settle(links.create(u, { id: id(), source_type: "highlight", source_id: h, target_type: "page", target_id: p2.id }))).toEqual(apiErr(404));
  });

  it("el PATCH de una página crea, quita y conserva rotos los enlaces de sus menciones; ignora lo ajeno y a sí misma", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const destino = await pagina(u, s);
    const borrada = await pagina(u, s);
    await pages.remove(u, borrada.id);
    const otro = await usuario();
    const ajena = await pagina(otro, await materia(otro));
    const p = await pagina(u, s);
    const r = await pages.update(u, p.id, {
      base_version: 1,
      content: [
        parrafo("b1", mention("page", destino.id), mention("highlight", h)),
        parrafo("b2", mention("page", ajena.id), mention("page", borrada.id), mention("page", p.id), mention("note", id())),
      ],
    });
    const filas = (await enlacesDe(u, p.id)).map((l) => [l.sourceBlockId, l.targetType, l.targetId, l.broken]);
    expect(filas.sort()).toEqual(
      [
        ["b1", "page", destino.id, false],
        ["b1", "highlight", h, false],
        ["b2", "page", borrada.id, true],
      ].sort(),
    );
    // Quitar una mención borra su enlace; guardar sin cambiar el contenido no toca los enlaces.
    await pages.update(u, p.id, { base_version: r.version, content: [parrafo("b1", mention("page", destino.id))] });
    expect((await enlacesDe(u, p.id)).map((l) => l.targetId)).toEqual([destino.id]);
    const backs = await links.backlinks(u, { target_type: "page", target_id: destino.id });
    expect(backs).toEqual([expect.objectContaining({ source_type: "page", source_id: p.id, source_title: "Apuntes", source_block_id: "b1", broken: false })]);
    expect(backs[0].snippet).toBe("ver @x"); // la mención se lee como @etiqueta
  });

  it("DELETE de un enlace de página → 409 y sigue; uno de un subrayado se borra", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const destino = await pagina(u, s);
    const p = await pagina(u, s);
    await pages.update(u, p.id, { base_version: 1, content: [parrafo("b1", mention("page", destino.id))] });
    const [l] = await enlacesDe(u, p.id);
    expect(await settle(links.remove(u, l.id))).toEqual(apiErr(409, "invalid_state"));
    expect(await enlacesDe(u, p.id)).toHaveLength(1);
    const { link } = await links.create(u, { id: id(), source_type: "highlight", source_id: h, target_type: "page", target_id: destino.id });
    expect(await settle(links.remove(await usuario(), link.id))).toEqual(apiErr(404));
    await links.remove(u, link.id);
    expect(await settle(links.remove(u, link.id))).toEqual(apiErr(404));
  });

  it("mandar el destino a la papelera marca el enlace roto; un origen en la papelera no aparece en los backlinks", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "Mi nota\ncon dos líneas", highlight_id: h });
    const destino = await pagina(u, s);
    await links.create(u, { id: id(), source_type: "note", source_id: note.id, target_type: "page", target_id: destino.id });
    await links.create(u, { id: id(), source_type: "highlight", source_id: h, target_type: "note", target_id: note.id });
    expect(await links.backlinks(u, { target_type: "page", target_id: destino.id })).toEqual([
      expect.objectContaining({ source_type: "note", source_title: "Mi nota", broken: false }),
    ]);
    await pages.remove(u, destino.id);
    expect(await links.backlinks(u, { target_type: "page", target_id: destino.id })).toEqual([expect.objectContaining({ broken: true })]);
    await notes.remove(u, note.id);
    expect(await links.backlinks(u, { target_type: "page", target_id: destino.id })).toEqual([]);
    expect(await links.backlinks(u, { target_type: "note", target_id: note.id })).toEqual([
      expect.objectContaining({ source_type: "highlight", source_title: "Libro de prueba · p. 3", broken: true }),
    ]);
    expect(await settle(links.backlinks(await usuario(), { target_type: "note", target_id: note.id }))).toEqual(apiErr(404));
    expect(await settle(links.backlinks(u, { target_type: "otra", target_id: note.id }))).toEqual(apiErr(400));
  });

  it("al mandar a la papelera un documento, los enlaces a lo suyo quedan rotos; una materia no se lleva nada", async () => {
    const u = await usuario();
    const { s, d, h } = await conSubrayado(u);
    const p = await pagina(u, s);
    const otraMateria = await materia(u);
    const desde = await pagina(u, otraMateria);
    const { note } = await notes.create(u, { id: id(), body: "Nota de la materia", subject_id: s });
    await pages.update(u, desde.id, {
      base_version: 1,
      content: [parrafo("b1", mention("highlight", h), mention("document", d), mention("page", p.id), mention("note", note.id))],
    });
    await documents.remove(u, d);
    const rotos = async () => Object.fromEntries((await enlacesDe(u, desde.id)).map((l) => [l.targetType, l.broken]));
    expect(await rotos()).toEqual({ highlight: true, document: true, page: false, note: false });
    await subjects.remove(u, s);
    expect(await rotos()).toEqual({ highlight: true, document: true, page: false, note: false });
    expect(await notes.update(u, note.id, { body: "x" })).toMatchObject({ body: "x", subject_id: null });
  });

  it("dos PATCH simultáneos de la misma página no duplican enlaces", async () => {
    const u = await usuario();
    const s = await materia(u);
    const destino = await pagina(u, s);
    const p = await pagina(u, s);
    const content = [parrafo("b1", mention("page", destino.id))];
    const r = await Promise.allSettled([pages.update(u, p.id, { base_version: 1, content }), pages.update(u, p.id, { base_version: 1, content })]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await enlacesDe(u, p.id)).toHaveLength(1);
  });
});

describe("menú @", () => {
  it("busca páginas, notas, subrayados y documentos vivos del usuario; escapa % y _", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    await pages.create(u, { id: id(), subject_id: s, title: "Equilibrio de mercado", position: "a1" });
    await notes.create(u, { id: id(), body: "El equilibrio según la nota", subject_id: s });
    const borrada = await pages.create(u, { id: id(), subject_id: s, title: "Equilibrio viejo", position: "a2" });
    await pages.remove(u, borrada.page.id);
    const otro = await usuario();
    await pages.create(otro, { id: id(), subject_id: await materia(otro), title: "Equilibrio ajeno", position: "a0" });
    const r = await links.searchMentions(u, { q: "equilibrio" });
    expect(r.items.map((i) => [i.type, i.label]).sort()).toEqual(
      [
        ["page", "Equilibrio de mercado"],
        ["note", "El equilibrio según la nota"],
        ["highlight", "El punto de equilibrio"],
      ].sort(),
    );
    expect(r.items.find((i) => i.type === "highlight")).toMatchObject({ id: h, snippet: "Libro de prueba · p. 3" });
    expect((await links.searchMentions(u, { q: "libro", types: "document" })).items.map((i) => i.type)).toEqual(["document"]);
    expect((await links.searchMentions(u, { q: "%" })).items).toEqual([]);
    expect(await settle(links.searchMentions(u, { q: "" }))).toEqual(apiErr(400));
    expect(await settle(links.searchMentions(u, { q: "x", types: "page,otra" }))).toEqual(apiErr(400));
  });
});

describe("ir al elemento (/app/go)", () => {
  it("hrefOf: página, documento, subrayado y nota llevan al lugar exacto; ajeno, sin lugar o en la papelera → null", async () => {
    const u = await usuario();
    const { s, d, h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "Idea", highlight_id: h });
    const { note: suelta } = await notes.create(u, { id: id(), body: "Suelta", subject_id: s });
    const p = await pagina(u, s);
    expect(await links.hrefOf(u, "page", p.id)).toBe(`/app/p/${p.id}`);
    expect(await links.hrefOf(u, "document", d)).toBe(`/app/d/${d}`);
    expect(await links.hrefOf(u, "highlight", h)).toBe(`/app/d/${d}?h=${h}`);
    expect(await links.hrefOf(u, "note", note.id)).toBe(`/app/d/${d}?h=${h}`);
    expect(await links.hrefOf(u, "note", suelta.id)).toBeNull(); // sin subrayado no hay un lugar al que ir
    expect(await links.hrefOf(await usuario(), "highlight", h)).toBeNull();
    await highlights.remove(u, h);
    expect(await links.hrefOf(u, "highlight", h)).toBeNull();
  });
});

/** Ok, o un error de la API (< 500). Un deadlock o un error de Postgres sin manejar sale como 500. */
const sin500 = (r: { ok: boolean; e?: unknown }) => r.ok || ((r.e as { status?: number }).status ?? 500) < 500;
const motivos = (rs: { ok: boolean; e?: unknown }[]) => JSON.stringify(rs.map((x) => (x.ok ? "ok" : String((x.e as Error).message).slice(0, 80))));

describe("PR de arreglos de la fase 5", () => {
  it("mandar un documento a la papelera manda también las notas de sus subrayados y rompe sus enlaces", async () => {
    const u = await usuario();
    const { s, d, h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "Idea", highlight_id: h });
    const p = await pagina(u, s, [parrafo("b1", mention("note", note.id))]);
    await documents.remove(u, d);
    expect(await settle(notes.update(u, note.id, { body: "x" }))).toEqual(apiErr(404));
    expect(await enlacesDe(u, p.id)).toEqual([expect.objectContaining({ targetId: note.id, broken: true })]);
  });

  it("guardar una subpágina que menciona a su padre mientras el padre va a la papelera: nunca 500 (revisor A1)", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let i = 0; i < 12; i++) {
      const padre = await pagina(u, s);
      const { page: hija } = await pages.create(u, {
        id: id(),
        subject_id: s,
        parent_page_id: padre.id,
        title: "Hija",
        position: "a0",
        content: [parrafo("b1", mention("page", padre.id))],
      });
      const r = await Promise.all([
        settle(pages.update(u, hija.id, { base_version: 1, content: [parrafo("b1", mention("page", padre.id)), parrafo(`x${i}`)] })),
        settle(pages.remove(u, padre.id)),
      ]);
      expect(r.every(sin500), motivos(r)).toBe(true);
    }
  });

  it("enlazar una nota a una página mientras su materia va a la papelera: nunca 500 (revisor A2)", async () => {
    const u = await usuario();
    for (let i = 0; i < 12; i++) {
      const s = await materia(u);
      const p = await pagina(u, s);
      const { note } = await notes.create(u, { id: id(), body: "n", subject_id: s });
      const r = await Promise.all([
        settle(links.create(u, { id: id(), source_type: "note", source_id: note.id, target_type: "page", target_id: p.id })),
        settle(subjects.remove(u, s)),
      ]);
      expect(r.every(sin500), motivos(r)).toBe(true);
    }
  });

  it("dos páginas que se mencionan entre sí y se guardan a la vez: nunca 500 (revisor A3)", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let i = 0; i < 12; i++) {
      const a = await pagina(u, s);
      const b = await pagina(u, s);
      const r = await Promise.all([
        settle(pages.update(u, a.id, { base_version: 1, content: [parrafo("b1", mention("page", b.id))] })),
        settle(pages.update(u, b.id, { base_version: 1, content: [parrafo("b1", mention("page", a.id))] })),
      ]);
      expect(r.every(sin500), motivos(r)).toBe(true);
    }
  });

  it("una automención con el id de la página en mayúsculas no da 500 ni crea un enlace (revisor A4)", async () => {
    const u = await usuario();
    const p = await pagina(u, await materia(u));
    await pages.update(u, p.id.toUpperCase(), { base_version: 1, content: [parrafo("b1", mention("page", p.id))] });
    expect(await enlacesDe(u, p.id)).toEqual([]);
  });

  it("position guarda solo las claves conocidas; el reintento con las mismas claves de más es idempotente (revisor A5)", async () => {
    const u = await usuario();
    const d = await documento(u, await materia(u));
    const sucio = { ...posicion(3), junk: "x".repeat(1000), boundingRect: { ...rect(3), more: 1 }, rects: [{ ...rect(3), extra: [1, 2] }] };
    const body = subrayado(d, { position: sucio });
    const a = await highlights.create(u, body);
    expect(a.highlight.position).toEqual(posicion(3));
    expect((await highlights.list(u, d))[0].position).toEqual(posicion(3));
    expect(await highlights.create(u, body)).toEqual({ highlight: a.highlight, created: false });
  });

  it("una página con miles de menciones se guarda: los enlaces se insertan por lotes (revisor A6)", async () => {
    const u = await usuario();
    const s = await materia(u);
    const destinos = [await pagina(u, s), await pagina(u, s), await pagina(u, s)];
    const p = await pagina(u, s);
    // 3.200 bloques con 3 menciones = 9.600 enlaces: con 7 parámetros por fila, más que los 65.535 de un solo INSERT.
    const content = Array.from({ length: 3200 }, (_, i) => ({ id: `b${i}`, type: "paragraph", content: destinos.map((d) => mention("page", d.id)) }));
    await pages.update(u, p.id, { base_version: 1, content });
    expect(await enlacesDe(u, p.id)).toHaveLength(9600);
  });

  it("menú @: con 20 páginas que coinciden también aparecen notas y subrayados", async () => {
    const u = await usuario();
    const { s } = await conSubrayado(u); // subrayado: «El punto de equilibrio»
    for (let i = 0; i < 21; i++) await pages.create(u, { id: id(), subject_id: s, title: `Equilibrio ${i}`, position: "a0" });
    await notes.create(u, { id: id(), body: "Equilibrio en la nota", subject_id: s });
    const r = await links.searchMentions(u, { q: "equilibrio" });
    expect(r.items.length).toBeLessThanOrEqual(20);
    expect(new Set(r.items.map((i) => i.type))).toEqual(new Set(["page", "note", "highlight"]));
  });

  it("mandar un subrayado a la papelera manda también sus notas y rompe los enlaces que llegan a ellas", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "De él", highlight_id: h });
    const p = await pagina(u, s, [parrafo("b1", mention("note", note.id))]);
    await highlights.remove(u, h);
    expect((await notes.list(u, { subject_id: s })).items).toEqual([]);
    expect(await enlacesDe(u, p.id)).toEqual([expect.objectContaining({ targetId: note.id, broken: true })]);
  });

  it("GET /notes?document_id=: solo las notas de los subrayados vivos de ese documento; ajeno → 404", async () => {
    const u = await usuario();
    const { s, d, h } = await conSubrayado(u);
    const otroDoc = await documento(u, s);
    const { highlight: h2 } = await highlights.create(u, subrayado(otroDoc));
    const { note } = await notes.create(u, { id: id(), body: "Del primero", highlight_id: h });
    await notes.create(u, { id: id(), body: "Del segundo", highlight_id: h2.id });
    await notes.create(u, { id: id(), body: "Suelta", subject_id: s });
    expect((await notes.list(u, { document_id: d })).items.map((n) => n.id)).toEqual([note.id]);
    expect(await settle(notes.list(await usuario(), { document_id: d }))).toEqual(apiErr(404));
    expect(await settle(notes.list(u, { document_id: d, subject_id: s }))).toEqual(apiErr(400));
  });

  it("GET /backlinks?targets=: varios destinos en una llamada, cada uno con target_*; lo ajeno se ignora; validación", async () => {
    const u = await usuario();
    const { s, d, h } = await conSubrayado(u);
    const p = await pagina(u, s, [parrafo("b1", mention("highlight", h), mention("document", d))]);
    const otro = await usuario();
    const ajena = await pagina(otro, await materia(otro));
    const r = await links.backlinks(u, { targets: `highlight:${h},document:${d},page:${ajena.id}` });
    expect(r.map((b) => [b.target_type, b.target_id, b.source_id]).sort()).toEqual(
      [
        ["document", d, p.id],
        ["highlight", h, p.id],
      ].sort(),
    );
    expect((await links.backlinks(u, { target_type: "highlight", target_id: h }))[0]).toMatchObject({ target_type: "highlight", target_id: h });
    expect(await settle(links.backlinks(u, { target_type: "page", target_id: ajena.id }))).toEqual(apiErr(404));
    expect(await settle(links.backlinks(u, { targets: "" }))).toEqual(apiErr(400));
    expect(await settle(links.backlinks(u, { targets: "page:no-uuid" }))).toEqual(apiErr(400));
    expect(await settle(links.backlinks(u, { targets: `raro:${h}` }))).toEqual(apiErr(400));
    expect(await settle(links.backlinks(u, { targets: Array.from({ length: 201 }, () => `page:${id()}`).join(",") }))).toEqual(apiErr(400));
    expect(await settle(links.backlinks(u, { targets: `highlight:${h}`, target_type: "highlight", target_id: h }))).toEqual(apiErr(400));
  });

  it("backlinks de una nota: el extracto no repite la primera línea", async () => {
    const u = await usuario();
    const { s, h } = await conSubrayado(u);
    const p = await pagina(u, s);
    for (const body of ["Título\nel resto", "Una sola línea"]) {
      const { note } = await notes.create(u, { id: id(), body, highlight_id: h });
      await links.create(u, { id: id(), source_type: "note", source_id: note.id, target_type: "page", target_id: p.id });
    }
    const r = await links.backlinks(u, { target_type: "page", target_id: p.id });
    expect(r.map((b) => [b.source_title, b.snippet])).toEqual([
      ["Título", "el resto"],
      ["Una sola línea", ""],
    ]);
  });

  it("GET /links?source_type=&source_id=: lo que enlaza un elemento, con el nombre del destino y si está roto; ajeno → 404", async () => {
    const u = await usuario();
    const { s, d, h } = await conSubrayado(u);
    const { note } = await notes.create(u, { id: id(), body: "Idea\nmás", highlight_id: h });
    const destino = await pages.create(u, { id: id(), subject_id: s, title: "Costos", position: "a1" });
    const p = await pagina(u, s, [parrafo("b1", mention("page", destino.page.id), mention("note", note.id), mention("highlight", h), mention("document", d))]);
    await pages.remove(u, destino.page.id);
    const r = await links.outgoing(u, { source_type: "page", source_id: p.id });
    expect(r.map((l) => [l.target_type, l.target_label, l.broken]).sort()).toEqual(
      [
        ["document", "Libro de prueba", false],
        ["highlight", "El punto de equilibrio", false],
        ["note", "Idea", false],
        ["page", "Costos", true],
      ].sort(),
    );
    const desdeSubrayado = await links.create(u, { id: id(), source_type: "highlight", source_id: h, target_type: "page", target_id: p.id });
    expect(await links.outgoing(u, { source_type: "highlight", source_id: h })).toEqual([{ ...desdeSubrayado.link, target_label: "Apuntes" }]);
    expect(await settle(links.outgoing(await usuario(), { source_type: "page", source_id: p.id }))).toEqual(apiErr(404));
    expect(await settle(links.outgoing(u, { source_type: "raro", source_id: p.id }))).toEqual(apiErr(400));
  });
});
