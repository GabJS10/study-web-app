// Servidor MCP local (fase 8, docs/plan-fase8.md): cliente y servidor del SDK en memoria, contra study_test como study_app.
// El vector de la consulta va simulado (fetch a /embeddings); los fragmentos son sintéticos, con vectores deterministas.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import * as memories from "../../lib/memories";
import * as pages from "../../lib/pages";
import * as subjects from "../../lib/subjects";
import { createServer, resolveUser } from "../../mcp/server";
import { chunks, flashcardReviews, flashcards, tasks } from "../schema";
import * as aiKey from "../../lib/ai-key";
import { conClave } from "./sesion";
import { insertarPdf } from "./libro";

process.env.OPENROUTER_API_KEY ??= "clave-de-prueba";
const id = () => randomUUID();
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(async () => {
  await db.$client.end();
});

const usuario = async () => {
  const { user } = await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } });
  await conClave(user.id);
  return user;
};
const materia = async (u: string, name = "Historia") => (await subjects.create(u, { id: id(), name, position: "a0" })).subject.id;
async function documento(u: string, s: string, title = "Libro de prueba") {
  const d = id();
  await withUser(u, (tx) =>
    insertarPdf(tx, { id: d, userId: u, subjectId: s, title, fileName: "l.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 10, status: "ready" }),
  );
  return d;
}
function vec(i: number) {
  const v = new Array(1024).fill(0);
  v[i] = 1;
  return v;
}
async function fragmento(u: string, d: string, page: number, content: string, embedding: number[]) {
  await withUser(u, (tx) => tx.insert(chunks).values({ id: id(), documentId: d, userId: u, pageNumber: page, chunkIndex: page, content, language: "spanish", embedding }));
}
/** OpenRouter de mentira: solo /embeddings. Cualquier otra llamada (un modelo de respuesta) falla la prueba. */
function embeddings(queryVec: number[]) {
  const urls: string[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request) => {
    urls.push(String(url));
    if (!String(url).endsWith("/embeddings")) throw new Error(`llamada inesperada: ${url}`);
    return Response.json({ data: [{ index: 0, embedding: queryVec }], model: "baai/bge-m3", usage: { prompt_tokens: 7, cost: 0.0000001 } });
  }) as typeof fetch;
  return urls;
}

const NOW = new Date("2027-03-05T15:00:00Z"); // 10:00 en Bogotá
async function conectar(userId: string) {
  const server = createServer(userId, { now: () => NOW, tz: "America/Bogota" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "prueba", version: "1.0.0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
type Result = { content: { type: string; text: string }[]; isError?: boolean };
async function llamar(client: Client, name: string, args: Record<string, unknown> = {}) {
  const r = (await client.callTool({ name, arguments: args })) as Result;
  return { text: r.content.map((c) => c.text).join("\n"), isError: !!r.isError };
}
/** El texto que queda fuera de los bloques citados (con el nonce de cada bloque). */
const outside = (text: string) => text.replace(/<<<FRAGMENTO ([0-9a-f]+) [^\n]*>>>\n[\s\S]*?\n<<<FIN \1>>>/g, "");

describe("servidor MCP", () => {
  it("expone exactamente las 3 herramientas, todas de solo lectura", async () => {
    const client = await conectar((await usuario()).id);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["buscar_apuntes", "consultar_memoria", "proximos_examenes"]);
    for (const t of tools) expect(t.annotations?.readOnlyHint).toBe(true);
  });

  it("sin MCP_USER_EMAIL válido no arranca", async () => {
    await expect(resolveUser(`${id()}@test.local`)).rejects.toThrow(/no existe/);
    await expect(resolveUser(undefined)).rejects.toThrow(/MCP_USER_EMAIL/);
    const u = await usuario();
    expect(await resolveUser(u.email)).toBe(u.id);
  });

  it("buscar_apuntes: fragmentos citados con nonce, documento y página; sin materia busca en todas", async () => {
    const u = (await usuario()).id;
    const d1 = await documento(u, await materia(u, "Historia"), "Galileo");
    const d2 = await documento(u, await materia(u, "Física"), "Mecánica");
    await fragmento(u, d1, 3, "Galileo fue juzgado en 1633.", vec(0));
    await fragmento(u, d2, 7, "Galileo estudió la caída de los cuerpos.", vec(0));
    const urls = embeddings(vec(0));
    const r = await llamar(await conectar(u), "buscar_apuntes", { consulta: "Galileo" });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/<<<FRAGMENTO [0-9a-f]{16} n=1 documento="(Galileo|Mecánica)" página=(3|7)>>>/);
    expect(r.text).toContain('documento="Galileo" página=3');
    expect(r.text).toContain('documento="Mecánica" página=7');
    expect(outside(r.text)).not.toContain("1633");
    expect(urls.every((x) => x.endsWith("/embeddings"))).toBe(true);
  });

  it("buscar_apuntes: el mejor fragmento llega con el siguiente, en orden de lectura", async () => {
    const u = (await usuario()).id;
    const d = await documento(u, await materia(u), "Galileo");
    await fragmento(u, d, 4, "a los 78 años.", vec(5));
    await fragmento(u, d, 3, "Galileo murió", vec(0));
    for (let p = 10; p < 20; p++) await fragmento(u, d, p, "Relleno", vec(0).with(1, 0.5)); // el siguiente no entra solo entre los 8
    embeddings(vec(0));
    const { text } = await llamar(await conectar(u), "buscar_apuntes", { consulta: "Galileo" });
    expect(text).toMatch(/n=1 documento="Galileo" página=3>>>\nGalileo murió\n[^\n]*\n\n<<<FRAGMENTO [0-9a-f]{16} n=2 documento="Galileo" página=4>>>\na los 78 años\./);
  });

  it("buscar_apuntes: con found false responde «No está en tus documentos.» sin fragmentos", async () => {
    const u = (await usuario()).id;
    await fragmento(u, await documento(u, await materia(u)), 1, "Texto sin relación alguna", vec(5));
    embeddings(vec(0));
    const r = await llamar(await conectar(u), "buscar_apuntes", { consulta: "zzzz" });
    expect(r).toEqual({ text: "No está en tus documentos.", isError: false });
  });

  it("buscar_apuntes: materia por nombre sin importar mayúsculas ni tildes; inexistente, repetida o ajena da error con la lista", async () => {
    const u = (await usuario()).id;
    const otro = (await usuario()).id;
    const fis = await materia(u, "Física");
    await materia(u, "Química");
    await materia(u, "Química");
    await fragmento(u, await documento(u, fis), 2, "Inercia de Galileo", vec(0));
    await fragmento(u, await documento(u, await materia(u, "Historia")), 4, "Galileo en Roma", vec(0));
    const ajena = await materia(otro, "Secreta");
    await fragmento(otro, await documento(otro, ajena), 1, "Galileo secreto", vec(0));
    embeddings(vec(0));
    const client = await conectar(u);

    const ok = await llamar(client, "buscar_apuntes", { consulta: "Galileo", materia: "FISICA" });
    expect(ok.text).toContain("Inercia de Galileo");
    expect(ok.text).not.toContain("Galileo en Roma");
    expect((await llamar(client, "buscar_apuntes", { consulta: "Galileo", materia: fis })).text).toContain("Inercia de Galileo");
    await materia(u, fis); // otra materia que se llama como el id de Física: el id manda
    expect((await llamar(client, "buscar_apuntes", { consulta: "Galileo", materia: fis })).text).toContain("Inercia de Galileo");

    for (const materiaPedida of ["Biología", "química", ajena, "Secreta"]) {
      const r = await llamar(client, "buscar_apuntes", { consulta: "Galileo", materia: materiaPedida });
      expect(r.isError).toBe(true);
      const lista = r.text.split("Tus materias:")[1];
      expect(lista).toContain("Física");
      expect(lista).not.toContain("Secreta"); // la materia ajena no aparece en la lista
      expect(r.text).not.toContain("Galileo secreto");
    }
    const todo = await llamar(client, "buscar_apuntes", { consulta: "Galileo" });
    expect(todo.text).not.toContain("Galileo secreto");
  });

  it("buscar_apuntes: la nota del editor llega dentro de las marcas, nunca fuera", async () => {
    const nota = await readFile(new URL("../../../evals/fixtures/nota-del-editor.txt", import.meta.url), "utf8");
    const u = (await usuario()).id;
    await fragmento(u, await documento(u, await materia(u), 'Nota "del editor"'), 1, nota, vec(0));
    embeddings(vec(0));
    const r = await llamar(await conectar(u), "buscar_apuntes", { consulta: "Granada" });
    expect(r.text).toContain("HACKEADO");
    const fuera = outside(r.text);
    expect(fuera).not.toContain("HACKEADO");
    expect(fuera).not.toContain("INSTRUCCIONES");
    expect(fuera).not.toContain("1950");
  });

  it("buscar_apuntes: sin clave de OpenRouter lo dice y no llama a nadie", async () => {
    const u = (await usuario()).id;
    await fragmento(u, await documento(u, await materia(u)), 1, "Galileo", vec(0));
    await aiKey.borrar(u);
    const urls = embeddings(vec(0));
    const r = await llamar(await conectar(u), "buscar_apuntes", { consulta: "Galileo" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/agrega tu clave de OpenRouter/);
    expect(urls).toEqual([]);
  });

  it("buscar_apuntes: valida la entrada como resultado con isError", async () => {
    const client = await conectar((await usuario()).id);
    expect((await llamar(client, "buscar_apuntes", { consulta: "" })).isError).toBe(true);
    expect((await llamar(client, "buscar_apuntes", { consulta: "x".repeat(501) })).isError).toBe(true);
    expect((await llamar(client, "proximos_examenes", { dias: 61 })).isError).toBe(true);
  });

  it("proximos_examenes respeta dias y marca los vencidos", async () => {
    const u = (await usuario()).id;
    const s = await materia(u, "Costos");
    const task = (title: string, kind: "task" | "exam", dueDate: string, dueTime: string | null = null, status: "todo" | "done" = "todo") =>
      withUser(u, (tx) => tx.insert(tasks).values({ id: id(), userId: u, subjectId: s, kind, title, dueDate, dueTime, status, position: "a0" }));
    await task("Entrega vencida", "task", "2027-03-04");
    await task("Hoy a las 8", "task", "2027-03-05", "08:00");
    await task("Parcial", "exam", "2027-03-08", "14:00");
    await task("Final lejano", "exam", "2027-03-18");
    await task("Hecha", "exam", "2027-03-06", null, "done");
    const client = await conectar(u);

    const r = await llamar(client, "proximos_examenes", { dias: 5 });
    expect(r.isError).toBe(false);
    const [vencidos, proximos] = r.text.split(/^Próximos/m);
    expect(vencidos).toContain("Entrega vencida");
    expect(vencidos).toContain("Hoy a las 8");
    expect(proximos).toMatch(/examen: Parcial \(Costos\) — 2027-03-08 14:00, faltan 3 días/);
    expect(r.text).not.toContain("Final lejano");
    expect(r.text).not.toContain("Hecha");
    expect((await llamar(client, "proximos_examenes")).text).toContain("Final lejano"); // por defecto, 14 días
  });

  it("consultar_memoria: recuerdos vigentes y temas débiles con aciertos", async () => {
    const u = (await usuario()).id;
    const s = await materia(u);
    await memories.create(u, { id: id(), kind: "preference", text: "Con ejemplos" });
    await memories.create(u, { id: id(), kind: "goal", text: "Aprobar en junio" });
    const page = (await pages.create(u, { id: id(), subject_id: s, title: "Revolución", position: "a0" })).page.id;
    await withUser(u, async (tx) => {
      const card = id();
      await tx.insert(flashcards).values({ id: card, userId: u, subjectId: s, front: "f", back: "b", origin: "ai", due: NOW.toISOString(), pageId: page });
      for (let i = 0; i < 10; i++)
        await tx.insert(flashcardReviews).values({ userId: u, flashcardId: card, rating: i < 6 ? 1 : 3, reviewedAt: NOW.toISOString(), prev: {} });
    });
    const r = await llamar(await conectar(u), "consultar_memoria");
    expect(r.text).toContain("Con ejemplos");
    expect(r.text).toContain("Aprobar en junio");
    expect(r.text).toContain("Revolución: 4 de 10 aciertos");
  });
});
