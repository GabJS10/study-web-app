// Refuerzo del RAG (fase 5): lo subrayado y, desde una página, lo enlazado a ella suben en la mezcla RRF.
// Contra study_test como study_app (`make test`). Sin OpenRouter: se llama a search() con vectores deterministas.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import { search } from "../../lib/rag";
import * as subjects from "../../lib/subjects";
import { chunks, documents, highlights, links, pages } from "../schema";

const id = () => randomUUID();
afterAll(() => db.$client.end());

const usuario = async () =>
  (await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } })).user.id;
const vec = (i: number, j?: number, w = 0) => {
  const v = new Array(1024).fill(0);
  v[i] = 1;
  if (j !== undefined) v[j] = w;
  return v;
};
const POS = { boundingRect: { x1: 0.1, y1: 0.1, x2: 0.5, y2: 0.12, width: 1, height: 1, pageNumber: 1 }, rects: [], pageNumber: 1 };
const Q = "zzzqx"; // sin coincidencias por palabras: solo cuenta la búsqueda por vectores

/** Materia con dos documentos de una página: A (idéntico a la pregunta) y B (un poco menos parecido). */
async function escenario(u: string) {
  const s = (await subjects.create(u, { id: id(), name: "Historia", position: "a0" })).subject.id;
  const [a, b, page] = [id(), id(), id()];
  await withUser(u, async (tx) => {
    for (const [d, t] of [
      [a, "A"],
      [b, "B"],
    ])
      await tx.insert(documents).values({ id: d, userId: u, subjectId: s, title: t, fileName: `${t}.pdf`, s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 1, status: "ready" });
    await tx.insert(chunks).values([
      { id: id(), documentId: a, userId: u, pageNumber: 1, chunkIndex: 0, content: "La toma de Granada fue en 1492.", language: "spanish", embedding: vec(0) },
      { id: id(), documentId: b, userId: u, pageNumber: 1, chunkIndex: 0, content: "El  concilio de\nClermont fue en 1095.", language: "spanish", embedding: vec(0, 1, 0.3) },
    ]);
    await tx.insert(pages).values({ id: page, userId: u, subjectId: s, title: "Apuntes", position: "a0", language: "spanish" });
  });
  return { s, a, b, page };
}
const titulos = async (u: string, scope: { type: "subject" | "page"; id: string }) =>
  (await withUser(u, (tx) => search(tx, scope, Q, vec(0)))).fragments.map((f) => f.document_title);
const subrayar = (u: string, doc: string, extra: Partial<typeof highlights.$inferInsert> = {}) => {
  const h = id();
  return withUser(u, (tx) =>
    tx.insert(highlights).values({ id: h, userId: u, documentId: doc, pageNumber: 1, color: "yellow", text: "concilio de Clermont", position: POS, language: "spanish", ...extra }),
  ).then(() => h);
};

describe("refuerzo del RAG", () => {
  it("sin subrayados ni enlaces manda el más parecido", async () => {
    const u = await usuario();
    const { s } = await escenario(u);
    expect(await titulos(u, { type: "subject", id: s })).toEqual(["A", "B"]);
  });

  it("un fragmento subrayado (aunque cambien los espacios) sube frente a uno más parecido sin subrayar", async () => {
    const u = await usuario();
    const { s, b } = await escenario(u);
    await subrayar(u, b);
    expect(await titulos(u, { type: "subject", id: s })).toEqual(["B", "A"]);
  });

  it("un subrayado en la papelera o de otra página no suma", async () => {
    const u = await usuario();
    const { s, b } = await escenario(u);
    await subrayar(u, b, { deletedAt: new Date().toISOString() });
    await subrayar(u, b, { pageNumber: 2 });
    expect(await titulos(u, { type: "subject", id: s })).toEqual(["A", "B"]);
  });

  it("desde una página, un documento enlazado a ella sube; desde la materia, no", async () => {
    const u = await usuario();
    const { s, b, page } = await escenario(u);
    await withUser(u, (tx) => tx.insert(links).values({ userId: u, sourceType: "page", sourceId: page, targetType: "document", targetId: b }));
    expect(await titulos(u, { type: "page", id: page })).toEqual(["B", "A"]);
    expect(await titulos(u, { type: "subject", id: s })).toEqual(["A", "B"]);
  });

  it("desde una página, un subrayado enlazado a ella suma dos veces (subrayado y enlazado)", async () => {
    const u = await usuario();
    const { page, b } = await escenario(u);
    const h = await subrayar(u, b);
    await withUser(u, (tx) => tx.insert(links).values({ userId: u, sourceType: "page", sourceId: page, targetType: "highlight", targetId: h }));
    const r = await withUser(u, (tx) => search(tx, { type: "page", id: page }, Q, vec(0)));
    expect(r.fragments[0].document_title).toBe("B");
    expect(r.fragments[0].score - r.fragments[1].score).toBeGreaterThan(1 / 61);
  });

  it("un enlace roto no suma", async () => {
    const u = await usuario();
    const { b, page } = await escenario(u);
    await withUser(u, (tx) =>
      tx.insert(links).values({ userId: u, sourceType: "page", sourceId: page, targetType: "document", targetId: b, broken: true }),
    );
    expect(await titulos(u, { type: "page", id: page })).toEqual(["A", "B"]);
  });

  it("nada de otro usuario suma (RLS), aunque apunte a mi página y mi documento", async () => {
    const u = await usuario();
    const otro = await usuario();
    const { b, page } = await escenario(u);
    await withUser(otro, (tx) => tx.insert(links).values({ userId: otro, sourceType: "page", sourceId: page, targetType: "document", targetId: b }));
    expect(await titulos(u, { type: "page", id: page })).toEqual(["A", "B"]);
  });
});
