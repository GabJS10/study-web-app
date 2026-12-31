// Búsqueda básica (fase 5b): GET /search sobre páginas, notas de subrayados, subrayados y texto de PDFs, en español e
// inglés. Contra study_test como study_app (`make test`).
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import * as documents from "../../lib/documents";
import * as highlights from "../../lib/highlights";
import * as notes from "../../lib/notes";
import * as pages from "../../lib/pages";
import { search } from "../../lib/search";
import * as subjects from "../../lib/subjects";
import { chunks, notes as notesT } from "../schema";
import { insertarPdf } from "./libro";

const id = () => randomUUID();
afterAll(() => db.$client.end());

const usuario = async () =>
  (await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } })).user.id;
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject.id;
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status }) });
const POS = (p: number) => {
  const r = { x1: 0.1, y1: 0.2, x2: 0.5, y2: 0.22, width: 1, height: 1, pageNumber: p };
  return { boundingRect: r, rects: [r], pageNumber: p };
};

async function documento(u: string, s: string, title = "Libro de costos", status: "ready" | "processing" = "ready") {
  const d = id();
  await withUser(u, (tx) =>
    insertarPdf(tx, { id: d, userId: u, subjectId: s, title, fileName: "x.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 10, status }),
  );
  return d;
}
async function fragmentos(u: string, d: string, items: [page: number, text: string][]) {
  await withUser(u, (tx) =>
    tx.insert(chunks).values(
      items.map(([page, content], i) => ({ id: id(), documentId: d, userId: u, pageNumber: page, chunkIndex: i, content, language: "spanish", embedding: new Array(1024).fill(0) })),
    ),
  );
}
const subrayado = async (u: string, d: string, text: string, page = 3) =>
  (await highlights.create(u, { id: id(), document_id: d, page_number: page, color: "yellow", text, position: POS(page) })).highlight.id;
const nota = async (u: string, h: string, body: string) => (await notes.create(u, { id: id(), body, highlight_id: h })).note.id;
const pagina = async (u: string, s: string, title: string, text = "") =>
  (
    await pages.create(u, {
      id: id(),
      subject_id: s,
      title,
      position: "a0",
      content: text ? [{ id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }] : [],
    })
  ).page.id;
const buscar = (u: string, q: Record<string, string>) => search(u, q).then((r) => r.items);
const ids = (items: { id: string }[]) => items.map((r) => r.id);

describe("GET /search", () => {
  it("encuentra variaciones en español e inglés en subrayados, notas, páginas y PDFs", async () => {
    const u = await usuario();
    const s = await materia(u);
    const d = await documento(u, s);
    const h = await subrayado(u, d, "Cada subrayado del capítulo sobre costos fijos");
    const n = await nota(u, h, "I need to study the break-even chapter again");
    const p = await pagina(u, s, "Resumen", "Los costos variables cambian con la producción.");
    await fragmentos(u, d, [[7, "El margen de contribución se calcula restando los costos variables."]]);

    expect(ids(await buscar(u, { q: "subrayados" }))).toContain(h);
    expect(ids(await buscar(u, { q: "studying" }))).toContain(n);
    expect(ids(await buscar(u, { q: "variable" }))).toEqual(expect.arrayContaining([p, d]));
    const pdf = (await buscar(u, { q: "contribución" })).find((r) => r.type === "document")!;
    expect(pdf).toMatchObject({ id: d, document_id: d, page_number: 7, title: "Libro de costos", subject_id: s });
    const hl = (await buscar(u, { q: "subrayados" })).find((r) => r.id === h)!;
    expect(hl).toMatchObject({ type: "highlight", title: "Libro de costos · p. 3", document_id: d, page_number: 3 });
    const nt = (await buscar(u, { q: "studying" })).find((r) => r.id === n)!;
    // El título dice dónde está la nota; su texto va en el fragmento (antes se repetía en los dos).
    expect(nt).toMatchObject({ type: "note", title: "Libro de costos · p. 3", document_id: d, subject_id: s });
    expect(nt.snippet).toContain("break-even");
  });

  it("una nota corta guardada con 'simple' se encuentra por sus variaciones", async () => {
    const u = await usuario();
    const s = await materia(u);
    const h = await subrayado(u, await documento(u, s), "texto");
    const es = await nota(u, h, "Estudio");
    const en = await nota(u, h, "Study");
    const lang = await withUser(u, (tx) => tx.select({ l: notesT.language }).from(notesT));
    expect(lang.map((r) => r.l)).toEqual(["simple", "simple"]);
    expect(ids(await buscar(u, { q: "estudiando" }))).toContain(es);
    expect(ids(await buscar(u, { q: "studies" }))).toContain(en);
  });

  it("el título de una página puntúa más que su texto, y la última palabra cuenta como prefijo", async () => {
    const u = await usuario();
    const s = await materia(u);
    const enTexto = await pagina(u, s, "Apuntes", "Hablamos del equilibrio del mercado.");
    const enTitulo = await pagina(u, s, "Punto de equilibrio", "");
    expect(ids(await buscar(u, { q: "equilibrio" })).slice(0, 2)).toEqual([enTitulo, enTexto]);
    expect(ids(await buscar(u, { q: "equil" }))).toEqual(expect.arrayContaining([enTitulo, enTexto]));
  });

  it("el texto de un PDF da un resultado por página del libro, con el fragmento marcado y sin HTML", async () => {
    const u = await usuario();
    const s = await materia(u);
    const d = await documento(u, s);
    await fragmentos(u, d, [
      [4, "El punto de equilibrio <script>alert(1)</script> se alcanza."],
      [4, "Otra vez el equilibrio en la misma página."],
      [5, "Y el equilibrio en la siguiente."],
    ]);
    const r = (await buscar(u, { q: "equilibrio" })).filter((x) => x.type === "document");
    expect(r.map((x) => x.page_number).sort()).toEqual([4, 5]);
    expect(r.every((x) => /\u0001equilibrio\u0002/.test(x.snippet))).toBe(true);
    const four = r.find((x) => x.page_number === 4)!;
    expect(four.snippet).not.toMatch(/<b>/);
  });

  it("no trae nada de la papelera, ni notas sueltas, ni PDFs sin procesar, ni nada de otro usuario", async () => {
    const u = await usuario();
    const s = await materia(u);
    const p = await pagina(u, s, "Zanahoria borrada");
    await pages.remove(u, p);
    const d = await documento(u, s);
    const h = await subrayado(u, d, "zanahoria viva");
    const n = await nota(u, h, "zanahoria en nota borrada");
    await notes.remove(u, n);
    await notes.create(u, { id: id(), body: "zanahoria suelta", subject_id: s });
    const borrado = await documento(u, s, "Borrado");
    await subrayado(u, borrado, "zanahoria del borrado");
    await fragmentos(u, borrado, [[1, "zanahoria en el pdf borrado"]]);
    await documents.remove(u, borrado);
    await fragmentos(u, await documento(u, s, "Sin procesar", "processing"), [[1, "zanahoria sin procesar"]]);
    const otro = await usuario();
    await pagina(otro, await materia(otro), "Zanahoria ajena");

    expect(ids(await buscar(u, { q: "zanahoria" }))).toEqual([h]);
  });

  it("filtra por materia y por tipos; una materia ajena da 404", async () => {
    const u = await usuario();
    const [a, b] = [await materia(u), await materia(u)];
    const pa = await pagina(u, a, "Rentabilidad A");
    const pb = await pagina(u, b, "Rentabilidad B");
    const h = await subrayado(u, await documento(u, b), "rentabilidad subrayada");
    expect(ids(await buscar(u, { q: "rentabilidad", subject_id: a }))).toEqual([pa]);
    expect(new Set(ids(await buscar(u, { q: "rentabilidad", subject_id: b })))).toEqual(new Set([pb, h]));
    expect(ids(await buscar(u, { q: "rentabilidad", types: "highlight" }))).toEqual([h]);
    const otro = await usuario();
    expect(await settle(search(u, { q: "x", subject_id: await materia(otro) }))).toEqual(apiErr(404));
  });

  it("valida q, types y limit; los operadores en q no rompen la consulta", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let i = 0; i < 3; i++) await pagina(u, s, `Inventario ${i}`);
    expect(await settle(search(u, { q: "" }))).toEqual(apiErr(400));
    expect(await settle(search(u, { q: "a".repeat(201) }))).toEqual(apiErr(400));
    expect(await settle(search(u, { q: "x", types: "page,foo" }))).toEqual(apiErr(400));
    for (const limit of ["0", "51", "abc", "1.5"]) expect(await settle(search(u, { q: "x", limit }))).toEqual(apiErr(400));
    expect(await buscar(u, { q: "inventario", limit: "2" })).toHaveLength(2);
    for (const q of ["inven:*", "a & b", "!inventario", '"inventario', "(inventario", "inventario)", "':* |", "!!!", "&"])
      expect((await settle(search(u, { q }))).ok).toBe(true);
    expect((await buscar(u, { q: '"inventario' })).length).toBe(3);
  });

  it("con varias palabras el prefijo no amplía la búsqueda; «-palabra» excluye y sola no trae nada; prefijo desde 3 letras (revisión)", async () => {
    const u = await usuario();
    const s = await materia(u);
    const solo = await pagina(u, s, "Equilibrio");
    const ambos = await pagina(u, s, "Costos y punto de equilibrio");
    const fijos = await pagina(u, s, "Costos fijos");
    expect(ids(await buscar(u, { q: "costos equil" }))).toEqual([ambos]);
    expect(ids(await buscar(u, { q: "costos -fijos" }))).toEqual([ambos]);
    expect(await buscar(u, { q: "-fijos" })).toEqual([]);
    expect(ids(await buscar(u, { q: "equ" }))).toEqual(expect.arrayContaining([solo, ambos]));
    expect(await buscar(u, { q: "eq" })).toEqual([]);
    expect(ids(await buscar(u, { q: "fijos" }))).toEqual([fijos]);
  });

  it("filtrar por materia no espera a quien la tiene bloqueada (sin FOR SHARE en una lectura; CodeRabbit, PR #9)", async () => {
    const u = await usuario();
    const s = await materia(u);
    await pagina(u, s, "Inventario");
    let soltar!: () => void;
    const bloqueo = withUser(u, async (tx) => {
      await tx.execute(sql`select 1 from subjects where id = ${s} for update`);
      await new Promise<void>((r) => (soltar = r));
    });
    await new Promise((r) => setTimeout(r, 100));
    const r = await Promise.race([buscar(u, { q: "inventario", subject_id: s }), new Promise((r) => setTimeout(() => r("esperó"), 1500))]);
    soltar();
    await bloqueo;
    expect(r).not.toBe("esperó");
  });
});
