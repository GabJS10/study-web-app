// Libros (docs/plan-lectores.md, fase 1): Salas, posición, papelera y alcance del asistente.
import { randomUUID as id } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { clearMessages, messages } from "../../lib/assistant";
import { lockUser, withUser } from "../../lib/db";
import * as documents from "../../lib/documents";
import * as flashcards from "../../lib/flashcards";
import * as focus from "../../lib/focus";
import * as highlights from "../../lib/highlights";
import * as notes from "../../lib/notes";
import * as pages from "../../lib/pages";
import { search } from "../../lib/rag";
import * as readings from "../../lib/readings";
import * as subjects from "../../lib/subjects";
import { chunks, readingLog } from "../schema";
import { insertarPdf } from "./libro";
import { crearSesion } from "./sesion";

const VECTOR = Array.from({ length: 1024 }, (_, i) => (i ? 0 : 1));
const usuario = async () => (await crearSesion()).user.id;
const sala = async (u: string, name = "Ensayo", position = "a0") => (await subjects.create(u, { id: id(), name, position })).subject.id;
const papel = async (u: string, extra: object = {}) => (await readings.create(u, { id: id(), title: "Rayuela", position: "a0", ...extra })).reading;
async function pdf(u: string, texto = "Galileo observó Júpiter.", subjectId?: string) {
  const d = id();
  await withUser(u, async (tx) => {
    await insertarPdf(tx, { id: d, userId: u, subjectId, title: "Libro", fileName: "l.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 100, status: "ready" });
    await tx.insert(chunks).values({ documentId: d, userId: u, pageNumber: 1, chunkIndex: 0, content: texto, language: "spanish", embedding: VECTOR });
  });
  return d;
}
async function subrayado(u: string, document_id: string) {
  const r = { x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.22, width: 1, height: 1, pageNumber: 3 };
  return (await highlights.create(u, { id: id(), document_id, page_number: 3, color: "yellow", text: "Una idea", position: { boundingRect: r, rects: [r], pageNumber: 3 } })).highlight.id;
}
const leidas = async (u: string, r: string) => (await withUser(u, (tx) => tx.select().from(readingLog).where(eq(readingLog.readingId, r)))).map((x) => x.pages);
const status = (n: number) => expect.objectContaining({ status: n });

describe("libros y Salas", () => {
  it("author_if_empty no pisa el autor que ya hay", async () => {
    const u = await usuario();
    const { id: r } = await papel(u);
    expect(await readings.update(u, r, { author_if_empty: "Del PDF", cover_color: "#c81e1e" })).toMatchObject({ author: "Del PDF", cover_color: "#c81e1e" });
    expect(await readings.update(u, r, { author_if_empty: "Otro", cover_color: "#143cdc" })).toMatchObject({ author: "Del PDF", cover_color: "#143cdc" });
  });

  it("un libro puede estar en dos Salas o en ninguna, y repetir el POST no duplica", async () => {
    const u = await usuario();
    const [a, b] = [await sala(u, "A", "a0"), await sala(u, "B", "a1")];
    const body = { id: id(), title: "Rayuela", position: "a0", subject_ids: [b, a, a] };
    const uno = await readings.create(u, body);
    const dos = await readings.create(u, body);
    expect([uno.created, dos.created]).toEqual([true, false]);
    expect(dos.reading).toEqual(uno.reading);
    expect(uno.reading.subject_ids).toEqual([a, b]); // en el orden de las Salas
    await expect(readings.create(u, { ...body, subject_ids: [a] })).rejects.toEqual(status(409));
    for (const s of [a, b]) expect((await readings.list(u, { subject_id: s })).items.map((r) => r.id)).toEqual([body.id]);
    expect((await readings.update(u, body.id, { subject_ids: [], favorite: true })).subject_ids).toEqual([]);
    expect((await readings.list(u, {})).items).toMatchObject([{ id: body.id, favorite: true }]);
  });

  it("lo ajeno da 404 y no cambia", async () => {
    const [ana, bruno] = [await usuario(), await usuario()];
    const r = await papel(ana);
    const suya = await sala(bruno);
    for (const p of [
      () => readings.get(bruno, r.id),
      () => readings.update(bruno, r.id, { subject_ids: [suya] }),
      () => readings.savePosition(bruno, r.id, { page: 1 }),
      () => readings.update(ana, r.id, { subject_ids: [suya] }),
      () => pages.create(bruno, { id: id(), reading_id: r.id, title: "x", position: "a0" }),
      () => pages.listAll(bruno, { reading_id: r.id }),
    ])
      await expect(p()).rejects.toEqual(status(404));
    expect(await readings.get(ana, r.id)).toEqual(r);
  });

  it("borrar una Sala conserva sus libros, cuadernos, tarjetas y notas", async () => {
    const u = await usuario();
    const [a, b] = [await sala(u, "A", "a0"), await sala(u, "B", "a1")];
    const d = await pdf(u, undefined, a);
    await readings.update(u, d, { subject_ids: [a, b] });
    const h = await subrayado(u, d);
    const delLibro = (await flashcards.create(u, { items: [{ id: id(), front: "f", back: "b", origin: "manual", highlight_id: h }] })).items[0];
    const suelta = (await flashcards.create(u, { items: [{ id: id(), front: "f", back: "b", origin: "manual", subject_id: a }] })).items[0];
    expect(delLibro.subject_id).toBe(a);
    await notes.create(u, { id: id(), highlight_id: h, body: "nota" });
    const p = (await pages.create(u, { id: id(), subject_id: a, title: "Cuaderno", position: "a0" })).page.id;
    const hija = (await pages.create(u, { id: id(), subject_id: a, parent_page_id: p, title: "Hija", position: "a0" })).page.id;
    await subjects.remove(u, a);
    expect(await documents.get(u, d)).toMatchObject({ reading_id: d, subject_ids: [b] });
    const quedan = (await flashcards.list(u, {})).items;
    expect(quedan.find((f) => f.id === delLibro.id)?.subject_id).toBe(b);
    expect(quedan.find((f) => f.id === suelta.id)?.subject_id).toBeNull();
    expect((await notes.list(u, { subject_id: b })).items).toHaveLength(1);
    const sueltas = (await pages.listAll(u, {})).filter((x) => !x.subject_id);
    expect(sueltas.map((x) => [x.id, x.parent_page_id]).sort()).toEqual([[p, null], [hija, p]].sort());
  });

  it("quitar un libro con PDF manda los dos a la papelera y suelta sus cuadernos", async () => {
    const u = await usuario();
    const d = await pdf(u);
    const p = (await pages.create(u, { id: id(), reading_id: d, title: "Cuaderno", position: "a0" })).page.id;
    await readings.remove(u, d);
    await expect(documents.get(u, d)).rejects.toEqual(status(404));
    await expect(readings.get(u, d)).rejects.toEqual(status(404));
    expect(await pages.get(u, p)).toMatchObject({ subject_id: null, reading_id: null });
  });

  it("al cambiar el título del libro cambia el de su PDF, que es el de las citas", async () => {
    const u = await usuario();
    const d = await pdf(u);
    await readings.update(u, d, { title: "Sidereus Nuncius" });
    expect((await documents.get(u, d)).title).toBe("Sidereus Nuncius");
    await expect(readings.update(u, d, { total_pages: 5 })).rejects.toEqual(status(400));
  });
});

describe("arreglos de la revisión", () => {
  it("renombrar un libro espera a la papelera: si no, cada una bloquearía lo que la otra necesita", async () => {
    const u = await usuario();
    const d = await pdf(u);
    let listo = false;
    let renombrar!: Promise<unknown>;
    await withUser(u, async (tx) => {
      await lockUser(tx, u); // lo primero que hace la papelera
      renombrar = readings.update(u, d, { title: "Otro" }).then(() => (listo = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(listo).toBe(false);
    });
    await renombrar;
    expect((await documents.get(u, d)).title).toBe("Otro");
  });

  it("al mover un cuaderno de una Sala a un libro, sus tarjetas van con él", async () => {
    const u = await usuario();
    const [a, b] = [await sala(u, "A", "a0"), await sala(u, "B", "a1")];
    const r = await papel(u, { subject_ids: [b] });
    const p = (await pages.create(u, { id: id(), subject_id: a, title: "C", position: "a0" })).page.id;
    const hija = (await pages.create(u, { id: id(), subject_id: a, parent_page_id: p, title: "H", position: "a0" })).page.id;
    await flashcards.create(u, { items: [{ id: id(), front: "f", back: "b", origin: "manual", page_id: hija }] });
    await pages.move(u, p, { reading_id: r.id, parent_page_id: null, position: "a1" });
    expect((await flashcards.list(u, { subject_id: a })).items).toEqual([]);
    expect((await flashcards.list(u, { subject_id: b })).items).toMatchObject([{ subject_id: b }]);
  });

  it("reenviar una sesión tras borrar su libro o su Sala no da error, y una nueva se guarda sin ellos", async () => {
    const u = await usuario();
    const s = await sala(u);
    const r = await papel(u);
    const p = (await pages.create(u, { id: id(), subject_id: s, title: "C", position: "a0" })).page.id;
    const sesion = (extra: object) => ({ id: id(), phase: "focus", started_at: new Date(Date.now() - 1_500_000).toISOString(), ended_at: new Date().toISOString(), completed: true, ...extra });
    const [uno, dos] = [sesion({ reading_id: r.id }), sesion({ subject_id: s, page_id: p })];
    for (const x of [uno, dos]) expect(await focus.createSession(u, x)).toEqual({ created: true });
    await readings.remove(u, r.id);
    await subjects.remove(u, s);
    for (const x of [uno, dos]) {
      expect(await focus.createSession(u, x)).toEqual({ created: false });
      expect(await focus.createSession(u, { ...x, id: id() })).toEqual({ created: true });
    }
    await expect(focus.createSession(u, { ...uno, reading_id: (await papel(u)).id })).rejects.toEqual(status(409));
  });
});

describe("posición de lectura", () => {
  it("guarda página y punto, empieza el libro y lo termina en la última", async () => {
    const u = await usuario();
    const d = await pdf(u);
    expect(await readings.savePosition(u, d, { page: 5, offset: 0.4 })).toMatchObject({ pages_read: 5, page_offset: expect.closeTo(0.4), status: "reading", total_pages: 100 });
    expect((await readings.get(u, d)).last_read_at).not.toBeNull();
    await readings.savePosition(u, d, { page: 90 }); // un salto no es leer 85 páginas
    expect(await readings.savePosition(u, d, { page: 100 })).toMatchObject({ status: "done" });
    expect((await readings.savePosition(u, d, { page: 3 })).status).toBe("done"); // releer no lo devuelve a «leyendo»
    expect(await leidas(u, d)).toEqual([5, 10]);
    await expect(readings.savePosition(u, d, { page: 101 })).rejects.toEqual(status(400));
    await expect(readings.savePosition(u, d, { page: 1, offset: 2 })).rejects.toEqual(status(400));
  });

  it("en papel cuenta todo lo avanzado", async () => {
    const u = await usuario();
    const r = await papel(u, { total_pages: 200 });
    await readings.savePosition(u, r.id, { page: 60 });
    expect(await leidas(u, r.id)).toEqual([60]);
  });
});

describe("cuadernos", () => {
  it("van a un libro, a una Sala o sueltos, nunca a los dos; al mover arrastran a sus hijas", async () => {
    const u = await usuario();
    const s = await sala(u);
    const r = await papel(u);
    await expect(pages.create(u, { id: id(), subject_id: s, reading_id: r.id, title: "x", position: "a0" })).rejects.toEqual(status(400));
    const p = (await pages.create(u, { id: id(), title: "Suelta", position: "a0" })).page.id;
    const h = (await pages.create(u, { id: id(), parent_page_id: p, title: "Hija", position: "a0" })).page.id;
    await pages.move(u, p, { reading_id: r.id, parent_page_id: null, position: "a1" });
    expect((await pages.listAll(u, { reading_id: r.id })).map((x) => x.id).sort()).toEqual([p, h].sort());
    await pages.move(u, p, { parent_page_id: null, position: "a2" }); // sin lugar: se queda
    expect(await pages.get(u, h)).toMatchObject({ reading_id: r.id, subject_id: null });
  });
});

describe("alcance del asistente", () => {
  it("libro, Sala, biblioteca y cuaderno de un libro buscan solo donde toca", async () => {
    const u = await usuario();
    const s = await sala(u);
    const [a, b] = [await pdf(u, "Galileo observó Júpiter.", s), await pdf(u, "Galileo escribió en Padua.")];
    await pdf(await usuario(), "Galileo de otra persona.");
    const cuaderno = (await pages.create(u, { id: id(), reading_id: b, title: "C", position: "a0" })).page.id;
    const suelta = (await pages.create(u, { id: id(), title: "S", position: "a1" })).page.id;
    const donde = async (scope: Parameters<typeof search>[1]) =>
      [...new Set((await withUser(u, (tx) => search(tx, scope, "Galileo", VECTOR))).fragments.map((f) => f.document_id))].sort();
    expect(await donde({ type: "document", id: b })).toEqual([b]);
    expect(await donde({ type: "subject", id: s })).toEqual([a]);
    expect(await donde({ type: "library" })).toEqual([a, b].sort());
    expect(await donde({ type: "page", id: cuaderno })).toEqual([b]);
    expect(await donde({ type: "page", id: suelta })).toEqual([a, b].sort());
  });

  it("la conversación de la biblioteca no lleva id; las demás sí", async () => {
    const u = await usuario();
    expect((await messages(u, { scope_type: "library" })).items).toEqual([]);
    await clearMessages(u, { scope_type: "library" });
    await expect(messages(u, { scope_type: "subject" })).rejects.toEqual(status(400));
  });
});
