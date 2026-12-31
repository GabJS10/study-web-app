// Dominio por tema (fase 7, docs/plan-fase7.md): se calcula con datos, no lo opina el modelo. Un tema es la página o el
// documento de origen de las tarjetas y los quizzes. Un intento es un repaso («Otra vez» = fallo) o una pregunta de quiz.
import { sql } from "drizzle-orm";
import type { TopicMastery } from "./api-types";
import { type Tx, withUser } from "./db";
import { check } from "./http";
import { firstSubject, inSubject, readingOfDocument } from "./salas";
import { assertSubject } from "./tasks";

const WINDOW_DAYS = 30;
const WEAK_MIN_ATTEMPTS = 4;
const WEAK_ACCURACY = 0.7;
export const isWeak = (t: TopicMastery) => t.attempts >= WEAK_MIN_ATTEMPTS && t.accuracy < WEAK_ACCURACY;

type Row = { type: "page" | "document"; id: string; title: string; subject_id: string | null; correct: number; attempts: number; last_at: string };

/** Temas con intentos en los últimos 30 días, del peor al mejor. Sin los que están en la papelera; sus
 * intentos se conservan y vuelven a contar si se restauran. Las tarjetas y quizzes borrados no cuentan. */
export async function topics(tx: Tx, now: Date, subjectId?: string): Promise<TopicMastery[]> {
  const reading = sql`coalesce(p.reading_id, ${readingOfDocument(sql`d.id`)})`;
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  const { rows } = await tx.execute<Row>(sql`
    with ev as (
      select f.page_id, h.document_id, (r.rating > 1)::int as correct, 1 as attempts, r.reviewed_at as at
      from flashcard_reviews r
      join flashcards f on f.id = r.flashcard_id and f.deleted_at is null
      left join highlights h on h.id = f.highlight_id
      where r.reviewed_at >= ${since}
      union all
      select q.page_id, h.document_id, a.score, a.total, a.created_at
      from quiz_attempts a
      join quizzes q on q.id = a.quiz_id and q.deleted_at is null
      left join highlights h on h.id = q.highlight_id
      where a.created_at >= ${since}
    ), agg as (
      select page_id, document_id, sum(correct)::int as correct, sum(attempts)::int as attempts, max(at) as last_at
      from ev where page_id is not null or document_id is not null
      group by page_id, document_id
    )
    select case when agg.page_id is not null then 'page' else 'document' end as type,
           coalesce(p.id, d.id) as id, coalesce(nullif(p.title, ''), d.title, 'Sin título') as title,
           coalesce(p.subject_id, ${firstSubject(reading)}) as subject_id, agg.correct, agg.attempts, agg.last_at
    from agg
    left join pages p on p.id = agg.page_id
    left join documents d on d.id = agg.document_id and agg.page_id is null
    where coalesce(p.deleted_at, d.deleted_at) is null
      ${subjectId ? sql`and (p.subject_id = ${subjectId} or ${inSubject(reading, subjectId)})` : sql``}
    order by agg.correct::float / agg.attempts, agg.attempts desc, 2`);
  return rows.map((r) => ({
    source: { type: r.type, id: r.id, title: r.title },
    subject_id: r.subject_id,
    correct: r.correct,
    attempts: r.attempts,
    accuracy: r.correct / r.attempts,
    last_at: new Date(r.last_at).toISOString(),
  }));
}

export async function list(userId: string, q: Record<string, string | undefined>, now = new Date()) {
  const v = check(q);
  const subjectId = v.uuidOpt("subject_id");
  v.done();
  return withUser(userId, async (tx) => {
    await assertSubject(tx, subjectId, false);
    return { items: await topics(tx, now, subjectId) };
  });
}
