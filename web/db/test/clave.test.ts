// Clave propia de OpenRouter (docs/plan-mejoras-2.md, bloque C): cifrado, API, gateway, cupo y PDF sin vectores.
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DELETE, GET, PUT } from "../../app/api/v1/ai/key/route";
import * as aiKey from "../../lib/ai-key";
import { llamarIA } from "../../lib/ai";
import { prepareAsk, runAsk } from "../../lib/assistant";
import { prepareCommand, runCommand } from "../../lib/commands";
import { db, withUser } from "../../lib/db";
import * as documents from "../../lib/documents";
import * as pages from "../../lib/pages";
import { sqs } from "../../lib/queue";
import { consume, quota, refund } from "../../lib/quota";
import { search } from "../../lib/search";
import * as subjects from "../../lib/subjects";
import { aiCalls, aiKeys, chunks, documents as documentsT } from "../schema";
import { CLAVE_IA, conClave, crearSesion } from "./sesion";
import { insertarPdf } from "./libro";

const id = () => randomUUID();
const TZ = "America/Bogota";
const DEL_ENV = "sk-or-v1-la-del-servidor-no-se-toca";
const realFetch = globalThis.fetch;
const prevKey = process.env.OPENROUTER_API_KEY;
beforeEach(() => void (process.env.OPENROUTER_API_KEY = DEL_ENV)); // la trampa: si algo la usara, se vería
afterEach(() => {
  globalThis.fetch = realFetch;
  vi.restoreAllMocks();
  process.env.OPENROUTER_API_KEY = prevKey;
});
afterAll(() => db.$client.end());

/** OpenRouter de mentira: anota con qué clave se llamó. */
function openRouter(responder: (url: string) => Response) {
  const calls: { url: string; auth: string }[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), auth: String((init?.headers as Record<string, string>)?.Authorization) });
    return responder(String(url));
  }) as typeof fetch;
  return calls;
}
const VEC = [1, ...new Array(1023).fill(0)];
const vector = () => Response.json({ data: [{ index: 0, embedding: VEC }], usage: { prompt_tokens: 1, cost: 1e-7 } });
const error = (status: number, message: string) => Response.json({ error: { message, code: status } }, { status });

const http = (cookie: string, method: string, body?: unknown) =>
  ({ GET, PUT, DELETE })[method as "GET"](
    new Request("http://localhost:3000/api/v1/ai/key", { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }),
  );
const settle = (p: Promise<unknown>) => p.then(() => null, (e: { status: number; code: string; message: string }) => e);

async function preparar(u: string) {
  const s = (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject.id;
  const parrafo = { id: "b1", type: "paragraph", props: {}, content: [{ type: "text", text: "El punto de equilibrio es un nivel de ventas.", styles: {} }], children: [] };
  const p = (await pages.create(u, { id: id(), subject_id: s, title: "Apuntes", position: "a0", content: [parrafo] })).page.id;
  return { s, p };
}
async function pdf(u: string, s: string, extra: Partial<typeof documentsT.$inferInsert> = {}) {
  const d = id();
  await withUser(u, async (tx) => {
    await insertarPdf(tx, { id: d, userId: u, subjectId: s, title: "Libro", fileName: "l.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, pageCount: 1, status: "ready", vectors: "no_key", ...extra });
    await tx.insert(chunks).values({ documentId: d, userId: u, pageNumber: 1, chunkIndex: 0, content: "La zanahoria es una hortaliza.", language: "spanish" });
  });
  return d;
}
const ask = async (u: string, s: string) => runAsk(await prepareAsk(u, { id: id(), scope: { type: "subject", id: s }, question: "¿Qué es la zanahoria?", tz: TZ }));
const comando = async (u: string, p: string) => runCommand(await prepareCommand(u, { id: id(), command: "summarize", source: { type: "page", id: p }, tz: TZ }));

describe("cifrado", () => {
  it("cada vez sale distinto, se recupera con su usuario y con otro usuario o secreto no", () => {
    const a = aiKey.cifrar("u1", CLAVE_IA);
    expect(a.equals(aiKey.cifrar("u1", CLAVE_IA))).toBe(false);
    expect(a.toString("latin1")).not.toContain("sk-or");
    expect(aiKey.descifrar("u1", a)).toBe(CLAVE_IA);
    expect(() => aiKey.descifrar("u2", a)).toThrow();
    vi.stubEnv("AI_KEYS_SECRET", "f".repeat(64));
    expect(() => aiKey.descifrar("u1", a)).toThrow();
    vi.unstubAllEnvs();
  });

  it("RLS: nadie lee ni escribe la clave de otro", async () => {
    const a = await conClave((await crearSesion()).user.id);
    const b = (await crearSesion()).user.id;
    expect(await withUser(b, (tx) => tx.select().from(aiKeys))).toEqual([]);
    await expect(withUser(b, (tx) => tx.insert(aiKeys).values({ userId: a, encrypted: aiKey.cifrar(a, CLAVE_IA), last4: "xxxx" }))).rejects.toThrow();
  });
});

describe("/api/v1/ai/key", () => {
  it("guarda cifrada una clave que OpenRouter acepta; ninguna respuesta la trae; DELETE la borra", async () => {
    const { user, cookie } = await crearSesion();
    const calls = openRouter(() => Response.json({ data: { label: "x" } }));
    const cuerpos = [await http(cookie, "GET"), await http(cookie, "PUT", { key: CLAVE_IA }), await http(cookie, "GET")];
    expect(cuerpos.map((r) => r.status)).toEqual([200, 200, 200]);
    const textos = await Promise.all(cuerpos.map((r) => r.text()));
    expect(textos.map((t) => JSON.parse(t))).toEqual([{ configured: false, last4: null }, { configured: true, last4: "abcd" }, { configured: true, last4: "abcd" }]);
    expect(textos.join()).not.toContain("clave-de-prueba");
    expect(calls).toEqual([{ url: "https://openrouter.ai/api/v1/key", auth: `Bearer ${CLAVE_IA}` }]);
    expect(await aiKey.claveDe(user.id)).toBe(CLAVE_IA);
    expect(await (await http(cookie, "DELETE")).json()).toEqual({ configured: false, last4: null });
    expect(await settle(aiKey.claveDe(user.id))).toMatchObject({ status: 409, code: "ai_key_missing" });
  });

  it("no guarda una con otro formato (400), rechazada (409) ni sin comprobar (503), y conserva la anterior; al 11.º intento, 429", async () => {
    const { user, cookie } = await crearSesion();
    await conClave(user.id);
    const calls = openRouter(() => error(401, "User not found."));
    expect((await http(cookie, "PUT", { key: "sk-ant-otra-cosa-cualquiera" })).status).toBe(400);
    expect((await http(cookie, "PUT", { key: `${CLAVE_IA}\r\nX: 1` })).status).toBe(400);
    expect(calls).toEqual([]);
    const otra = { key: "sk-or-v1-inventada-1234567890" };
    const r = await http(cookie, "PUT", otra);
    expect([r.status, (await r.json()).error.code]).toEqual([409, "ai_key_rejected"]);
    openRouter(() => new Response("caído", { status: 500 }));
    expect((await http(cookie, "PUT", otra)).status).toBe(503);
    for (let i = 0; i < 8; i++) await http(cookie, "PUT", otra);
    expect((await http(cookie, "PUT", otra)).status).toBe(429);
    expect(await aiKey.claveDe(user.id)).toBe(CLAVE_IA);
  });

  it("sin AI_KEYS_SECRET no guarda (503)", async () => {
    const { cookie } = await crearSesion();
    vi.stubEnv("AI_KEYS_SECRET", "");
    const calls = openRouter(() => Response.json({}));
    expect((await http(cookie, "PUT", { key: CLAVE_IA })).status).toBe(503);
    expect(calls).toEqual([]);
    vi.unstubAllEnvs();
  });
});

describe("gateway", () => {
  it("sin clave propia no sale ninguna llamada, aunque haya una en el .env, y no se gasta cupo", async () => {
    const u = (await crearSesion()).user.id;
    const { s, p } = await preparar(u);
    const calls = openRouter(vector);
    for (const f of [() => ask(u, s), () => comando(u, p), () => llamarIA({ task: "embed_query", userId: u, input: ["x"] })])
      expect(await settle(f())).toMatchObject({ status: 409, code: "ai_key_missing" });
    expect(calls).toEqual([]);
    expect((await quota(u, TZ)).weekly_used).toBe(0);
  });

  it("con clave propia, todas las llamadas van con ella; sin usuario (juez de las evals), con la del .env", async () => {
    const u = await conClave((await crearSesion()).user.id);
    const calls = openRouter(vector);
    await llamarIA({ task: "embed_query", userId: u, input: ["x"] });
    await llamarIA({ task: "embed_query", userId: null, input: ["x"] });
    expect(calls.map((c) => c.auth)).toEqual([`Bearer ${CLAVE_IA}`, `Bearer ${DEL_ENV}`]);
  });

  it.each([
    [401, "No auth credentials found", /no acepta tu clave/],
    [402, "Insufficient credits", /no tiene saldo/],
    [403, "Key limit exceeded (total limit)", /límite de gasto/],
  ])("%i de OpenRouter: aviso de la clave, cupo devuelto y ai_calls sin la clave", async (status, detalle, aviso) => {
    const u = await conClave((await crearSesion()).user.id);
    const { s, p } = await preparar(u);
    openRouter(() => error(status, detalle));
    for (const f of [() => ask(u, s), () => comando(u, p)]) {
      const e = await settle(f());
      expect(e).toMatchObject({ status: 409, code: "ai_key_rejected" });
      expect(e!.message).toMatch(aviso);
    }
    expect((await quota(u, TZ)).weekly_used).toBe(0);
    const filas = await withUser(u, (tx) => tx.select().from(aiCalls));
    expect(filas).toHaveLength(2);
    expect(JSON.stringify(filas)).not.toContain(CLAVE_IA);
  });

  it("un 403 de moderación o un 500 no son culpa de la clave: ai_unavailable", async () => {
    const u = await conClave((await crearSesion()).user.id);
    for (const r of [() => error(403, "Your input was flagged"), () => error(500, "boom")]) {
      openRouter(r);
      expect(await settle(llamarIA({ task: "embed_query", userId: u, input: ["x"] }))).toMatchObject({ status: 503, code: "ai_unavailable" });
    }
  });

  it("si cambia el secreto del servidor, pide volver a poner la clave", async () => {
    const u = await conClave((await crearSesion()).user.id);
    vi.stubEnv("AI_KEYS_SECRET", "f".repeat(64));
    expect(await settle(aiKey.claveDe(u))).toMatchObject({ status: 409, code: "ai_key_rejected" });
    vi.unstubAllEnvs();
  });
});

describe("PDF sin vectores", () => {
  const cola = () => vi.spyOn(sqs, "send").mockImplementation((async () => ({ QueueUrl: "https://cola" })) as never);
  const enviados = (c: ReturnType<typeof cola>) =>
    c.mock.calls.map(([x]) => (x as { input: { MessageBody?: string; DelaySeconds?: number } }).input).filter((i) => i.MessageBody);

  it("sale en Buscar y el asistente lo encuentra por palabras", async () => {
    const u = await conClave((await crearSesion()).user.id);
    const { s } = await preparar(u);
    const d = await pdf(u, s);
    expect((await search(u, { q: "zanahoria" })).items.map((r) => r.document_id)).toEqual([d]);
    openRouter((url) =>
      url.endsWith("/embeddings") ? vector() : new Response('data: {"choices":[{"delta":{"content":"Una hortaliza [1]."}}]}\n\ndata: [DONE]\n\n'),
    );
    expect(await ask(u, s)).toMatchObject({ found: true, citations: [{ document_id: d, page_number: 1 }] });
  });

  it("al guardar la clave, los que están sin vectores vuelven a la cola sin dejar de estar listos; los demás no", async () => {
    const { user, cookie } = await crearSesion();
    const { s } = await preparar(user.id);
    const sin = await pdf(user.id, s);
    const fallo = await pdf(user.id, s, { vectors: "error", errorMessage: "sin saldo", attempts: 5 });
    const listo = await pdf(user.id, s, { vectors: "ready" });
    const borrado = await pdf(user.id, s, { deletedAt: new Date().toISOString() });
    const c = cola();
    openRouter(() => Response.json({}));
    expect((await http(cookie, "PUT", { key: CLAVE_IA })).status).toBe(200);
    expect(enviados(c).map((i) => JSON.parse(i.MessageBody!).document_id).sort()).toEqual([sin, fallo].sort());
    const docs = new Map((await documents.list(user.id, s)).map((d) => [d.id, d]));
    expect(docs.get(sin)).toMatchObject({ status: "ready", vectors: "pending" });
    expect(docs.get(fallo)).toMatchObject({ status: "ready", vectors: "pending", error_message: null });
    expect(docs.get(listo)).toMatchObject({ vectors: "ready" });
    expect(docs.has(borrado)).toBe(false);
  });

  it("si la cola falla, la clave queda guardada y el PDF en error; «Reintentar» lo manda después", async () => {
    const { user, cookie } = await crearSesion();
    const { s } = await preparar(user.id);
    const d = await pdf(user.id, s);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const c = cola().mockRejectedValue(new Error("cola caída") as never);
    openRouter(() => Response.json({}));
    expect((await http(cookie, "PUT", { key: CLAVE_IA })).status).toBe(200);
    expect(await documents.get(user.id, d)).toMatchObject({ status: "ready", vectors: "error", error_message: expect.stringContaining("Inténtalo otra vez") });
    c.mockRestore();
    cola();
    expect(await documents.retry(user.id, d)).toEqual({ status: "ready" });
    expect(await documents.get(user.id, d)).toMatchObject({ status: "ready", vectors: "pending" });
    expect(await settle(documents.retry(user.id, d))).toMatchObject({ status: 409 }); // ya está en la cola
    await withUser(user.id, (tx) => tx.update(documentsT).set({ vectors: "ready" }).where(eq(documentsT.id, d)));
    expect(await settle(documents.retry(user.id, d))).toMatchObject({ status: 409 });
  });

  it("se envía después de confirmar: al llegar el mensaje, otra conexión ya ve «pending»", async () => {
    const { user, cookie } = await crearSesion();
    const { s } = await preparar(user.id);
    const d = await pdf(user.id, s);
    const vistos: string[] = [];
    vi.spyOn(sqs, "send").mockImplementation((async (x: { input: { MessageBody?: string } }) => {
      if (x.input.MessageBody) vistos.push((await documents.get(user.id, d)).vectors);
      return { QueueUrl: "https://cola" };
    }) as never);
    openRouter(() => Response.json({}));
    await http(cookie, "PUT", { key: CLAVE_IA });
    await withUser(user.id, (tx) => tx.update(documentsT).set({ vectors: "error" }).where(eq(documentsT.id, d)));
    await documents.retry(user.id, d);
    expect(vistos).toEqual(["pending", "pending"]);
  });

  it("si falla el envío pero un worker ya lo tomó por un mensaje anterior, no se le corta", async () => {
    const u = (await crearSesion()).user.id;
    const { s } = await preparar(u);
    const d = await pdf(u, s, { vectors: "error" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(sqs, "send").mockImplementation((async () => {
      await withUser(u, (tx) => tx.update(documentsT).set({ attempts: 1 }).where(eq(documentsT.id, d)));
      throw new Error("cola caída");
    }) as never);
    await documents.retry(u, d);
    expect((await documents.get(u, d)).vectors).toBe("pending");
  });

  it("uno pendiente sin avances en 30 min perdió su mensaje: sale en error y se puede reintentar", async () => {
    const u = (await crearSesion()).user.id;
    const { s } = await preparar(u);
    const hace = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
    const parado = await pdf(u, s, { vectors: "pending", updatedAt: hace(31) });
    const enCurso = await pdf(u, s, { vectors: "pending", updatedAt: hace(20) });
    const c = cola();
    const docs = new Map((await documents.list(u, s)).map((d) => [d.id, d.vectors]));
    expect([docs.get(parado), docs.get(enCurso)]).toEqual(["error", "pending"]);
    expect(await settle(documents.retry(u, enCurso))).toMatchObject({ status: 409 });
    expect(await documents.retry(u, parado)).toEqual({ status: "ready" });
    expect(enviados(c)).toHaveLength(1);
    expect((await documents.get(u, parado)).vectors).toBe("pending");
  });
});

describe("devolver el cupo", () => {
  const antes = Date.parse("2026-12-07T04:59:00Z"); // domingo 23:59 en Bogotá
  const despues = Date.parse("2026-12-07T05:01:00Z"); // ya es lunes

  it("descuenta de la semana en que se gastó, no de la siguiente", async () => {
    const u = id();
    const gasto = await consume(u, TZ, antes);
    await consume(u, TZ, despues);
    await refund(gasto);
    expect((await quota(u, TZ, antes)).weekly_used).toBe(0);
    expect((await quota(u, TZ, despues)).weekly_used).toBe(1);
  });

  it("descuenta del contador donde se gastó, aunque Redis haya vuelto o se haya ido", async () => {
    const u = id();
    const redisUrl = process.env.REDIS_URL;
    const caido = () => void (process.env.REDIS_URL = "redis://127.0.0.1:6391"); // nadie escucha ahí
    const arriba = () => (redisUrl === undefined ? delete process.env.REDIS_URL : void (process.env.REDIS_URL = redisUrl));
    try {
      const enRedis = await consume(u, TZ, despues);
      caido();
      const enMemoria = await consume(u, TZ, despues);
      vi.spyOn(console, "error").mockImplementation(() => {});
      await refund(enRedis); // Redis no está: no toca la memoria
      expect((await quota(u, TZ, despues)).weekly_used).toBe(1);
      arriba();
      await refund(enMemoria); // Redis volvió: no toca Redis
      expect((await quota(u, TZ, despues)).weekly_used).toBe(1);
      caido();
      expect((await quota(u, TZ, despues)).weekly_used).toBe(0);
    } finally {
      arriba();
    }
  });
});
