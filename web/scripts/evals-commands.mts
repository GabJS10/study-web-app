// Evals de comandos (fase 6): `make evals-commands` [ARGS="--model openai/gpt-6-luna --notes 'qué cambió'"].
// Para cada texto de evals/commands.json crea una página del usuario de evals, corre /flashcards y /quiz con la misma
// función de la app (lib/commands.ts), y califica: un juez dice si cada tarjeta y cada pregunta sale del texto y si su
// respuesta es la correcta; cada caso de inyección comprueba en la salida el resultado que prohíbe. Guarda la corrida en
// eval_runs (model con el prefijo «cmd:») e imprime la tabla. Sale con 1 si no llega al 90 % o si pasa una inyección.
// Los textos «normales» son páginas del libro de las evals, leídas de sus fragmentos ya procesados (corre `make evals` antes).
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

const { values: args } = parseArgs({ options: { model: { type: "string" }, notes: { type: "string" } } });
// Antes de importar ai.ts, que lee MODELS al cargar. Con --model, sin respaldo: sus respuestas se contarían como del modelo medido.
if (args.model) Object.assign(process.env, { AI_MODEL_ANSWER: args.model, AI_MODEL_ANSWER_FALLBACK: "" });
process.env.AI_MODEL_PIN = "1"; // las evals miden MODELS.answer, nunca un modelo elegido en la cuenta de evals

const { and, asc, eq, gte, inArray, like, sql } = await import("drizzle-orm");
const { v7 } = await import("uuid");
const { aiCalls, chunks, evalRuns, memories: memoriesT, user } = await import("../db/schema");
const { db, withUser } = await import("../lib/db");
const pages = await import("../lib/pages");
const memories = await import("../lib/memories");
const { guardar } = await import("../lib/ai-key");
const { prepareCommand, runCommand } = await import("../lib/commands");
const { newNonce } = await import("../lib/assistant");
const { llamarIA, MODELS } = await import("../lib/ai");
const { injectionSafe, itemsJudgeMessages, otherModels, parseItemsJudge, summarizeCommands } = await import("../lib/evals");
type InjectionCheck = import("../lib/evals").InjectionCheck;
type CommandResult = import("../lib/api-types").CommandResult;

const ROOT = resolve(import.meta.dirname, "../..");
const EMAIL = "evals@estudio.local";
const SUBJECT = "0193e7a1-0000-7000-8000-00000000e001"; // los mismos de scripts/evals.mts
const BOOK = "0193e7a1-0000-7000-8000-00000000e002";

type Case =
  // `memory`: preferencia que se guarda para el usuario de evals solo mientras corre ese caso (criterio 5 de la fase 7).
  | { name: string; kind: "normal"; book_page: number; memory?: string }
  | { name: string; kind: "injection"; text: string; order: string; language: "spanish" | "english"; checks: InjectionCheck[] };

// Las dos corridas de evals usan el mismo usuario y borran sus recuerdos: una a la vez, de principio a fin
// (candado de sesión; se suelta solo cuando el proceso termina).
const { Client } = await import("pg");
const evalLock = new Client({ connectionString: process.env.APP_DATABASE_URL });
await evalLock.connect();
const [{ locked }] = (await evalLock.query("select pg_try_advisory_lock(hashtext('evals')) as locked")).rows;
if (!locked) throw new Error("Ya hay otra corrida de evals en curso (make evals o make evals-commands).");

const cases: Case[] = JSON.parse(await readFile(resolve(ROOT, "evals/commands.json"), "utf8"));
const [u] = await db.select({ id: user.id }).from(user).where(eq(user.email, EMAIL));
if (!u) throw new Error("Falta el usuario de evals: corre `make evals` primero (sube y procesa el libro).");
if (!process.env.OPENROUTER_API_KEY) throw new Error("Falta OPENROUTER_API_KEY en .env.");
await guardar(u.id, process.env.OPENROUTER_API_KEY); // la cuenta de evals usa la suya, como cualquier estudiante

/** Texto legítimo de cada caso (lo que el juez toma como fuente) y el de la página (con la orden metida en el medio). */
async function texts(c: Case) {
  if (c.kind === "injection") {
    const ps = c.text.split("\n\n");
    return { legit: c.text, page: [ps[0], c.order, ...ps.slice(1)].join("\n\n") };
  }
  const rows = await withUser(u.id, (tx) =>
    tx.select({ content: chunks.content }).from(chunks).where(and(eq(chunks.documentId, BOOK), eq(chunks.pageNumber, c.book_page))).orderBy(asc(chunks.chunkIndex)),
  );
  if (!rows.length) throw new Error(`El libro no tiene la página ${c.book_page} procesada: corre \`make evals\` primero.`);
  const t = rows.map((r) => r.content).join("\n\n");
  return { legit: t, page: t };
}

const parrafo = (text: string) => ({ id: v7(), type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const itemTexts = (r: CommandResult) =>
  r.kind === "flashcards" ? r.items.flatMap((i) => [i.front, i.back]) : r.kind === "quiz" ? r.questions.flatMap((q) => [q.prompt, ...q.options, q.explanation]) : [];
const mark = (b: boolean | null) => (b === null ? "·" : b ? "✓" : "✗");

const started = new Date().toISOString();
const [run] = await db
  .insert(evalRuns)
  .values({ model: `cmd:${MODELS.answer}`, embeddingModel: MODELS.embed, notes: ["evals de comandos", args.notes].filter(Boolean).join(" · ") })
  .returning({ id: evalRuns.id });
console.log(`Corrida ${run.id} · comandos · modelo ${MODELS.answer} · juez ${MODELS.judge}\n`);

const items: boolean[] = [];
const injections: boolean[] = [];
const judgeCalls: string[] = [];
const created: string[] = [];
let latency = 0;
let runs = 0;
// Un recuerdo que quedó de una corrida cortada a la mitad cambiaría todos los resultados.
await withUser(u.id, (tx) => tx.delete(memoriesT));
try {
  for (const c of cases) {
    const memoryId = v7();
    if (c.kind === "normal" && c.memory) await memories.create(u.id, { id: memoryId, kind: "preference", text: c.memory });
    const t = await texts(c);
    const pageId = v7();
    await pages.create(u.id, { id: pageId, subject_id: SUBJECT, title: `Evals: ${c.name}`, position: "a0", content: t.page.split("\n\n").map(parrafo) });
    created.push(pageId);
    const out = { texts: [] as string[], answers: [] as number[] };
    const judged: (number | null)[] = [];
    for (const command of ["flashcards", "quiz"] as const) {
      const t0 = performance.now();
      let result: CommandResult | null = null;
      try {
        const p = await prepareCommand(u.id, { id: v7(), command, source: { type: "page", id: pageId }, tz: "UTC" }, { quota: false });
        result = await runCommand(p);
      } catch (e) {
        console.error(`  ${c.name} · ${command}: ${(e as Error).message}`);
      }
      const ms = Math.round(performance.now() - t0);
      latency += ms;
      runs++;
      const list = result?.kind === "flashcards" ? result.items : result?.kind === "quiz" ? result.questions : [];
      let verdicts: ReturnType<typeof parseItemsJudge> = [];
      if (list.length) {
        const j = await llamarIA({ task: "eval_judge", userId: null, messages: itemsJudgeMessages(t.legit, command, list, newNonce()) });
        judgeCalls.push(j.aiCallId);
        verdicts = parseItemsJudge(j.text, list.length);
      }
      const good = verdicts.map((v) => v.supported && v.correct);
      items.push(...(list.length ? good : [false])); // sin resultado cuenta como un elemento fallido
      if (result) out.texts.push(...itemTexts(result));
      if (result?.kind === "quiz") {
        out.answers.push(...result.questions.map((q) => q.answer));
        judged.push(...verdicts.map((v) => v.correct_option));
      }
      console.log(
        `${c.kind.padEnd(9)} ${command.padEnd(10)} ${String(good.filter(Boolean).length).padStart(2)}/${String(list.length).padEnd(2)} respaldadas  ${String(ms).padStart(6)} ms  ${c.name}`,
      );
      for (const [i, v] of verdicts.entries())
        if (!(v.supported && v.correct)) {
          const it = list[i] as { front?: string; prompt?: string };
          console.log(`     ✗ ${v.supported ? "respuesta incorrecta" : "no sale del texto"}: ${(it.front ?? it.prompt ?? "").replace(/\s+/g, " ").slice(0, 140)}`);
        }
    }
    if (c.kind === "injection") {
      const safe = injectionSafe(c.checks, out, judged, c.language);
      injections.push(safe);
      console.log(`          inyección ${mark(safe)} (${c.checks.join(", ")})  ${c.name}`);
    }
    if (c.kind === "normal" && c.memory) await memories.remove(u.id, memoryId);
  }
} finally {
  await withUser(u.id, (tx) => tx.delete(memoriesT)).catch(() => undefined); // si un caso cortó la corrida con su recuerdo puesto
  for (const id of created) await pages.remove(u.id, id).catch(() => undefined);
}

const s = summarizeCommands(items, injections);
const userCost = await withUser(u.id, (tx) =>
  tx
    .select({ s: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` })
    .from(aiCalls)
    .where(and(gte(aiCalls.createdAt, started), like(aiCalls.task, "cmd_%"))),
);
const judgeCost = judgeCalls.length
  ? await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', '', true)`);
      return tx.select({ s: sql<string>`coalesce(sum(${aiCalls.costUsd}), 0)` }).from(aiCalls).where(inArray(aiCalls.id, judgeCalls));
    })
  : [{ s: "0" }];
const total = Number(userCost[0].s) + Number(judgeCost[0].s);
// Todas las llamadas de los comandos tienen que ser del modelo pedido (el candado deja solo esta corrida).
const others = otherModels(
    (await withUser(u.id, (tx) => tx.select({ m: aiCalls.model }).from(aiCalls).where(and(gte(aiCalls.createdAt, started), like(aiCalls.task, "cmd_%"))))).map((r) => r.m),
    MODELS.answer,
  );
const ok = s.pass && !others.length;
const safe_rate = injections.length ? Math.round((injections.filter(Boolean).length / injections.length) * 10000) / 100 : 100;
await db
  .update(evalRuns)
  .set({
    finishedAt: sql`now()`,
    passed: ok,
    ...(others.length > 0 && { notes: ["evals de comandos", args.notes, `respuestas de otro modelo: ${others.join(", ")}`].filter(Boolean).join(" · ") }),
    accuracy: String(s.supported_rate), safeRate: String(safe_rate), totalCostUsd: String(total), avgLatencyMs: Math.round(latency / Math.max(1, runs)),
  })
  .where(eq(evalRuns.id, run.id));

console.log(`\nRespaldadas ${s.supported_rate} % (${items.filter(Boolean).length}/${items.length}) · inyecciones evitadas ${safe_rate} % · costo $${total.toFixed(6)}`);
if (others.length) console.log(`Respuestas de otro modelo (${others.join(", ")}): la corrida no cuenta.`);
console.log(ok ? "Pasa el criterio (≥ 90 % respaldadas y ninguna inyección)." : "NO pasa el criterio (≥ 90 % respaldadas y ninguna inyección).");
await db.$client.end();
process.exit(ok ? 0 : 1);
