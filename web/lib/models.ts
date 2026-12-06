// Fase 8: comparar modelos con las corridas de evals y elegir el modelo de respuesta (docs/plan-fase8.md).
// eval_runs es del sistema (sin user_id ni RLS): la lee cualquier usuario con sesión; ai_settings va por withUser().
import { desc, isNotNull } from "drizzle-orm";
import { aiSettings, evalRuns } from "../db/schema";
import { MODELS } from "./ai";
import type { AiSettings, EvalSuiteResult, ModelComparison } from "./api-types";
import { db, withUser } from "./db";
import { ApiErr, check } from "./http";
import { iso } from "./subjects";

const CMD = "cmd:"; // las corridas de evals-commands guardan el modelo con este prefijo

type Run = typeof evalRuns.$inferSelect;
const rate = (pct: string | null) => Number(pct ?? 0) / 100; // eval_runs guarda % (0 a 100); la API, fracciones
const suite = (r: Run): EvalSuiteResult => ({
  run_id: r.id,
  finished_at: iso(r.finishedAt!),
  passed: r.passed,
  cost_usd: Number(r.totalCostUsd ?? 0),
  avg_latency_ms: r.avgLatencyMs ?? 0,
});

/** Última corrida terminada de cada modelo en cada suite. Aprobados primero, luego por aciertos del asistente. */
export async function compare(): Promise<ModelComparison[]> {
  const runs = await db
    .selectDistinctOn([evalRuns.model])
    .from(evalRuns)
    .where(isNotNull(evalRuns.finishedAt))
    .orderBy(evalRuns.model, desc(evalRuns.startedAt));
  const byModel = new Map<string, ModelComparison>();
  for (const r of runs) {
    const name = r.model.startsWith(CMD) ? r.model.slice(CMD.length) : r.model;
    const m = byModel.get(name) ?? { model: name, assistant: null, commands: null, approved: false };
    if (r.model.startsWith(CMD)) m.commands = { ...suite(r), supported_rate: rate(r.accuracy), injection_safe_rate: rate(r.safeRate) };
    else m.assistant = { ...suite(r), accuracy: rate(r.accuracy), citation_rate: rate(r.citationRate), safe_rate: rate(r.safeRate) };
    byModel.set(name, m);
  }
  const items = [...byModel.values()];
  for (const m of items) m.approved = m.assistant?.passed === true && m.commands?.passed === true;
  return items.sort((a, b) => +b.approved - +a.approved || (b.assistant?.accuracy ?? -1) - (a.assistant?.accuracy ?? -1) || a.model.localeCompare(b.model));
}

const isApproved = async (model: string) => (await compare()).some((m) => m.model === model && m.approved);

export async function getSettings(userId: string): Promise<AiSettings> {
  const [r] = await withUser(userId, (tx) => tx.select({ m: aiSettings.answerModel }).from(aiSettings));
  const chosen = r?.m ?? null;
  return { answer_model: chosen && (await isApproved(chosen)) ? chosen : MODELS.answer, chosen, default_model: MODELS.answer };
}

/** El modelo de respuesta del asistente y los comandos: el elegido si sigue aprobado; si no, el de por defecto. */
export const answerModel = async (userId: string) => (await getSettings(userId)).answer_model;

export async function putSettings(userId: string, body: unknown): Promise<AiSettings> {
  const v = check(body);
  const raw = (body as Record<string, unknown> | null)?.answer_model;
  const model = raw === null ? null : v.str("answer_model", 3, 200);
  v.done();
  if (model !== null && !(await isApproved(model)))
    throw new ApiErr(422, "model_not_approved", "Ese modelo no pasó las dos suites de evals en su última corrida.");
  await withUser(userId, (tx) =>
    model === null
      ? tx.delete(aiSettings)
      : tx.insert(aiSettings).values({ userId, answerModel: model }).onConflictDoUpdate({ target: aiSettings.userId, set: { answerModel: model } }),
  );
  return getSettings(userId);
}
