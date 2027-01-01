// Datos de Inicio: páginas leídas hoy y racha. Se calcula en cada visita, sin caché, con withUser() (RLS): solo ve datos del
// usuario. También las tareas y los exámenes próximos, que usa el servidor MCP.
import { and, asc, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { tasks } from "../db/schema";
import type { Today } from "./api-types";
import { type Tx, withUser } from "./db";
import { assertTimeZone } from "./http";
import { toTask } from "./tasks";

const STREAK_MAX_DAYS = 400; // shortcut: la racha cuenta como mucho 400 días; leer más atrás si alguien llega

/** Día "YYYY-MM-DD" más `n` días. */
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Fecha "YYYY-MM-DD" y hora "HH:MM" locales de `now` en `tz`. */
export async function localNow(tx: Tx, now: Date, tz: string) {
  const local = sql`(${now.toISOString()}::timestamptz at time zone ${tz})`;
  return (await tx.execute<{ date: string; time: string }>(sql`select to_char(${local}, 'YYYY-MM-DD') as date, to_char(${local}, 'HH24:MI') as time`)).rows[0];
}

/** Tareas y exámenes no hechos con fecha: vencidos (antes de hoy, u hoy con una hora que ya pasó) y próximos, hasta
 * `taskDays` días las tareas y `examDays` los exámenes, por fecha. Lo usa el servidor MCP (proximos_examenes). */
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
    const { date } = await localNow(tx, now, tz);

    // Medianoche local a medianoche local (no «+ 1 day»: un día con cambio de hora no dura 24 h en `tz`).
    const [from, to] = [sql`${date}::date::timestamp at time zone ${tz}`, sql`(${date}::date + 1)::timestamp at time zone ${tz}`];
    // El total del día es de todos los libros vivos, también los que se terminaron hoy.
    const [{ pages_today }] = (
      await tx.execute<{ pages_today: number }>(sql`
        select coalesce(sum(greatest(n, 0)), 0)::int as pages_today from (
          select sum(l.pages) as n from reading_log l join readings r on r.id = l.reading_id and r.deleted_at is null
          where l.created_at >= ${from} and l.created_at < ${to} group by l.reading_id
        ) x`)
    ).rows;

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
    return { pages_today, streak: { days: streak, studied_today } };
  });
}
