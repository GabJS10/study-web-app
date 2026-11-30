// Servicios de la API de la fase 1, contra study_test como study_app (`make test`).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { GET as getSubjectsRoute } from "../../app/api/v1/subjects/route";
import { auth } from "../../lib/auth";
import { eq } from "drizzle-orm";
import { db, withUser } from "../../lib/db";
import { pages as pagesTable } from "../schema";
import * as pages from "../../lib/pages";
import * as subjects from "../../lib/subjects";
import { plainText as extractText } from "../../lib/blocks";
import { detectLanguage } from "../../lib/page-text";

const id = () => randomUUID();

async function nuevoUsuario() {
  const { user } = await auth.api.signUpEmail({
    body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
  });
  return user.id;
}

async function materia(user: string) {
  return subjects.create(user, { id: id(), name: "Costos", position: "a0" });
}

afterAll(() => db.$client.end());

describe("materias", () => {
  it("POST idempotente: mismo id y datos devuelve lo creado; otros datos → id_conflict", async () => {
    const u = await nuevoUsuario();
    const body = { id: id(), name: "Costos", position: "a0" };
    const a = await subjects.create(u, body);
    const b = await subjects.create(u, body);
    expect(b.subject).toEqual(a.subject);
    expect([a.created, b.created]).toEqual([true, false]);
    await expect(subjects.create(u, { ...body, name: "Otra" })).rejects.toMatchObject({ status: 409, code: "id_conflict" });
    // Mismo id usado por otro usuario: también conflicto, sin revelar sus datos.
    const otro = await nuevoUsuario();
    await expect(subjects.create(otro, body)).rejects.toMatchObject({ status: 409, code: "id_conflict" });
  });

  it("validación: nombre vacío → 400 con details.fields", async () => {
    const u = await nuevoUsuario();
    await expect(subjects.create(u, { id: id(), name: "", position: "a0" })).rejects.toMatchObject({
      status: 400,
      code: "validation_error",
      details: { fields: { name: expect.any(String) } },
    });
  });
});

describe("páginas", () => {
  it("recurso de otro usuario → 404", async () => {
    const a = await nuevoUsuario();
    const b = await nuevoUsuario();
    const { subject } = await materia(a);
    const { page } = await pages.create(a, { id: id(), subject_id: subject.id, position: "a0", title: "Mía" });
    await expect(pages.get(b, page.id)).rejects.toMatchObject({ status: 404, code: "not_found" });
    await expect(pages.update(b, page.id, { base_version: 1, title: "x" })).rejects.toMatchObject({ status: 404 });
    await expect(pages.create(b, { id: id(), subject_id: subject.id, position: "a0" })).rejects.toMatchObject({ status: 404 });
    await expect(subjects.remove(b, subject.id)).rejects.toMatchObject({ status: 404 });
  });

  it("PATCH con versión vieja → 409 version_conflict con current_version", async () => {
    const u = await nuevoUsuario();
    const { subject } = await materia(u);
    const { page } = await pages.create(u, { id: id(), subject_id: subject.id, position: "a0" });
    const r = await pages.update(u, page.id, { base_version: 1, title: "v2" });
    expect(r.version).toBe(2);
    await expect(pages.update(u, page.id, { base_version: 1, title: "pisa" })).rejects.toMatchObject({
      status: 409,
      code: "version_conflict",
      details: { current_version: 2 },
    });
  });

  it("move que crea un ciclo o cambia de materia el padre → 400", async () => {
    const u = await nuevoUsuario();
    const { subject } = await materia(u);
    const { subject: otra } = await materia(u);
    const p = (await pages.create(u, { id: id(), subject_id: subject.id, position: "a0" })).page;
    const hijo = (await pages.create(u, { id: id(), subject_id: subject.id, parent_page_id: p.id, position: "a0" })).page;
    const nieto = (await pages.create(u, { id: id(), subject_id: subject.id, parent_page_id: hijo.id, position: "a0" })).page;
    await expect(pages.move(u, p.id, { parent_page_id: nieto.id, position: "a1" })).rejects.toMatchObject({ status: 400 });
    await expect(pages.move(u, p.id, { parent_page_id: p.id, position: "a1" })).rejects.toMatchObject({ status: 400 });
    const ajena = (await pages.create(u, { id: id(), subject_id: otra.id, position: "a0" })).page;
    await expect(pages.move(u, hijo.id, { parent_page_id: ajena.id, position: "a1" })).rejects.toMatchObject({ status: 400 });

    // Mover a la raíz de otra materia arrastra a los descendientes.
    const movida = await pages.move(u, hijo.id, { subject_id: otra.id, parent_page_id: null, position: "a1" });
    expect(movida).toMatchObject({ subject_id: otra.id, parent_page_id: null });
    expect((await pages.tree(u, otra.id)).map((x) => x.id).sort()).toEqual([ajena.id, hijo.id, nieto.id].sort());
  });

  it("DELETE manda a la papelera la página y sus subpáginas; borrar la materia, sus páginas", async () => {
    const u = await nuevoUsuario();
    const { subject } = await materia(u);
    const p = (await pages.create(u, { id: id(), subject_id: subject.id, position: "a0" })).page;
    const hijo = (await pages.create(u, { id: id(), subject_id: subject.id, parent_page_id: p.id, position: "a0" })).page;
    const otra = (await pages.create(u, { id: id(), subject_id: subject.id, position: "a1" })).page;
    await pages.remove(u, p.id);
    await expect(pages.get(u, hijo.id)).rejects.toMatchObject({ status: 404 });
    expect((await pages.tree(u, subject.id)).map((x) => x.id)).toEqual([otra.id]);
    await subjects.remove(u, subject.id);
    await expect(pages.get(u, otra.id)).rejects.toMatchObject({ status: 404 });
    expect(await subjects.list(u)).toEqual([]);
  });

  it("guardar extrae plain_text (con Mermaid y fórmula) y detecta el idioma", async () => {
    const u = await nuevoUsuario();
    const { subject } = await materia(u);
    const { page } = await pages.create(u, { id: id(), subject_id: subject.id, position: "a0" });
    const content = [
      { id: "b1", type: "paragraph", content: [{ type: "text", text: "El punto de equilibrio se calcula con los costos fijos", styles: {} }], children: [] },
      { id: "b2", type: "formula", props: { latex: "\\frac{CF}{P-CV}" }, children: [] },
      { id: "b3", type: "mermaid", props: { code: "flowchart TD; Ventas-->Margen" }, children: [] },
    ];
    await pages.update(u, page.id, { base_version: 1, content });
    const [row] = await withUser(u, (tx) =>
      tx.select({ plain_text: pagesTable.plainText, language: pagesTable.language }).from(pagesTable).where(eq(pagesTable.id, page.id)),
    );
    expect(row.plain_text).toContain("punto de equilibrio");
    expect(row.plain_text).toContain("\\frac{CF}{P-CV}");
    expect(row.plain_text).toContain("Ventas-->Margen");
    expect(row.language).toBe("spanish");
  });

  it("contenido de más de 2 MB → 413", async () => {
    const u = await nuevoUsuario();
    const { subject } = await materia(u);
    const { page } = await pages.create(u, { id: id(), subject_id: subject.id, position: "a0" });
    const enorme = [{ id: "b", type: "paragraph", content: [{ type: "text", text: "x".repeat(2_100_000) }] }];
    await expect(pages.update(u, page.id, { base_version: 1, content: enorme })).rejects.toMatchObject({ status: 413, code: "too_large" });
  });
});

describe("texto e idioma", () => {
  it("extrae texto de bloques anidados, tablas y enlaces", () => {
    const t = extractText([
      { type: "heading", content: [{ type: "text", text: "Título" }], children: [{ type: "paragraph", content: [{ type: "link", href: "x", content: [{ type: "text", text: "enlace" }] }] }] },
      { type: "table", content: { type: "tableContent", rows: [{ cells: [[{ type: "text", text: "celda" }], { content: [{ type: "text", text: "otra" }] }] }] } },
    ]);
    expect(t.split("\n")).toEqual(["Título", "enlace", "celda otra"]);
  });

  it("detecta español, inglés y simple", () => {
    expect(detectLanguage("El punto de equilibrio se calcula con los costos fijos")).toBe("spanish");
    expect(detectLanguage("The break-even point is computed from fixed costs")).toBe("english");
    expect(detectLanguage("hola")).toBe("simple");
  });
});

describe("HTTP", () => {
  it("sin sesión → 401 con el formato de error de 00.2", async () => {
    const res = await getSubjectsRoute(new Request("http://localhost/api/v1/subjects"));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ error: { code: "unauthenticated" } });
  });

  it("con sesión → 200 y solo sus materias", async () => {
    const res = await auth.api.signUpEmail({
      body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
      asResponse: true,
    });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const { user } = await res.json();
    await subjects.create(user.id, { id: id(), name: "Historia", position: "a0" });
    const r = await getSubjectsRoute(new Request("http://localhost/api/v1/subjects", { headers: { cookie } }));
    expect(r.status).toBe(200);
    expect((await r.json()).items.map((s: { name: string }) => s.name)).toEqual(["Historia"]);
  });
});
