// Fallos aceptados de la revisión adversarial de las fases 3 y 4 (R7 y R8) en el asistente y el límite de uso.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle. OpenRouter va simulado (fetch).
import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { ask, citedNumbers, prepareAsk, runAsk } from "../../lib/assistant";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import { consume, quota, WEEKLY_LIMIT } from "../../lib/quota";
import * as subjects from "../../lib/subjects";
import { aiCalls, assistantMessages, chunks } from "../schema";
import { conClave } from "./sesion";
import { insertarPdf } from "./libro";

process.env.REDIS_URL = "redis://127.0.0.1:6379/14"; // la de pruebas (ver assistant.test.ts)
process.env.OPENROUTER_API_KEY ??= "clave-de-prueba";

const id = () => randomUUID();
const realFetch = globalThis.fetch;
afterEach(() => void (globalThis.fetch = realFetch));
afterAll(() => db.$client.end());

const usuario = async () =>
  conClave((await auth.api.signUpEmail({ body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "P" } })).user.id);
const vec = (i: number, j?: number, w = 0) => {
  const v = new Array(1024).fill(0);
  v[i] = 1;
  if (j !== undefined) v[j] = w;
  return v;
};
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Historia", position: "a0" })).subject.id;

/** Materia con un documento listo y dos fragmentos parecidos a vec(0). */
async function conLibro(u: string) {
  const s = await materia(u);
  const d = id();
  await withUser(u, async (tx) => {
    await insertarPdf(tx, { id: d, userId: u, subjectId: s, title: "Libro", fileName: "l.pdf", s3Key: `pdfs/${u}/${d}.pdf`, bytes: 1, status: "ready" });
    await tx.insert(chunks).values([
      { id: id(), documentId: d, userId: u, pageNumber: 3, chunkIndex: 0, content: "Galileo, proceso de 1616", language: "spanish", embedding: vec(0) },
      { id: id(), documentId: d, userId: u, pageNumber: 4, chunkIndex: 1, content: "Galileo, proceso de 1633", language: "spanish", embedding: vec(0, 1, 0.5) },
    ]);
  });
  return s;
}

const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`;
/** OpenRouter simulado: el vector de la pregunta y una respuesta en streaming (o un 503 para el chat). */
function openrouter(answer: string | null, delayMs = 0) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    if (String(url).endsWith("/embeddings")) return Response.json({ data: [{ index: 0, embedding: vec(0) }], usage: { prompt_tokens: 1, cost: 1e-7 } });
    if (answer === null) return new Response("caído", { status: 503 });
    return new Response(
      sse({ model: "m", choices: [{ delta: { content: answer } }] }) +
        sse({ choices: [{ delta: {} }], usage: { prompt_tokens: 1, completion_tokens: 1, cost: 0.001 } }) +
        "data: [DONE]\n\n",
    );
  }) as typeof fetch;
  return calls;
}
const body = (s: string, question = "¿Cuándo fueron los procesos de Galileo?") => ({ id: id(), scope: { type: "subject", id: s }, question, tz: "UTC" });

describe("límite de uso", () => {
  it("[R7-1 / R8-2] cambiar tz en cada pregunta no salta el límite semanal", async () => {
    const u = await usuario();
    const t0 = Date.parse("2026-12-02T15:00:00Z");
    const zonas = ["Pacific/Kiritimati", "Pacific/Niue", "UTC", "Asia/Tokyo", "America/Bogota"];
    let aceptadas = 0;
    for (let i = 0; i < WEEKLY_LIMIT + 50; i++) {
      try {
        await consume(u, zonas[i % zonas.length], t0 + i * 6_000); // 6 s: el cupo por minuto siempre tiene ficha
        aceptadas++;
      } catch {}
    }
    expect(aceptadas).toBe(WEEKLY_LIMIT);
  }, 60_000);
});

describe("alcance", () => {
  it("[R7-3 / R8-3] una materia ajena responde 404 antes de gastar cupo, pagar el vector o guardar el mensaje", async () => {
    const a = await usuario();
    const ajena = await materia(await usuario());
    const calls = openrouter("x [1]");
    const b = body(ajena);
    const e = await prepareAsk(a, b).then(
      () => null,
      (e) => e,
    );
    expect(e?.status).toBe(404);
    expect(calls).toHaveLength(0);
    expect((await quota(a, "UTC")).weekly_used).toBe(0);
    expect(await withUser(a, (tx) => tx.select().from(assistantMessages).where(eq(assistantMessages.id, b.id)))).toHaveLength(0);
  });
});

describe("respuesta", () => {
  it("[R7-8 / R8-4] repetir una pregunta que falló la vuelve a intentar (no la da por «sin respuesta»)", async () => {
    const u = await usuario();
    const b = body(await conLibro(u));
    openrouter(null);
    await expect(ask(u, b)).rejects.toMatchObject({ status: 503 });
    openrouter("Fueron en 1616 y 1633 [1].");
    const r = await ask(u, b);
    expect(r.answer).toBe("Fueron en 1616 y 1633 [1].");
    expect(r.found).toBe(true);
  });

  it("[R7-4 / R8-5] las citas «[1, 2]» cuentan", async () => {
    const u = await usuario();
    openrouter("Fueron en 1616 y 1633 [1, 2].");
    const r = await ask(u, body(await conLibro(u)));
    expect(r.citations.map((c) => c.page_number).sort()).toEqual([3, 4]);
  });

  it.each(["It is not in your documents.", "No esta en tus documentos."])("[R7-5 / R8-5] «%s» es found:false", async (texto) => {
    const u = await usuario();
    openrouter(texto);
    const r = await ask(u, body(await conLibro(u)));
    expect(r.found).toBe(false);
  });

  it("[R7-6 / R8-11] tres POST simultáneos con el mismo id gastan un cupo y llaman una vez al modelo", async () => {
    const u = await usuario();
    const b = body(await conLibro(u));
    const calls = openrouter("R [1].", 100);
    await Promise.allSettled([ask(u, b), ask(u, b), ask(u, b)]);
    expect(calls.filter((c) => c.url.endsWith("/chat/completions"))).toHaveLength(1);
    expect((await quota(u, "UTC")).weekly_used).toBe(1);
  });

  it("[R7-7 / R8-6] si el cliente se va a mitad de la respuesta, se corta la llamada a OpenRouter", async () => {
    const u = await usuario();
    const p = await prepareAsk(u, body(await conLibro(u)));
    const calls = openrouter("R [1].");
    await runAsk(p, (ev) => {
      if (ev.event === "token") throw new TypeError("Invalid state: Controller is already closed");
    }).catch(() => undefined);
    const chat = calls.find((c) => c.url.endsWith("/chat/completions"));
    expect(chat?.init?.signal?.aborted).toBe(true);
  });

  it("[R7-12] un vector de otra dimensión es «IA no disponible» (503), no un 500", async () => {
    const u = await usuario();
    const s = await conLibro(u);
    globalThis.fetch = vi.fn(async () => Response.json({ data: [{ index: 0, embedding: [1, 2, 3] }], usage: { prompt_tokens: 1 } })) as typeof fetch;
    await expect(ask(u, body(s))).rejects.toMatchObject({ status: 503, code: "ai_unavailable" });
    expect(await withUser(u, (tx) => tx.select().from(aiCalls))).not.toHaveLength(0);
  });
});

describe("comentarios de CodeRabbit", () => {
  it("una cita con un número enorme no cuelga el conteo y se descarta", () => {
    expect(citedNumbers("[100000000000000000000] y [1-100000000000000000000] y [0-2]", 3)).toEqual([1, 2, 3]);
  });

  it("mirar el cupo no fija la zona horaria; la fija la primera pregunta", async () => {
    const u = await usuario();
    const t = Date.parse("2026-12-06T23:30:00Z"); // domingo: en Tokio ya es lunes, en Bogotá todavía domingo
    await quota(u, "Asia/Tokyo", t);
    const q = await consume(u, "America/Bogota", t);
    expect(q.resets_at).toBe("2026-12-07T05:00:00.000Z"); // lunes 00:00 en Bogotá
  });

  it("un intento que perdió la reserva (otro la retomó) no guarda su respuesta ni borra la del otro", async () => {
    const u = await usuario();
    const b = body(await conLibro(u));
    openrouter("Respuesta vieja [1].");
    const viejo = await prepareAsk(u, b);
    // Pasan más de 2 minutos: otro POST con el mismo id retoma la reserva.
    await withUser(u, (tx) => tx.update(assistantMessages).set({ createdAt: sql`now() - interval '3 minutes'` }).where(eq(assistantMessages.id, b.id)));
    const nuevo = await prepareAsk(u, b);
    await expect(runAsk(viejo)).rejects.toMatchObject({ status: 409 });
    openrouter("Respuesta nueva [1].");
    expect((await runAsk(nuevo)).answer).toBe("Respuesta nueva [1].");
    const [fila] = await withUser(u, (tx) => tx.select().from(assistantMessages).where(eq(assistantMessages.id, b.id)));
    expect(fila.answer).toBe("Respuesta nueva [1].");
  });
});
