// Gateway de IA (06): el único punto por donde la app habla con los modelos. Todo pasa por llamarIA()
// y cada llamada queda en ai_calls (tokens, costo, latencia, primera palabra, estado). Cada estudiante paga con su clave;
// la del .env es solo para las llamadas sin usuario (el juez de las evals).
import { sql } from "drizzle-orm";
import { aiCalls } from "../db/schema";
import { claveDe, errorDeClave } from "./ai-key";
import { db, withUser } from "./db";
import { ApiErr } from "./http";

const BASE = "https://openrouter.ai/api/v1";

/** Modelos (elegidos en el catálogo de OpenRouter; las evals deciden). El de vectores no se cambia a la ligera: obliga a recalcular todo. */
export const MODELS = {
  answer: process.env.AI_MODEL_ANSWER ?? "anthropic/claude-haiku-5.5",
  answerFallback: process.env.AI_MODEL_ANSWER_FALLBACK ?? "openai/gpt-6-luna",
  judge: process.env.AI_MODEL_JUDGE ?? "anthropic/claude-sonnet-5.5",
  embed: "baai/bge-m3",
} as const;
const EMBED_DIM = 1024; // halfvec(1024) en chunks

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };
/** cmd_*: comandos con IA de la fase 6 (modelo barato y su respaldo, como "answer"). */
export type ChatTask = "answer" | "eval_judge" | "cmd_summarize" | "cmd_explain" | "cmd_mindmap" | "cmd_conceptmap" | "cmd_flashcards" | "cmd_quiz";

type Call = {
  userId: string | null;
  task: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  latencyMs: number;
  firstTokenMs?: number | null;
  status: "ok" | "error" | "fallback";
  error?: string;
};

/** Registra la llamada. Sin usuario (evals) va sin app.user_id: la política de ai_calls solo deja así las filas con user_id NULL. */
async function logCall(c: Call): Promise<string> {
  const values = {
    userId: c.userId,
    task: c.task,
    provider: "openrouter",
    model: c.model,
    inputTokens: c.inputTokens ?? 0,
    outputTokens: c.outputTokens ?? 0,
    costUsd: String(c.costUsd ?? 0),
    latencyMs: Math.round(c.latencyMs),
    firstTokenMs: c.firstTokenMs == null ? null : Math.round(c.firstTokenMs),
    status: c.status,
    error: c.error?.slice(0, 500) ?? null,
  };
  const insert = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) =>
    (await tx.insert(aiCalls).values(values).returning({ id: aiCalls.id }))[0].id;
  return c.userId
    ? withUser(c.userId, insert)
    : db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', '', true)`);
        return insert(tx);
      });
}

async function headers(userId: string | null) {
  const key = userId ? await claveDe(userId) : process.env.OPENROUTER_API_KEY; // nunca de una a otra
  if (!key) throw new ApiErr(503, "ai_unavailable", "Falta la clave de OpenRouter.");
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

const unavailable = () => new ApiErr(503, "ai_unavailable", "El asistente no está disponible en este momento.");

type ChatArgs = {
  task: ChatTask;
  userId: string | null;
  messages: ChatMessage[];
  models?: string[];
  onToken?: (text: string) => void;
  signal?: AbortSignal; // el cliente se fue: se corta la llamada al proveedor
  /** Salida JSON con esquema (response_format json_schema de OpenRouter). Igual se valida al recibirla. */
  jsonSchema?: { name: string; schema: Record<string, unknown> };
};
type EmbedArgs = { task: "embed_query"; userId: string | null; input: string[] };
export type ChatResult = { text: string; model: string; aiCallId: string };
export type EmbedResult = { vectors: number[][]; aiCallId: string };

/** Único punto de salida a la IA. Chat (con streaming) para "answer" y "eval_judge"; vectores para "embed_query". */
export function llamarIA(args: ChatArgs): Promise<ChatResult>;
export function llamarIA(args: EmbedArgs): Promise<EmbedResult>;
export function llamarIA(args: ChatArgs | EmbedArgs): Promise<ChatResult | EmbedResult> {
  return args.task === "embed_query" ? embed(args) : chat(args);
}

async function embed({ task, userId, input }: EmbedArgs): Promise<EmbedResult> {
  const h = await headers(userId);
  const t0 = performance.now();
  let res: Response;
  try {
    // Mismo proveedor que el worker (worker/src/worker/embed.py): solo DeepInfra.
    const provider = { only: ["deepinfra"] };
    res = await fetch(`${BASE}/embeddings`, { method: "POST", headers: h, body: JSON.stringify({ model: MODELS.embed, input, provider }), signal: AbortSignal.timeout(EMBED_TIMEOUT_MS) });
  } catch (e) {
    await logCall({ userId, task, model: MODELS.embed, latencyMs: performance.now() - t0, status: "error", error: String(e) });
    throw unavailable();
  }
  const body = (await res.json().catch(() => null)) as {
    data?: { embedding: number[]; index: number }[];
    model?: string;
    usage?: { prompt_tokens?: number; cost?: number };
    error?: { message?: string };
  } | null;
  const latencyMs = performance.now() - t0;
  const badDim = body?.data?.some((d) => d.embedding?.length !== EMBED_DIM);
  if (!res.ok || !body?.data || badDim) {
    const error = badDim ? `vector de dimensión distinta de ${EMBED_DIM}` : (body?.error?.message ?? `HTTP ${res.status}`);
    await logCall({ userId, task, model: MODELS.embed, latencyMs, status: "error", error, inputTokens: body?.usage?.prompt_tokens, costUsd: body?.usage?.cost });
    throw (userId && errorDeClave(res.status, body?.error?.message)) || unavailable();
  }
  const aiCallId = await logCall({
    userId,
    task,
    model: body.model ?? MODELS.embed,
    inputTokens: body.usage?.prompt_tokens,
    costUsd: body.usage?.cost,
    latencyMs,
    status: "ok",
  });
  return { vectors: [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding), aiCallId };
}

const CHAT_TIMEOUT_MS = 120_000;
const EMBED_TIMEOUT_MS = 20_000; // un proveedor colgado no deja esperando al asistente ni a los comandos
const CMD_MAX_TOKENS = 4000; // tope de salida de los comandos (el costo de un quiz o resumen no queda abierto)

/** Mismo modelo de OpenRouter, sin la fecha (-AAAAMMDD) ni la variante (:free): `openai/gpt-4o-mini` no es `openai/gpt-4o`. */
export const sameModel = (a: string, b: string) => {
  const base = (m: string) => m.replace(/:[\w-]+$/, "").replace(/-\d{8}$/, "");
  return base(a) === base(b);
};

async function chat({ task, userId, messages, models, onToken, signal, jsonSchema }: ChatArgs): Promise<ChatResult> {
  // Sin respaldo (AI_MODEL_ANSWER_FALLBACK vacío, como en las evals con --model) la lista queda de uno.
  // Sin repetidos: si el elegido es el mismo que el respaldo, no se registra como «fallback».
  const list = [...new Set((models ?? (task === "eval_judge" ? [MODELS.judge] : [MODELS.answer, MODELS.answerFallback])).filter(Boolean))];
  const h = await headers(userId);
  const t0 = performance.now();
  let first: number | null = null;
  let text = "";
  let model = list[0];
  let usage: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | undefined;
  const abort = new AbortController();
  if (signal?.aborted) abort.abort();
  signal?.addEventListener("abort", () => abort.abort(), { once: true });
  // Tope de tiempo: un proveedor colgado no deja la petición abierta para siempre.
  AbortSignal.timeout(CHAT_TIMEOUT_MS).addEventListener("abort", () => abort.abort(), { once: true });
  // Con lo que se sepa del uso: si el stream se cortó a mitad, los tokens que llegaron ya se cobraron.
  const fail = async (error: string, code = 0) => {
    abort.abort();
    await logCall({
      userId,
      task,
      model,
      inputTokens: usage?.prompt_tokens,
      outputTokens: usage?.completion_tokens,
      costUsd: usage?.cost,
      latencyMs: performance.now() - t0,
      firstTokenMs: first,
      status: "error",
      error,
    });
    throw (userId && errorDeClave(code, error)) || unavailable();
  };

  let res: Response;
  try {
    res = await fetch(`${BASE}/chat/completions`, {
      method: "POST",
      headers: h,
      // models: OpenRouter prueba la lista en orden si el primero falla. usage.include: tokens y costo en el último evento.
      body: JSON.stringify({
        model: list[0],
        models: list,
        messages,
        stream: true,
        usage: { include: true },
        ...(task.startsWith("cmd_") && { max_tokens: CMD_MAX_TOKENS }),
        ...(jsonSchema && { response_format: { type: "json_schema", json_schema: { ...jsonSchema, strict: true } } }),
      }),
      signal: abort.signal,
    });
  } catch (e) {
    return fail(String(e));
  }
  if (!res.ok || !res.body) return fail(`HTTP ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`, res.status);

  // Streaming SSE de OpenRouter: líneas "data: {...}" y al final "data: [DONE]". Las líneas ": ..." son comentarios.
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          finished = true;
          continue;
        }
        const chunk = JSON.parse(data) as {
          model?: string;
          error?: { message?: string; code?: number };
          choices?: { delta?: { content?: string } }[];
          usage?: typeof usage;
        };
        if (chunk.error) return fail(chunk.error.message ?? "error del proveedor", chunk.error.code);
        if (chunk.model) model = chunk.model;
        if (chunk.usage) usage = chunk.usage;
        const piece = chunk.choices?.[0]?.delta?.content;
        if (piece) {
          first ??= performance.now() - t0;
          text += piece;
          onToken?.(piece);
        }
      }
    }
  } catch (e) {
    return fail((e as Error).message);
  }
  // Sin [DONE] la respuesta quedó truncada: no se guarda como completa.
  if (!finished) return fail("el stream se cortó antes de terminar");
  const aiCallId = await logCall({
    userId,
    task,
    model,
    inputTokens: usage?.prompt_tokens,
    outputTokens: usage?.completion_tokens,
    costUsd: usage?.cost,
    latencyMs: performance.now() - t0,
    firstTokenMs: first,
    // El id que devuelve OpenRouter puede traer sufijos de versión: se compara por prefijo contra los de respaldo.
    status: list.slice(1).some((m) => sameModel(model, m)) ? "fallback" : "ok",
  });
  return { text, model, aiCallId };
}
