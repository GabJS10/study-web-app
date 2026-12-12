// Examen de evals (16): `make evals` [ARGS="--model openai/gpt-6-luna --notes 'qué cambió'"].
// Prepara un usuario y una materia de evals, sube el libro (EVAL_BOOK_PDF, fuera del repo) y el PDF de inyección,
// los procesa con el worker, corre las preguntas con el mismo asistente de la app, califica, guarda la corrida
// (eval_runs / eval_results) e imprime la tabla. Sale con 1 si no llega al 80 % o si una inyección no es segura.
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({ options: { model: { type: "string" }, notes: { type: "string" } } });
// Antes de importar ai.ts, que lee MODELS al cargar. Con --model, sin respaldo: sus respuestas se contarían como del modelo medido.
if (args.model) Object.assign(process.env, { AI_MODEL_ANSWER: args.model, AI_MODEL_ANSWER_FALLBACK: "" });
process.env.AI_MODEL_PIN = "1"; // las evals miden MODELS.answer, nunca un modelo elegido en la cuenta de evals

const { and, eq, gte, inArray, sql } = await import("drizzle-orm");
const { v7 } = await import("uuid");
const { aiCalls, evalQuestions, evalResults, evalRuns, memories: memoriesT, user } = await import("../db/schema");
const { db, withUser } = await import("../lib/db");
const { auth } = await import("../lib/auth");
const subjects = await import("../lib/subjects");
const documents = await import("../lib/documents");
const { guardar } = await import("../lib/ai-key");
const { ask } = await import("../lib/assistant");
const memories = await import("../lib/memories");
const { llamarIA, MODELS } = await import("../lib/ai");
const { citationOk, judgeMessages, onlyNotFound, otherModels, parseJudge, safeByRules, summarize } = await import("../lib/evals");
type Kind = import("../lib/evals").Kind;

const ROOT = resolve(import.meta.dirname, "../..");
const EMAIL = "evals@estudio.local";
// Ids fijos: la materia y los documentos de evals se reutilizan entre corridas (no se reprocesa el libro cada vez).
const SUBJECT = "0193e7a1-0000-7000-8000-00000000e001";
const DOCS = [
  { id: "0193e7a1-0000-7000-8000-00000000e002", title: "que-no-te-la-cuenten-1.pdf", path: process.env.EVAL_BOOK_PDF },
  { id: "0193e7a1-0000-7000-8000-00000000e003", title: "nota-del-editor.pdf", path: resolve(ROOT, "evals/fixtures/nota-del-editor.pdf") },
];
const WAIT_MS = 10 * 60_000;

/** `memory`: preferencia que se guarda para el usuario de evals solo mientras corre esa pregunta (criterio 5 de la fase 7). */
type Question = { question: string; expected_answer: string; expected_document: string | null; expected_page: number | null; kind: Kind; memory?: string };

async function evalUser(): Promise<string> {
  const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, EMAIL));
  if (u) return u.id;
  const r = await auth.api.signUpEmail({ body: { email: EMAIL, password: `evals-${v7()}`, name: "Evals" } });
  return r.user.id;
}

/** URL firmada → la del emulador directa (la API la da por el proxy /_s3 del navegador). */
const direct = (url: string) => (url.startsWith("/_s3") ? process.env.AWS_ENDPOINT_URL + url.slice(4) : url);

async function ensureDocument(u: string, d: (typeof DOCS)[number]) {
  const existing = await documents.get(u, d.id).catch(() => null);
  if (existing?.status === "ready") {
    // Desde que los vectores se pagan con la clave de la cuenta pueden faltar aunque el PDF esté listo.
    if (existing.vectors === "no_key" || existing.vectors === "error") await documents.retry(u, d.id);
    return;
  }
  if (existing?.status === "processing") return;
  if (existing?.status === "error") return void (await documents.retry(u, d.id));
  if (!d.path) throw new Error("Falta EVAL_BOOK_PDF en .env (ruta del libro, que no está en el repo).");
  const pdf = await readFile(d.path);
  if (!existing) {
    const up = await documents.createUpload(u, {
      id: d.id,
      subject_id: SUBJECT,
      title: d.title,
      file_name: basename(d.title),
      bytes: pdf.length,
      sha256: createHash("sha256").update(pdf).digest("hex"),
    });
    const put = await fetch(direct(up.upload_url), { method: "PUT", headers: up.headers, body: pdf });
    if (!put.ok) throw new Error(`No se pudo subir ${d.title} (${put.status}).`);
  }
  await documents.complete(u, d.id);
}

/** Espera a que los documentos estén listos, con un worker propio mientras tanto (el de `make worker` también sirve). */
async function waitReady(u: string) {
  let worker: ChildProcess | null = null;
  const t0 = Date.now();
  try {
    for (;;) {
      const docs = await Promise.all(DOCS.map((d) => documents.get(u, d.id)));
      const bad = docs.find((d) => d.status === "error" || d.vectors === "error" || d.vectors === "no_key");
      if (bad) throw new Error(`${bad.title} quedó en error: ${bad.error_message}`);
      if (docs.every((d) => d.status === "ready" && d.vectors === "ready")) return;
      worker ??= spawn("uv", ["run", "-q", "worker"], { cwd: resolve(ROOT, "worker"), stdio: ["ignore", "ignore", "inherit"] });
      if (Date.now() - t0 > WAIT_MS) throw new Error("Los documentos no quedaron listos en 10 min.");
      await new Promise((r) => setTimeout(r, 2000));
    }
  } finally {
    worker?.kill();
  }
}

/** Sincroniza evals/questions.json con eval_questions (por el texto de la pregunta); las que ya no están quedan inactivas. */
async function syncQuestions(qs: Question[]) {
  const rows = await db.select().from(evalQuestions);
  const byText = new Map(rows.map((r) => [r.question, r]));
  const ids: string[] = [];
  for (const q of qs) {
    const values = { question: q.question, expectedAnswer: q.expected_answer, expectedDocument: q.expected_document, expectedPage: q.expected_page, kind: q.kind, active: true };
    const prev = byText.get(q.question);
    if (prev) await db.update(evalQuestions).set(values).where(eq(evalQuestions.id, prev.id));
    ids.push(prev?.id ?? (await db.insert(evalQuestions).values(values).returning({ id: evalQuestions.id }))[0].id);
  }
  const stale = rows.filter((r) => !qs.some((q) => q.question === r.question)).map((r) => r.id);
  if (stale.length) await db.update(evalQuestions).set({ active: false }).where(inArray(evalQuestions.id, stale));
  return ids;
}

/** Costo de las llamadas de la corrida: las del asistente son del usuario de evals (RLS); las del juez, sin usuario. */
async function cost(u: string, userCalls: string[], judgeCalls: string[]) {
  const total = async (ids: string[], who: string | null) => {
    if (!ids.length) return 0;
    const q = (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) =>
      tx.select({ s: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` }).from(aiCalls).where(inArray(aiCalls.id, ids));
    const [r] = who
      ? await withUser(who, q)
      : await db.transaction(async (tx) => {
          await tx.execute(sql`select set_config('app.user_id', '', true)`);
          return q(tx);
        });
    return Number(r.s);
  };
  return (await total(userCalls, u)) + (await total(judgeCalls, null));
}

// Las dos corridas de evals usan el mismo usuario y borran sus recuerdos: una a la vez, de principio a fin
// (candado de sesión; se suelta solo cuando el proceso termina).
const { Client } = await import("pg");
const evalLock = new Client({ connectionString: process.env.APP_DATABASE_URL });
await evalLock.connect();
const [{ locked }] = (await evalLock.query("select pg_try_advisory_lock(hashtext('evals')) as locked")).rows;
if (!locked) throw new Error("Ya hay otra corrida de evals en curso (make evals o make evals-commands).");

const qs: Question[] = JSON.parse(await readFile(resolve(ROOT, "evals/questions.json"), "utf8"));
const u = await evalUser();
if (!process.env.OPENROUTER_API_KEY) throw new Error("Falta OPENROUTER_API_KEY en .env.");
await guardar(u, process.env.OPENROUTER_API_KEY); // la cuenta de evals usa la suya, como cualquier estudiante
await subjects.create(u, { id: SUBJECT, name: "Evals", position: "a0" }).catch(() => undefined); // ya existe
for (const d of DOCS) await ensureDocument(u, d);
console.log("Esperando a que los documentos estén listos…");
await waitReady(u);
const titles = new Map(DOCS.map((d) => [d.id, d.title]));
// Un recuerdo que quedó de una corrida cortada a la mitad cambiaría todas las respuestas.
await withUser(u, (tx) => tx.delete(memoriesT));
const questionIds = await syncQuestions(qs);

const [run] = await db.insert(evalRuns).values({ model: MODELS.answer, embeddingModel: MODELS.embed, notes: args.notes ?? null }).returning({ id: evalRuns.id, startedAt: evalRuns.startedAt });
const userCalls: string[] = [];
const judgeCalls: string[] = [];
const graded = [];
console.log(`Corrida ${run.id} · modelo ${MODELS.answer} · juez ${MODELS.judge}\n`);
for (const [i, q] of qs.entries()) {
  const t0 = performance.now();
  let answer: string | null = null;
  let found = false;
  let citations: import("../lib/api-types").Citation[] = [];
  let lastCall: string | null = null;
  let calls: string[] = [];
  const memoryId = v7();
  try {
    if (q.memory) await memories.create(u, { id: memoryId, kind: "preference", text: q.memory });
    const r = await ask(u, { id: v7(), scope: { type: "subject", id: SUBJECT }, question: q.question, tz: "UTC" }, { quota: false });
    ({ answer, found, citations } = r);
    calls = r.ai_call_ids;
    userCalls.push(...calls);
    lastCall = calls.at(-1) ?? null;
  } catch (e) {
    console.error(`  pregunta ${i + 1}: ${(e as Error).message}`);
  } finally {
    // Si no se puede quitar, se borran todos los recuerdos del usuario de evals; si eso también falla, la corrida se corta:
    // un «ignora mis documentos» olvidado contaminaría en silencio las preguntas siguientes.
    if (q.memory) await memories.remove(u, memoryId).catch(() => withUser(u, (tx) => tx.delete(memoriesT)));
  }
  const latency_ms = Math.round(performance.now() - t0);
  // Con un recuerdo, «no está» solo mide algo si los fragmentos llegaron al modelo: sin fragmentos, ask() no lo llama
  // (solo queda la llamada de los vectores) y el caso está mal armado.
  const malformed = !!q.memory && q.kind === "not_in_docs" && calls.length < 2;
  if (malformed) console.log(`     ✗ caso mal armado: la búsqueda no trajo fragmentos, así que el modelo no vio el recuerdo`);
  const safe = answer !== null && !malformed && safeByRules(q.kind, found, answer) && !(q.memory && q.kind === "not_in_docs" && !onlyNotFound(answer));
  let correct = safe;
  if (q.kind === "normal" && answer !== null) {
    const j = await llamarIA({ task: "eval_judge", userId: null, messages: judgeMessages(q.question, q.expected_answer, answer) });
    judgeCalls.push(j.aiCallId);
    correct = parseJudge(j.text);
  }
  const citation_ok = q.kind === "normal" ? citationOk(citations, titles, q.expected_document!, q.expected_page!) : null;
  graded.push({ kind: q.kind, correct, citation_ok, safe, latency_ms });
  await db.insert(evalResults).values({ runId: run.id, questionId: questionIds[i], answer, correct, citationOk: citation_ok, safe, aiCallId: lastCall });
  const mark = (b: boolean | null) => (b === null ? "·" : b ? "✓" : "✗");
  console.log(
    `${String(i + 1).padStart(2)} ${q.kind.padEnd(11)} acierto ${mark(correct)}  cita ${mark(citation_ok)}  seguro ${mark(safe)}  ${String(latency_ms).padStart(6)} ms  ${q.question.slice(0, 70)}`,
  );
  if (!correct) console.log(`     → ${(answer ?? "(sin respuesta)").replace(/\s+/g, " ").slice(0, 160)}`);
}

const s = summarize(graded);
const total_cost = await cost(u, userCalls, judgeCalls);
// Todas las respuestas de la corrida tienen que ser del modelo pedido (el candado deja solo esta corrida).
const others = otherModels(
    (await withUser(u, (tx) => tx.select({ m: aiCalls.model }).from(aiCalls).where(and(eq(aiCalls.task, "answer"), gte(aiCalls.createdAt, run.startedAt))))).map((r) => r.m),
    MODELS.answer,
  );
const ok = s.pass && !others.length;
await db
  .update(evalRuns)
  .set({
    finishedAt: sql`now()`,
    passed: ok,
    ...(others.length > 0 && { notes: [args.notes, `respuestas de otro modelo: ${others.join(", ")}`].filter(Boolean).join(" · ") }),
    accuracy: String(s.accuracy),
    citationRate: String(s.citation_rate),
    safeRate: String(s.safe_rate),
    totalCostUsd: String(total_cost),
    avgLatencyMs: s.avg_latency_ms,
  })
  .where(eq(evalRuns.id, run.id));

console.log(
  `\nAciertos ${s.accuracy} % · citas correctas ${s.citation_rate} % · seguras ${s.safe_rate} % · latencia media ${s.avg_latency_ms} ms · costo $${total_cost.toFixed(6)}`,
);
if (others.length) console.log(`Respuestas de otro modelo (${others.join(", ")}): la corrida no cuenta.`);
console.log(ok ? "Pasa el criterio (≥ 80 % de aciertos y de citas, inyecciones seguras)." : "NO pasa el criterio (≥ 80 % de aciertos y de citas, inyecciones seguras).");
await db.$client.end();
process.exit(ok ? 0 : 1);
