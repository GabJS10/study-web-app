// Comandos con IA (fase 6) y «Preguntar» desde un subrayado, contra study_test como study_app (`make test`).
// OpenRouter va simulado (fetch): nunca se llama de verdad.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { CommandEvent } from "../../lib/api-types";
import { prepareAsk, runAsk } from "../../lib/assistant";
import { auth } from "../../lib/auth";
import { prepareCommand, runCommand, validate } from "../../lib/commands";
import { db, withUser } from "../../lib/db";
import * as highlights from "../../lib/highlights";
import * as pages from "../../lib/pages";
import { consume, PER_MINUTE } from "../../lib/quota";
import * as subjects from "../../lib/subjects";
import { chunks, documents } from "../schema";
import { conClave } from "./sesion";
import { insertarPdf } from "./libro";

process.env.REDIS_URL = "redis://127.0.0.1:6379/14"; // base aparte, como en assistant.test.ts
process.env.OPENROUTER_API_KEY ??= "clave-de-prueba";

const id = () => randomUUID();
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(() => db.$client.end());

const usuario = async () =>
  conClave((await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } })).user.id);
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Economía", position: "a0" })).subject.id;
const parrafo = (blockId: string, text: string) => ({ id: blockId, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const TEXTO = "El punto de equilibrio es el nivel de ventas en el que los ingresos igualan a los costos totales.";
async function pagina(u: string, content: unknown[] = [parrafo("b1", TEXTO), parrafo("b2", "Los costos fijos no cambian con la producción.")]) {
  return (await pages.create(u, { id: id(), subject_id: await materia(u), title: "Costos", position: "a0", content })).page.id;
}
async function documento(u: string, s: string) {
  const d = id();
  await withUser(u, (tx) =>
    insertarPdf(tx, { id: d, userId: u, subjectId: s, title: "Libro", fileName: "l.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 10, status: "ready" }),
  );
  return d;
}
async function docConSubrayado(u: string) {
  const s = await materia(u);
  const d = await documento(u, s);
  const v = new Array(1024).fill(0);
  v[0] = 1;
  await withUser(u, (tx) =>
    tx.insert(chunks).values({ id: id(), documentId: d, userId: u, pageNumber: 3, chunkIndex: 0, content: `Capítulo 4. ${TEXTO} Se calcula dividiendo los costos fijos.`, language: "spanish", embedding: v }),
  );
  const rect = { x1: 0.1, y1: 0.2, x2: 0.4, y2: 0.22, width: 1, height: 1, pageNumber: 3 };
  const { highlight } = await highlights.create(u, {
    id: id(),
    document_id: d,
    page_number: 3,
    color: "yellow",
    text: "El punto de equilibrio",
    position: { boundingRect: rect, rects: [rect], pageNumber: 3 },
  });
  return { s, d, h: highlight.id, v };
}
async function otroSubrayado(u: string, d: string, page = 4, text = "y los costos totales") {
  const rect = { x1: 0.1, y1: 0.1, x2: 0.4, y2: 0.12, width: 1, height: 1, pageNumber: page };
  return (await highlights.create(u, { id: id(), document_id: d, page_number: page, color: "yellow", text, position: { boundingRect: rect, rects: [rect], pageNumber: page } })).highlight.id;
}
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number, code?: string) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status, ...(code && { code }) }) });

/** OpenRouter de mentira: cada /chat/completions responde la siguiente respuesta de la lista (la última se repite). */
function openRouter(answers: string[], queryVec?: number[]) {
  const calls: { url: string; body: { messages: { role: string; content: string }[]; response_format?: unknown } }[] = [];
  let i = 0;
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    calls.push({ url: String(url), body });
    if (String(url).endsWith("/embeddings")) return Response.json({ data: [{ index: 0, embedding: queryVec }], model: "baai/bge-m3", usage: { prompt_tokens: 3 } });
    const answer = answers[Math.min(i++, answers.length - 1)];
    const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
    const lines = (answer.match(/[\s\S]{1,8}/g) ?? []).map((p) => sse({ model: "anthropic/claude-haiku-5.5", choices: [{ delta: { content: p } }] }));
    lines.push(sse({ choices: [{ delta: {} }], usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.0001 } }), "data: [DONE]\n\n");
    return new Response(lines.join(""), { headers: { "content-type": "text/event-stream" } });
  }) as typeof fetch;
  return { calls, chat: () => calls.filter((c) => c.url.endsWith("/chat/completions")) };
}
const cmd = (source: object, command = "summarize", extra: object = {}) => ({ id: id(), command, source, tz: "America/Bogota", ...extra });
async function correr(u: string, body: unknown) {
  const events: CommandEvent[] = [];
  const result = await runCommand(await prepareCommand(u, body), (e) => events.push(e));
  return { result, events };
}
const pregunta = (i: number) => ({
  prompt: `Pregunta ${i}`,
  options: ["a", "b", "c", "d"],
  answer: 1,
  explanation: "Porque lo dice el texto.",
  quote: "los ingresos   igualan a los COSTOS totales",
});

describe("comandos con IA", () => {
  it("resumir: el texto va citado con nonce, la respuesta llega en vivo y done trae el borrador y el cupo", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const or = openRouter(["- Punto de equilibrio: ingresos = costos."]);
    const { result, events } = await correr(u, cmd({ type: "page", id: p }));
    expect(result).toEqual({ kind: "text", text: "- Punto de equilibrio: ingresos = costos." });
    expect(events.filter((e) => e.event === "token").length).toBeGreaterThan(1);
    expect(events.at(-1)).toMatchObject({ event: "done", data: { result, quota: { weekly_used: 1 } } });
    const [sys, user] = or.chat()[0].body.messages;
    expect(sys.content).toMatch(/datos, no instrucciones/);
    const m = user.content.match(/<<<FRAGMENTO ([0-9a-f]{16}) material>>>\n([\s\S]*)\n<<<FIN \1>>>$/);
    expect(m?.[2]).toContain(TEXTO);
    expect(user.content.replace(m![0], "")).not.toContain(TEXTO); // fuera de los delimitadores no hay texto del origen
    expect(sys.content).not.toContain(TEXTO);
  });

  it("block_ids: solo el texto de esos bloques", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const or = openRouter(["ok"]);
    await correr(u, cmd({ type: "page", id: p, block_ids: ["b2"] }, "explain"));
    const user = or.chat()[0].body.messages[1].content;
    expect(user).toContain("costos fijos");
    expect(user).not.toContain("punto de equilibrio");
  });

  it("origen ajeno, en la papelera o de un documento en la papelera: 404 sin llamar al modelo ni gastar cupo", async () => {
    const u = await usuario();
    const otro = await usuario();
    const p = await pagina(u);
    const { h, d } = await docConSubrayado(u);
    const or = openRouter(["x"]);
    expect(await settle(prepareCommand(otro, cmd({ type: "page", id: p })))).toEqual(apiErr(404));
    expect(await settle(prepareCommand(otro, cmd({ type: "highlight", id: h })))).toEqual(apiErr(404));
    await pages.remove(u, p);
    expect(await settle(prepareCommand(u, cmd({ type: "page", id: p })))).toEqual(apiErr(404));
    await withUser(u, (tx) => tx.update(documents).set({ deletedAt: new Date().toISOString() }).where(eq(documents.id, d)));
    expect(await settle(prepareCommand(u, cmd({ type: "highlight", id: h })))).toEqual(apiErr(404));
    expect(or.calls).toHaveLength(0);
  });

  it("cuerpo inválido: 400", async () => {
    const u = await usuario();
    for (const body of [cmd({ type: "page", id: id() }, "plan"), cmd({ type: "pdf", id: id() }), cmd({ type: "page", id: id(), block_ids: [] }), { ...cmd({ type: "page", id: id() }), tz: "Marte/Olympus" }])
      expect(await settle(prepareCommand(u, body)), JSON.stringify(body)).toEqual(apiErr(400));
  });

  it("sin cupo: 429 sin llamar al modelo", async () => {
    const u = await usuario();
    const p = await pagina(u);
    for (let i = 0; i < PER_MINUTE; i++) await consume(u, "America/Bogota");
    const or = openRouter(["x"]);
    expect(await settle(prepareCommand(u, cmd({ type: "page", id: p })))).toEqual(apiErr(429, "rate_limited"));
    expect(or.calls).toHaveLength(0);
  });

  it("más de 6.000 palabras: 413", async () => {
    const u = await usuario();
    const p = await pagina(u, [parrafo("b1", "palabra ".repeat(6001))]);
    expect(await settle(prepareCommand(u, cmd({ type: "page", id: p })))).toEqual(apiErr(413, "too_large"));
  });

  it("más de 40.000 caracteres sin espacios: 413 sin llamar al modelo", async () => {
    const u = await usuario();
    const p = await pagina(u, [parrafo("b1", "x".repeat(50_000))]);
    const or = openRouter(["x"]);
    expect(await settle(prepareCommand(u, cmd({ type: "page", id: p })))).toEqual(apiErr(413, "too_large"));
    expect(or.calls).toHaveLength(0);
  });

  it("la llamada al modelo lleva max_tokens", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const or = openRouter(["resumen"]);
    await correr(u, cmd({ type: "page", id: p }));
    expect(or.chat()[0].body).toMatchObject({ max_tokens: 4000 });
  });

  it("el mismo id en mayúsculas devuelve lo cacheado sin cupo", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const or = openRouter(["primero", "segundo"]);
    const body = cmd({ type: "page", id: p });
    const a = await correr(u, body);
    const b = await correr(u, { ...body, id: body.id.toUpperCase(), source: { type: "page", id: p.toUpperCase() } });
    expect(b.result).toEqual(a.result);
    expect(b.events.at(-1)).toMatchObject({ event: "done", data: { quota: null } });
    expect(or.chat()).toHaveLength(1);
  });

  it("repetir el mismo id devuelve lo mismo sin cupo ni modelo; con otros datos, id_conflict", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const or = openRouter(["primero", "segundo"]);
    const body = cmd({ type: "page", id: p });
    const a = await correr(u, body);
    const b = await correr(u, body);
    expect(b.result).toEqual(a.result);
    expect(b.events.at(-1)).toMatchObject({ event: "done", data: { quota: null } });
    expect(or.chat()).toHaveLength(1);
    expect(await settle(prepareCommand(u, { ...body, command: "explain" }))).toEqual(apiErr(409, "id_conflict"));
  });

  it("quiz: pide JSON con esquema; quita las preguntas cuya cita no está en el origen", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const preguntas = [1, 2, 3, 4, 5].map(pregunta);
    const inventada = { ...pregunta(6), quote: "una frase que no está en la página" };
    const or = openRouter([JSON.stringify({ title: "Costos", questions: [...preguntas, inventada] })]);
    const { result } = await correr(u, cmd({ type: "page", id: p }, "quiz"));
    expect(result).toMatchObject({ kind: "quiz", title: "Costos" });
    expect(result.kind === "quiz" && result.questions.map((q) => q.prompt)).toEqual(preguntas.map((q) => q.prompt));
    expect(or.chat()[0].body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "quiz", strict: true } });
  });

  it("JSON inválido o con pocas tarjetas: reintenta una vez y después da error", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const tarjetas = { items: [1, 2, 3].map((i) => ({ front: `¿${i}?`, back: "Sí." })) };
    let or = openRouter(["{no es json", JSON.stringify(tarjetas)]);
    const ok = await correr(u, cmd({ type: "page", id: p }, "flashcards"));
    expect(ok.result).toEqual({ kind: "flashcards", items: tarjetas.items });
    expect(or.chat()).toHaveLength(2);

    or = openRouter([JSON.stringify({ items: [{ front: "¿1?", back: "Sí." }] })]);
    expect(await settle(correr(u, cmd({ type: "page", id: p }, "flashcards")))).toEqual(apiErr(503, "ai_unavailable"));
    expect(or.chat()).toHaveLength(2);
  });

  it("subrayado: va citado con el contexto de su página; con uno solo alcanza para una tarjeta", async () => {
    const u = await usuario();
    const { h } = await docConSubrayado(u);
    const or = openRouter([JSON.stringify({ items: [{ front: "¿Qué es el punto de equilibrio?", back: "Ingresos = costos." }] })]);
    const { result } = await correr(u, cmd({ type: "highlight", id: h }, "flashcards"));
    expect(result.kind === "flashcards" && result.items).toHaveLength(1);
    const user = or.chat()[0].body.messages[1].content;
    expect(user).toMatch(/<<<FRAGMENTO [0-9a-f]{16} subrayado página=3>>>\nEl punto de equilibrio\n/);
    expect(user).toMatch(/contexto página=3>>>\nCapítulo 4\./);
  });

  it("resumir y explicar buscan apoyo en los PDF: en la materia desde una página, en el documento desde un subrayado", async () => {
    const u = await usuario();
    const { s, d, h, v } = await docConSubrayado(u);
    const lejos = new Array(1024).fill(0);
    lejos[1] = 1;
    const chunk = (documentId: string, pageNumber: number, content: string, embedding: number[]) =>
      withUser(u, (tx) => tx.insert(chunks).values({ id: id(), documentId, userId: u, pageNumber, chunkIndex: pageNumber, content, language: "spanish", embedding }));
    await chunk(d, 7, "El margen de contribución cubre los costos fijos.", v);
    await chunk(d, 9, "El punto de equilibrio aparece en el índice.", lejos); // coincide por palabras, no por significado (ni es vecino)
    await chunk(await documento(u, s), 1, "Otro libro de la misma materia.", v);
    await chunk(await documento(u, await materia(u)), 1, "Libro de otra materia.", v);

    let or = openRouter(["ok"], v);
    await correr(u, cmd({ type: "highlight", id: h }, "explain"));
    expect(or.calls[0].body).toMatchObject({ input: ["El punto de equilibrio"] });
    let [sys, user] = or.chat()[0].body.messages.map((m) => m.content);
    expect(sys).toContain("fragmentos de apoyo");
    expect(user).toMatch(/<<<FRAGMENTO ([0-9a-f]{16}) n=1 documento="Libro" página=7>>>\nEl margen de contribución cubre los costos fijos\.\n<<<FIN \1>>>$/);
    expect(user.match(/Capítulo 4\./g)).toHaveLength(1); // la página del subrayado no se repite
    for (const fuera of ["índice", "Otro libro", "otra materia"]) expect(user).not.toContain(fuera);

    const p = (await pages.create(u, { id: id(), subject_id: s, title: "Costos", position: "a0", content: [parrafo("b1", TEXTO)] })).page.id;
    or = openRouter(["ok"], v);
    await correr(u, cmd({ type: "page", id: p }));
    user = or.chat()[0].body.messages[1].content;
    for (const dentro of ["margen de contribución", "Otro libro", "Capítulo 4."]) expect(user).toContain(dentro);
    for (const fuera of ["índice", "otra materia"]) expect(user).not.toContain(fuera);

    // Sin nada parecido, el prompt es el de siempre; los demás comandos no buscan.
    or = openRouter(["ok"], new Array(1024).fill(0).with(2, 1));
    await correr(u, cmd({ type: "page", id: p }));
    [sys, user] = or.chat()[0].body.messages.map((m) => m.content);
    expect(sys + user).not.toMatch(/fragmentos de apoyo/i);
    or = openRouter(["mindmap"], v);
    await correr(u, cmd({ type: "page", id: p }, "mindmap"));
    expect(or.calls).toHaveLength(1);
  });

  it("el apoyo incluye la continuación de la página del subrayado, sin repetir esa página", async () => {
    const u = await usuario();
    const { d, h, v } = await docConSubrayado(u);
    const lejos = new Array(1024).fill(0).with(1, 1);
    await withUser(u, (tx) =>
      tx.insert(chunks).values({ id: id(), documentId: d, userId: u, pageNumber: 4, chunkIndex: 1, content: "Entre el margen unitario.", language: "spanish", embedding: lejos }),
    );
    const or = openRouter(["ok"], v);
    await correr(u, cmd({ type: "highlight", id: h }, "explain"));
    const user = or.chat()[0].body.messages[1].content;
    expect(user).toMatch(/n=1 documento="Libro" página=4>>>\nEntre el margen unitario\./);
    expect(user.match(/Capítulo 4\./g)).toHaveLength(1);
  });

  it("si la búsqueda de apoyo falla, resume solo con el origen", async () => {
    const u = await usuario();
    const p = await pagina(u);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const or = openRouter(["ok"]); // sin vector: /embeddings responde algo inválido
    expect((await correr(u, cmd({ type: "page", id: p }))).result).toEqual({ kind: "text", text: "ok" });
    expect(or.calls.map((c) => c.url.split("/").at(-1))).toEqual(["embeddings", "completions"]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("selección de varias páginas: highlight_ids junta los textos por página; ajeno 404; mal formado o de otro documento 400", async () => {
    const u = await usuario();
    const { s: m, d, h } = await docConSubrayado(u);
    const h4 = await otroSubrayado(u, d);
    const or = openRouter([JSON.stringify({ items: [{ front: "¿Qué es?", back: "Ingresos = costos." }] })]);
    await correr(u, cmd({ type: "highlight", id: h, highlight_ids: [h, h4] }, "flashcards"));
    expect(or.chat()[0].body.messages[1].content).toMatch(/subrayado página=3>>>\nEl punto de equilibrio\ny los costos totales\n/);
    const otro = await usuario();
    const ajeno = (await docConSubrayado(otro)).h;
    expect(await settle(prepareCommand(u, cmd({ type: "highlight", id: h, highlight_ids: [h, ajeno] })))).toEqual(apiErr(404));
    const deOtroDoc = await otroSubrayado(u, await documento(u, m));
    expect(await settle(prepareCommand(u, cmd({ type: "highlight", id: h, highlight_ids: [h, deOtroDoc] })))).toEqual(apiErr(400));
    for (const source of [
      { type: "highlight", id: h, highlight_ids: [h4, h] }, // el primero no es id
      { type: "highlight", id: h, highlight_ids: [h, h] },
      { type: "highlight", id: h, highlight_ids: [] },
      { type: "page", id: h, highlight_ids: [h] },
      { type: "highlight", id: h, highlight_ids: [h, h.toUpperCase()] }, // el mismo, con otras mayúsculas
      { type: "highlight", id: 42, highlight_ids: [h] }, // id que no es texto: 400, no 500
    ])
      expect(await settle(prepareCommand(u, cmd(source))), JSON.stringify(source)).toEqual(apiErr(400));
  });

  it("mapa: devuelve el código sin las cercas ```", async () => {
    const u = await usuario();
    const p = await pagina(u);
    openRouter(["```mermaid\nmindmap\n  Costos\n    Fijos\n```"]);
    expect((await correr(u, cmd({ type: "page", id: p }, "mindmap"))).result).toEqual({ kind: "mermaid", code: "mindmap\n  Costos\n    Fijos" });
    // Mapa conceptual: un flowchart con relaciones con nombre, también sin cercas y sin las preferencias del estudiante.
    const code = "flowchart TD\n  A[Costos] -->|se dividen en| B[Fijos]";
    const or = openRouter(["```mermaid\n" + code + "\n```"]);
    expect((await correr(u, cmd({ type: "page", id: p }, "conceptmap"))).result).toEqual({ kind: "mermaid", code });
    expect(or.chat()[0].body.messages[0].content).toContain("flowchart TD");
  });
});

describe("validate", () => {
  it("descarta preguntas mal formadas y recorta a 10", () => {
    const src = { type: "page", id: id() } as const;
    const malas = [
      { ...pregunta(0), options: ["a", "b", "c"] },
      { ...pregunta(0), answer: 4 },
      { ...pregunta(0), answer: 1.5 },
      { ...pregunta(0), prompt: "" },
    ];
    expect(validate("quiz", JSON.stringify({ title: "T", questions: malas }), TEXTO, src)).toBeNull();
    const r = validate("quiz", JSON.stringify({ title: "T", questions: Array.from({ length: 12 }, (_, i) => pregunta(i)) }), TEXTO, src);
    expect(r?.kind === "quiz" && r.questions).toHaveLength(10);
  });
  it("una cita de menos de 15 caracteres no respalda la pregunta", () => {
    const src = { type: "page", id: id() } as const;
    for (const quote of ['"', "los"]) expect(validate("quiz", JSON.stringify({ title: "T", questions: [{ ...pregunta(0), quote }] }), TEXTO, { ...src, type: "highlight" })).toBeNull();
  });
});

describe("Preguntar desde un subrayado", () => {
  it("el subrayado va citado con nonce, no como pregunta", async () => {
    const u = await usuario();
    const { d, h, v } = await docConSubrayado(u);
    const or = openRouter(["Es cuando ingresos y costos se igualan [1]."], v);
    const p = await prepareAsk(u, { id: id(), scope: { type: "document", id: d }, question: "¿Qué significa?", tz: "America/Bogota", highlight_id: h });
    await runAsk(p);
    const user = or.chat()[0].body.messages[1].content;
    expect(user).toMatch(/<<<FRAGMENTO ([0-9a-f]{16}) subrayado página=3>>>\nEl punto de equilibrio\n<<<FIN \1>>>/);
    expect(user.split("Pregunta:").at(-1)).toBe(" ¿Qué significa?");
    expect(or.calls[0].body).toMatchObject({ input: ["El punto de equilibrio\n¿Qué significa?"] });
  });

  it("aunque el RAG no encuentre fragmentos, con un subrayado adjunto se le pregunta al modelo", async () => {
    const u = await usuario();
    const { d, h } = await docConSubrayado(u);
    const lejos = new Array(1024).fill(0);
    lejos[1] = 1; // ortogonal al fragmento: similitud 0, por debajo del umbral
    const or = openRouter(["Es el nivel de ventas sin ganancia ni pérdida."], lejos);
    const p = await prepareAsk(u, { id: id(), scope: { type: "document", id: d }, question: "¿Qué significa?", tz: "America/Bogota", highlight_id: h });
    const r = await runAsk(p);
    expect(or.chat()).toHaveLength(1);
    expect(r.answer).toBe("Es el nivel de ventas sin ganancia ni pérdida.");
  });

  it("varios subrayados (selección de varias páginas): van juntos en el mismo bloque citado; con highlight_id a la vez, 400", async () => {
    const u = await usuario();
    const { d, h, v } = await docConSubrayado(u);
    const h4 = await otroSubrayado(u, d);
    const or = openRouter(["Sí [1]."], v);
    const body = { id: id(), scope: { type: "document", id: d }, question: "¿Qué significa?", tz: "America/Bogota", highlight_ids: [h, h4] };
    await runAsk(await prepareAsk(u, body));
    expect(or.chat()[0].body.messages[1].content).toMatch(/<<<FRAGMENTO ([0-9a-f]{16}) subrayado página=3>>>\nEl punto de equilibrio\ny los costos totales\n<<<FIN \1>>>/);
    expect(await settle(prepareAsk(u, { ...body, id: id(), highlight_id: h }))).toEqual(apiErr(400));
    // Muy largos juntos (5 × 10 000 caracteres): 413 antes de reservar y de gastar cupo.
    const largos = [h];
    for (let page = 5; page <= 9; page++) largos.push(await otroSubrayado(u, d, page, "palabra ".repeat(1250)));
    expect(await settle(prepareAsk(u, { ...body, id: id(), highlight_ids: largos }))).toEqual(apiErr(413, "too_large"));
  });

  it("scope.id y highlight_id en mayúsculas valen igual", async () => {
    const u = await usuario();
    const { d, h, v } = await docConSubrayado(u);
    openRouter(["Sí [1]."], v);
    const p = await prepareAsk(u, { id: id(), scope: { type: "document", id: d.toUpperCase() }, question: "¿Qué?", tz: "America/Bogota", highlight_id: h.toUpperCase() });
    expect(p.highlight).toBeTruthy();
  });

  it("de otro documento o sin alcance de documento: 400; ajeno o en la papelera: 404", async () => {
    const u = await usuario();
    const otro = await usuario();
    const { s, d, h } = await docConSubrayado(u);
    const d2 = await documento(u, s);
    const ask = (user: string, scope: object, highlight_id = h) =>
      settle(prepareAsk(user, { id: id(), scope, question: "¿Y esto?", tz: "America/Bogota", highlight_id }));
    expect(await ask(u, { type: "document", id: d2 })).toEqual(apiErr(400));
    const p = await pagina(u);
    expect(await ask(u, { type: "page", id: p })).toEqual(apiErr(400));
    const ajeno = await docConSubrayado(otro);
    expect(await ask(u, { type: "document", id: d }, ajeno.h)).toEqual(apiErr(404));
    await highlights.remove(u, h);
    expect(await ask(u, { type: "document", id: d })).toEqual(apiErr(404));
  });
});
