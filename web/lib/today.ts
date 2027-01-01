// Página Hoy (fase 7, docs/plan-fase7.md; lecturas en docs/plan-mejoras-3.md): qué repasar, agenda, lecturas, temas débiles, dudas y racha. Se calcula en cada visita,
// sin caché, con withUser() (RLS): solo ve datos del usuario.
import { and, asc, eq, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { documents, readings, tasks } from "../db/schema";
import type { Today } from "./api-types";
import { type Tx, withUser } from "./db";
import { labelsIn } from "./highlights";
import { assertTimeZone } from "./http";
import { isWeak, topics } from "./mastery";
import { columns, toReading } from "./readings";
import { firstSubject, readingOfSource } from "./salas";
import { toTask } from "./tasks";

const TASK_DAYS = 7;
const EXAM_DAYS = 14;
const READING_DAYS = 14;
const STREAK_MAX_DAYS = 400; // shortcut: la racha cuenta como mucho 400 días; leer más atrás si alguien llega

/** Día "YYYY-MM-DD" más `n` días. */
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type SubjectRow = { subject_id: string | null; name: string; due: number; next_exam: Today["review"]["by_subject"][number]["next_exam"] };

/** Fecha "YYYY-MM-DD" y hora "HH:MM" locales de `now` en `tz`. */
export async function localNow(tx: Tx, now: Date, tz: string) {
  const local = sql`(${now.toISOString()}::timestamptz at time zone ${tz})`;
  return (await tx.execute<{ date: string; time: string }>(sql`select to_char(${local}, 'YYYY-MM-DD') as date, to_char(${local}, 'HH24:MI') as time`)).rows[0];
}

/** Tareas y exámenes no hechos con fecha: vencidos (antes de hoy, u hoy con una hora que ya pasó) y próximos, hasta
 * `taskDays` días las tareas y `examDays` los exámenes, por fecha. También lo usa el servidor MCP (proximos_examenes). */
export async function pending(tx: Tx, date: string, time: string, taskDays: number, examDays: number) {
  const rows = await tx
    .select()
    .from(tasks)
    .where(and(isNull(tasks.deletedAt), ne(tasks.status, "done"), isNotNull(tasks.dueDate), lte(tasks.dueDate, addDays(date, Math.max(taskDays, examDays)))))
    .orderBy(asc(tasks.dueDate), sql`${tasks.dueTime} nulls last`, asc(tasks.position));
  const overdue = (d: string, t: string | null) => d < date || (d === date && !!t && t.slice(0, 5) < time);
  return {
    overdue: rows.filter((r) => overdue(r.dueDate!, r.dueTime)).map(toTask),
    upcoming: rows
      .filter((r) => !overdue(r.dueDate!, r.dueTime) && r.dueDate! <= addDays(date, r.kind === "exam" ? examDays : taskDays))
      .map(toTask),
  };
}

export async function get(userId: string, q: Record<string, string | undefined>, now = new Date()): Promise<Today> {
  const tz = await assertTimeZone(q.tz);
  return withUser(userId, async (tx) => {
    const { date, time } = await localNow(tx, now, tz);

    // Repaso: tarjetas que vencen hasta el fin del día local, por materia, con el examen más cercano de los próximos 14 días.
    const bySubject = (
      await tx.execute<SubjectRow>(sql`
        with f as (
          select coalesce(c.subject_id, ${firstSubject(readingOfSource({ highlightId: sql`c.highlight_id`, pageId: sql`c.page_id` }))}) as subject_id
          from flashcards c left join subjects cs on cs.id = c.subject_id
          where c.deleted_at is null and cs.deleted_at is null and c.due < ((${date}::date + 1)::timestamp at time zone ${tz})
        )
        select f.subject_id, coalesce(s.name, 'Sin Sala') as name, count(*)::int as due,
          (select json_build_object('id', t.id, 'title', t.title, 'due_date', t.due_date, 'days_left', t.due_date - ${date}::date)
             from tasks t
            where t.subject_id = f.subject_id and t.kind = 'exam' and t.status <> 'done' and t.deleted_at is null
              and t.due_date between ${date}::date and ${addDays(date, EXAM_DAYS)}::date
            order by t.due_date, t.due_time nulls last limit 1) as next_exam
        from f left join subjects s on s.id = f.subject_id
        group by f.subject_id, s.name`)
    ).rows.sort(
      (a, b) =>
        (a.next_exam?.due_date ?? "9999").localeCompare(b.next_exam?.due_date ?? "9999") || b.due - a.due || a.name.localeCompare(b.name),
    );

    const doing = await tx
      .select()
      .from(tasks)
      .where(and(isNull(tasks.deletedAt), eq(tasks.status, "doing"), isNull(tasks.dueDate)))
      .orderBy(asc(tasks.position));
    const agenda = { ...(await pending(tx, date, time, TASK_DAYS, EXAM_DAYS)), doing: doing.map(toTask) };

    // Lecturas: las que se están leyendo y las por leer con meta cercana, con lo leído hoy (suma de cambios del día local).
    // Medianoche local a medianoche local (no «+ 1 day»: un día con cambio de hora no dura 24 h en `tz`).
    const [from, to] = [sql`${date}::date::timestamp at time zone ${tz}`, sql`(${date}::date + 1)::timestamp at time zone ${tz}`];
    const readingRows = await tx
      .select({
        ...columns,
        today: sql<number>`(select greatest(coalesce(sum(l.pages), 0), 0)::int from reading_log l
          where l.reading_id = readings.id and l.created_at >= ${from} and l.created_at < ${to})`,
      })
      .from(readings)
      .leftJoin(documents, eq(documents.id, readings.documentId))
      .where(
        and(
          isNull(readings.deletedAt),
          sql`(${readings.status} = 'reading' or (${readings.status} = 'to_read' and ${readings.targetDate} <= ${addDays(date, READING_DAYS)}::date))`,
        ),
      )
      .orderBy(sql`${readings.targetDate} nulls last`, asc(readings.position));

    // El total del día es de todos los libros vivos, también los que se terminaron hoy.
    const [{ pages_today }] = (
      await tx.execute<{ pages_today: number }>(sql`
        select coalesce(sum(greatest(n, 0)), 0)::int as pages_today from (
          select sum(l.pages) as n from reading_log l join readings r on r.id = l.reading_id and r.deleted_at is null
          where l.created_at >= ${from} and l.created_at < ${to} group by l.reading_id
        ) x`)
    ).rows;

    const weak_topics = (await topics(tx, now)).filter(isWeak).slice(0, 5);

    // Dudas: subrayados vivos de los colores cuyo significado es «Duda», sin nota viva.
    const labels = await labelsIn(tx);
    const colors = Object.entries(labels).filter(([, l]) => l.trim().toLowerCase() === "duda").map(([c]) => c);
    const doubts = colors.length
      ? (
          await tx.execute<{ document_id: string; title: string; count: number }>(sql`
            select d.id as document_id, d.title, count(*)::int as count
            from highlights h
            join documents d on d.id = h.document_id and d.deleted_at is null
            where h.deleted_at is null and h.color::text in ${colors}
              and not exists (select 1 from notes n where n.highlight_id = h.id and n.deleted_at is null)
            group by d.id, d.title
            order by count desc, d.title`)
        ).rows
      : [];

    // Racha: días locales seguidos con un pomodoro terminado (el día en que terminó), un repaso, un intento de quiz o páginas leídas. Si hoy aún no, cuenta hasta ayer.
    const since = new Date(now.getTime() - STREAK_MAX_DAYS * 86_400_000).toISOString();
    const days = new Set(
      (
        await tx.execute<{ d: string }>(sql`
          select distinct to_char(t at time zone ${tz}, 'YYYY-MM-DD') as d from (
            select ended_at as t from focus_sessions where phase = 'focus' and completed and ended_at >= ${since}
            union all select reviewed_at from flashcard_reviews where reviewed_at >= ${since}
            union all select created_at from quiz_attempts where created_at >= ${since}
          ) x
          union -- leer: algún libro avanzó ese día; corregir la página hacia atrás no cuenta
          select to_char(created_at at time zone ${tz}, 'YYYY-MM-DD') from reading_log where created_at >= ${since}
          group by reading_id, 1 having sum(pages) > 0`)
      ).rows.map((r) => r.d),
    );
    const studied_today = days.has(date);
    let streak = 0;
    for (let d = studied_today ? date : addDays(date, -1); days.has(d); d = addDays(d, -1)) streak++;
    const [{ minutes }] = (
      await tx.execute<{ minutes: number }>(sql`
        select coalesce(round(sum(extract(epoch from least(ended_at, d.e) - greatest(started_at, d.s))) / 60), 0)::int as minutes
        from (select ${date}::date::timestamp at time zone ${tz} as s, (${date}::date + 1)::timestamp at time zone ${tz} as e) d
        join focus_sessions on started_at < d.e and ended_at > d.s -- solo la parte de cada sesión que cae en el día local
        where phase = 'focus' and completed`)
    ).rows;

    return {
      date,
      review: { due_total: bySubject.reduce((n, r) => n + r.due, 0), by_subject: bySubject },
      agenda,
      readings: readingRows.map((x) => ({ ...toReading(x), pages_today: x.today, document_available: x.r.documentId !== null })),
      pages_today,
      weak_topics,
      doubts,
      streak: { days: streak, studied_today, focus_minutes_today: minutes },
    };
  });
}
