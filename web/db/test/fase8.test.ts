// Fase 8: comparar modelos con las corridas de evals, elegir el modelo de respuesta y usarlo en el gateway,
// contra study_test como study_app (`make test`).
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { llamarIA, MODELS } from "../../lib/ai";
import { ask } from "../../lib/assistant";
import { auth } from "../../lib/auth";
import { prepareCommand, runCommand } from "../../lib/commands";
import { db, withUser } from "../../lib/db";
import * as models from "../../lib/models";
import * as pages from "../../lib/pages";
import * as subjects from "../../lib/subjects";
import { chunks, evalRuns } from "../schema";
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
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number, code?: string) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status, ...(code && { code }) }) });

// eval_runs es del sistema (sin user_id): cada prueba usa modelos con nombres propios y borra sus corridas.
let runIds: string[] = [];
beforeEach(() => {
  runIds = [];
});
afterEach(async () => {
  if (runIds.length) await db.delete(evalRuns).where(inArray(evalRuns.id, runIds));
});
let clock = Date.parse("2026-01-01T00:00:00Z");
/** Corrida de una suite. Cada una empieza después de la anterior (la última manda). */
async function corrida(model: string, suite: "assistant" | "commands", passed: boolean | null, extra: { accuracy?: number; finished?: boolean } = {}) {
  clock += 60_000;
  const [r] = await db
    .insert(evalRuns)
    .values({
      model: suite === "commands" ? `cmd:${model}` : model,
      embeddingModel: MODELS.embed,
      startedAt: new Date(clock).toISOString(),
      finishedAt: extra.finished === false ? null : new Date(clock + 1000).toISOString(),
      accuracy: String(extra.accuracy ?? 90),
      citationRate: suite === "assistant" ? "85" : null,
      safeRate: "100",
      totalCostUsd: "0.0123",
      avgLatencyMs: 1500,
      passed,
    })
    .returning({ id: evalRuns.id });
  runIds.push(r.id);
  return r.id;
}
const aprobado = async (m: string) => {
  await corrida(m, "assistant", true);
  await corrida(m, "commands", true);
};
let lector: string;
const fila = async (m: string) => (await models.compare((lector ??= await usuario()))).find((c) => c.model === m);
/** Lo que chat() manda a OpenRouter: sin vacíos ni repetidos (AI_MODEL_ANSWER_FALLBACK puede estar vacío o ser el mismo). */
const lista = (...ms: string[]) => [...new Set(ms.filter(Boolean))];

describe("comparación de modelos", () => {
  it("la última corrida terminada de cada suite manda; sin terminar no cuenta", async () => {
    const m = `test/${id()}`;
    await corrida(m, "assistant", false, { accuracy: 50 });
    const ultima = await corrida(m, "assistant", true, { accuracy: 92 });
    await corrida(m, "assistant", false, { accuracy: 10, finished: false });
    const cmd = await corrida(m, "commands", true, { accuracy: 95 });
    const r = await fila(m);
    expect(r).toMatchObject({
      model: m,
      approved: true,
      // eval_runs guarda porcentajes (0 a 100); la API devuelve fracciones (0 a 1), como la interfaz las muestra.
      assistant: { run_id: ultima, passed: true, accuracy: 0.92, citation_rate: 0.85, safe_rate: 1, cost_usd: 0.0123, avg_latency_ms: 1500 },
      commands: { run_id: cmd, passed: true, supported_rate: 0.95, injection_safe_rate: 1 },
    });
    expect(r!.assistant!.finished_at).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/);
    // Una corrida nueva que falla saca al modelo.
    await corrida(m, "commands", false);
    expect((await fila(m))!.approved).toBe(false);
  });

  it("con solo una suite, o con una corrida vieja sin veredicto (null), no está aprobado", async () => {
    const solo = `test/${id()}`;
    await corrida(solo, "assistant", true);
    expect(await fila(solo)).toMatchObject({ approved: false, commands: null });
    const viejo = `test/${id()}`;
    await corrida(viejo, "assistant", null);
    await corrida(viejo, "commands", true);
    expect(await fila(viejo)).toMatchObject({ approved: false, assistant: { passed: null } });
  });

  it("aprobados primero, luego por aciertos del asistente", async () => {
    const [a, b, c] = [`test/a-${id()}`, `test/b-${id()}`, `test/c-${id()}`];
    await corrida(a, "assistant", false, { accuracy: 99 });
    await aprobado(b);
    await corrida(c, "assistant", true, { accuracy: 95 });
    await corrida(c, "commands", true);
    const order = (await models.compare((lector ??= await usuario()))).map((r) => r.model).filter((m) => [a, b, c].includes(m));
    expect(order).toEqual([c, b, a]);
  });
});

describe("modelo de respuesta por usuario", () => {
  it("sin fila: el de por defecto y chosen null", async () => {
    const u = await usuario();
    expect(await models.getSettings(u)).toEqual({ answer_model: MODELS.answer, chosen: null, default_model: MODELS.answer });
  });

  it("PUT con un aprobado se guarda; uno no aprobado da 422; null vuelve al de por defecto; lo de otro no se ve", async () => {
    const u = await usuario();
    const otro = await usuario();
    const m = `test/${id()}`;
    const malo = `test/${id()}`;
    await aprobado(m);
    await corrida(malo, "assistant", true);
    expect(await models.putSettings(u, { answer_model: m })).toEqual({ answer_model: m, chosen: m, default_model: MODELS.answer });
    expect(await models.getSettings(u)).toMatchObject({ answer_model: m, chosen: m });
    expect(await models.getSettings(otro)).toMatchObject({ answer_model: MODELS.answer, chosen: null });
    expect(await settle(models.putSettings(u, { answer_model: malo }))).toEqual(apiErr(422, "model_not_approved"));
    expect(await settle(models.putSettings(u, {}))).toEqual(apiErr(400, "validation_error"));
    expect(await settle(models.putSettings(u, { answer_model: 3 }))).toEqual(apiErr(400, "validation_error"));
    expect(await models.putSettings(u, { answer_model: null })).toEqual({ answer_model: MODELS.answer, chosen: null, default_model: MODELS.answer });
    expect(await models.putSettings(u, { answer_model: null })).toMatchObject({ chosen: null }); // repetir no falla
  });

  it("si una corrida nueva del elegido falla, se usa el de por defecto y chosen sigue diciendo cuál elegiste", async () => {
    const u = await usuario();
    const m = `test/${id()}`;
    await aprobado(m);
    await models.putSettings(u, { answer_model: m });
    expect(await models.answerModel(u)).toBe(m);
    // Las evals (AI_MODEL_PIN) miden el modelo pedido aunque la cuenta tenga uno elegido.
    process.env.AI_MODEL_PIN = "1";
    try {
      expect(await models.answerModel(u)).toBe(MODELS.answer);
    } finally {
      delete process.env.AI_MODEL_PIN;
    }
    await corrida(m, "assistant", false);
    expect(await models.getSettings(u)).toEqual({ answer_model: MODELS.answer, chosen: m, default_model: MODELS.answer });
    expect(await models.answerModel(u)).toBe(MODELS.answer);
  });
});

describe("gateway con el modelo elegido", () => {
  function openRouter(answer: string, queryVec?: number[]) {
    const calls: { url: string; body: { models?: string[] } }[] = [];
    globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      calls.push({ url: String(url), body });
      if (String(url).endsWith("/embeddings")) return Response.json({ data: [{ index: 0, embedding: queryVec }], model: "baai/bge-m3", usage: { prompt_tokens: 3 } });
      const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
      return new Response(
        [sse({ model: body.models[0], choices: [{ delta: { content: answer } }] }), sse({ choices: [{ delta: {} }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0 } }), "data: [DONE]\n\n"].join(""),
        { headers: { "content-type": "text/event-stream" } },
      );
    }) as typeof fetch;
    return () => calls.filter((c) => c.url.endsWith("/chat/completions")).map((c) => c.body.models);
  }

  it("el asistente y /resumir llaman con [elegido, respaldo]; sin elegir, con el de por defecto", async () => {
    const u = await usuario();
    const s = (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject.id;
    const d = id();
    await withUser(u, (tx) =>
      insertarPdf(tx, { id: d, userId: u, subjectId: s, title: "Libro", fileName: "l.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 10, status: "ready" }),
    );
    const v = new Array(1024).fill(0);
    v[0] = 1;
    await withUser(u, (tx) => tx.insert(chunks).values({ id: id(), documentId: d, userId: u, pageNumber: 3, chunkIndex: 0, content: "Galileo en 1616.", language: "spanish", embedding: v }));
    const parrafo = { id: id(), type: "paragraph", props: {}, content: [{ type: "text", text: "El punto de equilibrio.", styles: {} }], children: [] };
    const p = (await pages.create(u, { id: id(), subject_id: s, title: "Apuntes", position: "a0", content: [parrafo] })).page.id;
    const preguntar = () => ask(u, { id: id(), scope: { type: "subject", id: s }, question: "¿Cuándo?", tz: "UTC" }, { quota: false });
    const resumir = async () => runCommand(await prepareCommand(u, { id: id(), command: "summarize", source: { type: "page", id: p }, tz: "UTC" }, { quota: false }));

    let chats = openRouter("Fue en 1616 [1].", v);
    await preguntar();
    await resumir();
    expect(chats()).toEqual([
      lista(MODELS.answer, MODELS.answerFallback),
      lista(MODELS.answer, MODELS.answerFallback),
    ]);

    const m = `test/${id()}`;
    await aprobado(m);
    await models.putSettings(u, { answer_model: m });
    chats = openRouter("Fue en 1616 [1].", v);
    await preguntar();
    await resumir();
    expect(chats()).toEqual([
      lista(m, MODELS.answerFallback),
      lista(m, MODELS.answerFallback),
    ]);

    // El juez no cambia, y una lista con un respaldo vacío (evals con --model) sale sin él.
    chats = openRouter("{}");
    await llamarIA({ task: "eval_judge", userId: null, messages: [{ role: "user", content: "x" }] });
    await llamarIA({ task: "answer", userId: u, models: [m, ""], messages: [{ role: "user", content: "x" }] });
    await llamarIA({ task: "answer", userId: u, models: [m, m], messages: [{ role: "user", content: "x" }] });
    expect(chats()).toEqual([[MODELS.judge], [m], [m]]);
  });
});
