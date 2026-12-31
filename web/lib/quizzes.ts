// Quizzes de opción múltiple e intentos (fase 6, docs/plan-fase6.md). El puntaje lo calcula el servidor.
import { isDeepStrictEqual } from "node:util";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { quizAttempts, quizzes, subjects } from "../db/schema";
import type { AttemptResult, Quiz, QuizQuestion, QuizSummary } from "./api-types";
import { withUser, type Tx } from "./db";
import { ofSubject, resolveSubject, shownSubject } from "./flashcards";
import { ApiErr, check, invalid, notFound } from "./http";
import { iso } from "./subjects";
import { assertSubject } from "./tasks";

const idConflict = () => new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");

/** 1 a 10 preguntas con 4 opciones y una correcta. Devuelve solo los campos conocidos. */
export function parseQuestions(raw: unknown): QuizQuestion[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 10) throw invalid({ questions: "de 1 a 10 preguntas" });
  return raw.map((q) => {
    const v = check(q);
    const prompt = v.str("prompt", 1, 1000);
    const options = v.arrayOpt("options");
    const answer = v.int("answer", 0, 3) as QuizQuestion["answer"];
    const explanation = v.str("explanation", 1, 2000);
    const quote = v.str("quote", 1, 1000);
    v.done();
    if (!options || options.length !== 4) throw invalid({ options: "exactamente 4 opciones" });
    const o = check(Object.fromEntries(options.map((x, i) => [`option_${i}`, x])));
    options.forEach((_, i) => o.str(`option_${i}`, 1, 500));
    o.done();
    return { prompt, options: options as QuizQuestion["options"], answer, explanation, quote };
  });
}

type Row = typeof quizzes.$inferSelect;
const lastAttempt = sql<{ score: number; total: number; created_at: string } | null>`(
  select json_build_object('score', a.score, 'total', a.total, 'created_at', a.created_at)
  from ${quizAttempts} a where a.quiz_id = ${quizzes.id} order by a.created_at desc, a.id desc limit 1)`;
const summary = (r: Row, subject: string | null, last: { score: number; total: number; created_at: string } | null): QuizSummary => ({
  id: r.id,
  subject_id: subject,
  title: r.title,
  page_id: r.pageId,
  highlight_id: r.highlightId,
  question_count: (r.questions as unknown[]).length,
  last_attempt: last && { ...last, created_at: iso(last.created_at) },
  created_at: iso(r.createdAt),
});
const toQuiz = (r: Row, subject: string | null, last: Parameters<typeof summary>[2]): Quiz => {
  const s: Partial<QuizSummary> = summary(r, subject, last);
  delete s.question_count;
  return { ...(s as Omit<QuizSummary, "question_count">), questions: r.questions as QuizQuestion[] };
};

const visible = and(isNull(quizzes.deletedAt), isNull(subjects.deletedAt));
const select = (tx: Tx) =>
  tx.select({ q: quizzes, subject: shownSubject(quizzes), last: lastAttempt }).from(quizzes).leftJoin(subjects, eq(subjects.id, quizzes.subjectId));

async function getRow(tx: Tx, id: string) {
  const [r] = await select(tx).where(and(eq(quizzes.id, id), visible));
  if (!r) throw notFound();
  return r;
}

export async function list(userId: string, q: Record<string, string | undefined>) {
  const v = check(q);
  const subjectId = v.uuidOpt("subject_id");
  v.done();
  return withUser(userId, async (tx) => {
    if (subjectId) await assertSubject(tx, subjectId, false);
    // shortcut: sin paginación (pocos quizzes por usuario); agregar cursor si pasan de cientos.
    const rows = await select(tx)
      .where(and(visible, subjectId ? ofSubject(quizzes, subjectId) : undefined))
      .orderBy(desc(quizzes.createdAt), desc(quizzes.id))
      .limit(200);
    return { items: rows.map((r) => summary(r.q, r.subject, r.last)), next_cursor: null };
  });
}

export function get(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const r = await getRow(tx, id);
    return toQuiz(r.q, r.subject, r.last);
  });
}

export async function create(userId: string, body: unknown): Promise<{ quiz: Quiz; created: boolean }> {
  const v = check(body);
  const id = v.uuid("id");
  const title = v.str("title", 1, 300);
  const src = { subjectId: v.uuidOrNull("subject_id") ?? null, highlightId: v.uuidOrNull("highlight_id") ?? null, pageId: v.uuidOrNull("page_id") ?? null };
  v.done();
  const questions = parseQuestions((body as Record<string, unknown>).questions);
  return withUser(userId, async (tx) => {
    const subjectId = await resolveSubject(tx, src);
    const values = { id, userId, subjectId, title, highlightId: src.highlightId, pageId: src.pageId, questions };
    const [row] = await tx.insert(quizzes).values(values).onConflictDoNothing({ target: quizzes.id }).returning({ id: quizzes.id });
    if (!row) {
      const [prev] = await tx.select().from(quizzes).where(eq(quizzes.id, id));
      const same =
        prev &&
        !prev.deletedAt &&
        prev.title === title &&
        prev.subjectId === subjectId &&
        prev.highlightId === (src.highlightId?.toLowerCase() ?? null) &&
        prev.pageId === (src.pageId?.toLowerCase() ?? null) &&
        isDeepStrictEqual(prev.questions, questions);
      if (!same) throw idConflict();
    }
    const r = await getRow(tx, id);
    return { quiz: toQuiz(r.q, r.subject, r.last), created: !!row };
  });
}

export function remove(userId: string, id: string) {
  return withUser(userId, async (tx) => {
    const [row] = await tx.update(quizzes).set({ deletedAt: sql`now()` }).where(and(eq(quizzes.id, id), isNull(quizzes.deletedAt))).returning({ id: quizzes.id });
    if (!row) throw notFound();
  });
}

/** Un intento: una respuesta (0 a 3) por pregunta. El puntaje se calcula aquí, no lo manda el cliente. Idempotente por id. */
export async function attempt(userId: string, quizId: string, body: unknown): Promise<AttemptResult & { created: boolean }> {
  const v = check(body);
  const id = v.uuid("id");
  const answers = v.arrayOpt("answers");
  v.done();
  if (!answers) throw invalid({ answers: "debe ser una lista" });
  return withUser(userId, async (tx) => {
    const { q } = await getRow(tx, quizId);
    const questions = q.questions as QuizQuestion[];
    if (answers.length !== questions.length || !answers.every((a) => Number.isInteger(a) && (a as number) >= 0 && (a as number) <= 3))
      throw invalid({ answers: `una respuesta de 0 a 3 por cada una de las ${questions.length} preguntas` });
    const correct = questions.map((x) => x.answer);
    const score = correct.filter((c, i) => answers[i] === c).length;
    const [row] = await tx
      .insert(quizAttempts)
      .values({ id, userId, quizId, answers, score, total: questions.length })
      .onConflictDoNothing({ target: quizAttempts.id })
      .returning();
    const saved = row ?? (await tx.select().from(quizAttempts).where(eq(quizAttempts.id, id)))[0];
    if (!row && (!saved || saved.quizId !== quizId.toLowerCase() || !isDeepStrictEqual(saved.answers, answers))) throw idConflict();
    const a = { id: saved.id, quiz_id: saved.quizId, answers: saved.answers as number[], score: saved.score, total: saved.total, created_at: iso(saved.createdAt) };
    return { attempt: a, score: a.score, total: a.total, correct, created: !!row };
  });
}
