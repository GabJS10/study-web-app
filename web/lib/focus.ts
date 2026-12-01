// Servicio del pomodoro (fase 1b, 00.2): ajustes, sonidos, sesiones terminadas y estadísticas.
import { isDeepStrictEqual } from "node:util";
import { and, asc, eq, sql } from "drizzle-orm";
import { focusSessions, focusSettings, pages, sounds, subjects } from "../db/schema";
import type { CreateFocusSession, FocusPhase, FocusSettings, FocusStats, Sound, SoundMixEntry } from "./api-types";
import { withUser } from "./db";
import { ApiErr, check, invalid, notFound } from "./http";

const DEFAULTS: FocusSettings = {
  focus_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
  cycles_before_long: 4,
  sound_mix: [],
  mute_on_breaks: false,
};
const PHASES: readonly FocusPhase[] = ["focus", "short_break", "long_break"];
const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/; // hasta milisegundos
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const CLOCK_SKEW_MS = 5 * 60_000; // tolerancia entre el reloj del dispositivo y el del servidor
const MAX_SESSION_MS = 12 * 3600_000;

export function getSettings(userId: string): Promise<FocusSettings> {
  return withUser(userId, async (tx) => {
    const [r] = await tx.select().from(focusSettings);
    if (!r) return DEFAULTS;
    return {
      focus_minutes: r.focusMinutes,
      short_break_minutes: r.shortBreakMinutes,
      long_break_minutes: r.longBreakMinutes,
      cycles_before_long: r.cyclesBeforeLong,
      sound_mix: r.soundMix as SoundMixEntry[],
      mute_on_breaks: r.muteOnBreaks,
    };
  });
}

export async function putSettings(userId: string, body: unknown): Promise<FocusSettings> {
  const v = check(body);
  const s: FocusSettings = {
    focus_minutes: v.int("focus_minutes", 1, 180),
    short_break_minutes: v.int("short_break_minutes", 1, 60),
    long_break_minutes: v.int("long_break_minutes", 1, 120),
    cycles_before_long: v.int("cycles_before_long", 1, 12),
    sound_mix: (body as Record<string, unknown> | null)?.sound_mix as SoundMixEntry[],
    mute_on_breaks: v.bool("mute_on_breaks"),
  };
  return withUser(userId, async (tx) => {
    const ids = (await tx.select({ id: sounds.id }).from(sounds)).map((r) => r.id);
    const mixError = soundMixError(s.sound_mix, ids);
    try {
      v.done();
    } catch (e) {
      if (mixError && e instanceof ApiErr) (e.details!.fields as Record<string, string>).sound_mix = mixError;
      throw e;
    }
    if (mixError) throw invalid({ sound_mix: mixError });
    const sound_mix = s.sound_mix.map(({ sound_id, volume }) => ({ sound_id, volume })); // sin claves extra
    const values = {
      focusMinutes: s.focus_minutes,
      shortBreakMinutes: s.short_break_minutes,
      longBreakMinutes: s.long_break_minutes,
      cyclesBeforeLong: s.cycles_before_long,
      soundMix: sound_mix,
      muteOnBreaks: s.mute_on_breaks,
    };
    await tx.insert(focusSettings).values({ userId, ...values }).onConflictDoUpdate({ target: focusSettings.userId, set: values });
    return { ...s, sound_mix };
  });
}

function soundMixError(mix: unknown, ids: string[]): string | null {
  if (!Array.isArray(mix) || mix.length > ids.length) return `lista de hasta ${ids.length} sonidos`;
  const seen = new Set<unknown>();
  for (const e of mix) {
    const ok =
      e && typeof e === "object" &&
      ids.includes((e as SoundMixEntry).sound_id) &&
      !seen.has((e as SoundMixEntry).sound_id) &&
      typeof (e as SoundMixEntry).volume === "number" &&
      (e as SoundMixEntry).volume >= 0 && (e as SoundMixEntry).volume <= 1;
    if (!ok) return "cada sonido debe existir, no repetirse y tener volumen entre 0 y 1";
    seen.add((e as SoundMixEntry).sound_id);
  }
  return null;
}

export function listSounds(userId: string): Promise<Sound[]> {
  return withUser(userId, async (tx) =>
    (await tx.select().from(sounds).orderBy(asc(sounds.sortOrder))).map((r) => ({
      id: r.id as Sound["id"],
      name: r.name,
      kind: r.kind,
      ...(r.kind === "file" && r.s3Key && { url: `/${r.s3Key}` }),
    })),
  );
}

export async function createSession(userId: string, body: unknown): Promise<{ created: boolean }> {
  const v = check(body);
  const input: CreateFocusSession = {
    id: v.uuid("id"),
    phase: v.oneOf("phase", PHASES),
    started_at: (body as Record<string, unknown> | null)?.started_at as string,
    ended_at: (body as Record<string, unknown> | null)?.ended_at as string,
    completed: v.bool("completed"),
    subject_id: v.uuidOrNull("subject_id") ?? null,
    page_id: v.uuidOrNull("page_id") ?? null,
  };
  // El cliente manda su hora (client_now): si su reloj va adelantado o atrasado, se corrige la sesión.
  const rawNow = (body as Record<string, unknown> | null)?.client_now;
  const clientNow = rawNow === undefined ? null : timestamp(rawNow);
  const skew = clientNow === null ? 0 : Date.now() - clientNow;
  const shift = (x: number | null) => (x === null ? null : x + skew);
  const start = shift(timestamp(input.started_at));
  const end = shift(timestamp(input.ended_at));
  const timeErrors: Record<string, string> = {};
  if (rawNow !== undefined && clientNow === null) timeErrors.client_now = "fecha ISO 8601 con hora y zona";
  if (start === null) timeErrors.started_at = "fecha ISO 8601 con hora y zona";
  if (end === null) timeErrors.ended_at = "fecha ISO 8601 con hora y zona";
  else if (start !== null && end <= start) timeErrors.ended_at = "debe ser posterior a started_at";
  else if (end > Date.now() + CLOCK_SKEW_MS) timeErrors.ended_at = "no puede estar en el futuro";
  else if (start !== null && end - start > MAX_SESSION_MS) timeErrors.ended_at = "una sesión dura como máximo 12 horas";
  try {
    v.done();
  } catch (e) {
    if (e instanceof ApiErr) Object.assign(e.details!.fields as object, timeErrors);
    throw e;
  }
  if (Object.keys(timeErrors).length) throw invalid(timeErrors);

  return withUser(userId, async (tx) => {
    // RLS esconde lo ajeno: si no se ve, es 404.
    // Lo ajeno no se ve (404). Lo propio que se mandó a la papelera durante la fase no anula la sesión: se guarda sin él.
    if (input.page_id) {
      const [p] = await tx.select({ subjectId: pages.subjectId, deletedAt: pages.deletedAt }).from(pages).where(eq(pages.id, input.page_id));
      if (!p) throw notFound();
      if (input.subject_id && p.subjectId !== input.subject_id) throw invalid({ page_id: "la página no es de esa materia" });
      if (p.deletedAt) input.page_id = null;
    }
    if (input.subject_id) {
      const [s] = await tx.select({ deletedAt: subjects.deletedAt }).from(subjects).where(eq(subjects.id, input.subject_id));
      if (!s) throw notFound();
      if (s.deletedAt) input.subject_id = null;
    }
    const values = {
      id: input.id,
      userId,
      phase: input.phase,
      startedAt: new Date(start!).toISOString(),
      endedAt: new Date(end!).toISOString(),
      completed: input.completed,
      subjectId: input.subject_id ?? null,
      pageId: input.page_id ?? null,
    };
    const [row] = await tx.insert(focusSessions).values(values).onConflictDoNothing({ target: focusSessions.id }).returning({ id: focusSessions.id });
    if (row) return { created: true };
    // Reintento: mismo id, nuestro, con los mismos datos.
    const [prev] = await tx.select().from(focusSessions).where(eq(focusSessions.id, input.id));
    // Con client_now la corrección varía unos ms entre reintentos: se toleran 60 s.
    const near = (a: string, b: number) => Math.abs(Date.parse(a) - b) <= (clientNow === null ? 0 : 60_000);
    const same =
      prev &&
      near(prev.startedAt, start!) &&
      near(prev.endedAt, end!) &&
      isDeepStrictEqual([prev.phase, prev.completed, prev.subjectId, prev.pageId], [values.phase, values.completed, values.subjectId, values.pageId]);
    if (!same) throw new ApiErr(409, "id_conflict", "Ese ID ya existe con otros datos.");
    return { created: false };
  });
}

/** Milisegundos de una fecha ISO 8601 con hora y zona; null si no lo es. */
function timestamp(s: unknown): number | null {
  const m = typeof s === "string" ? ISO.exec(s) : null;
  if (!m || !realDate(m[1], m[2], m[3]) || +m[4] > 23 || +m[5] > 59 || +m[6] > 59) return null;
  const t = Date.parse(s as string);
  return Number.isNaN(t) ? null : t;
}

/** Año 1–9999 (Postgres no tiene año 0) y día que existe en ese mes (rechaza el 30 de febrero). */
function realDate(y: string, mo: string, d: string) {
  const dt = new Date(Date.UTC(+y, +mo - 1, +d));
  return +y >= 1 && dt.getUTCFullYear() === +y && dt.getUTCMonth() === +mo - 1 && dt.getUTCDate() === +d;
}

/** "YYYY-MM-DD" válido (rechaza 2026-02-30); devuelve los ms UTC de ese día. */
function day(s: unknown): number | null {
  const m = typeof s === "string" ? DAY.exec(s) : null;
  return m && realDate(m[1], m[2], m[3]) ? Date.parse(`${s}T00:00:00Z`) : null;
}

/** Minutos de enfoque por día (en la zona `tz`) y por materia, entre `from` y `to` incluidos.
 * shortcut: una sesión que cruza la medianoche cuenta entera en el día en que empezó; partirla si hace falta en la página Hoy. */
export async function stats(userId: string, q: { from?: unknown; to?: unknown; tz?: unknown }): Promise<FocusStats> {
  const fields: Record<string, string> = {};
  const from = day(q.from);
  const to = day(q.to);
  const tz = q.tz === undefined || q.tz === null || q.tz === "" ? "UTC" : q.tz;
  if (from === null) fields.from = "fecha YYYY-MM-DD";
  if (to === null) fields.to = "fecha YYYY-MM-DD";
  else if (from !== null && to < from) fields.to = "debe ser igual o posterior a from";
  else if (from !== null && (to - from) / 86_400_000 + 1 > 366) fields.to = "el rango es de 366 días como máximo";
  if (typeof tz !== "string") fields.tz = "zona horaria IANA, p. ej. America/Bogota";
  if (Object.keys(fields).length) throw invalid(fields);

  return withUser(userId, async (tx) => {
    // La zona la interpreta Postgres: se valida contra sus nombres (Intl acepta "+05:00" y Postgres le invierte el signo).
    const { rows } = await tx.execute(sql`select 1 from pg_timezone_names where name = ${tz} and name !~ '^[+-]'`);
    if (!rows.length) throw invalid({ tz: "zona horaria IANA, p. ej. America/Bogota" });
    const localDay = sql`(${focusSessions.startedAt} AT TIME ZONE ${tz})::date`;
    const minutes = sql<number>`round(sum(extract(epoch from ${focusSessions.endedAt} - ${focusSessions.startedAt})) / 60)::int`;
    const where = and(
      eq(focusSessions.phase, "focus"),
      sql`${localDay} BETWEEN ${q.from}::date AND ${q.to}::date`,
    );
    const byDay = await tx
      .select({ date: sql<string>`to_char(${localDay}, 'YYYY-MM-DD')`, focus_minutes: minutes })
      .from(focusSessions)
      .where(where)
      .groupBy(sql`1`) // por posición: con parámetros, Postgres no ve iguales dos copias de la expresión
      .orderBy(sql`1`);
    // Una materia en la papelera cuenta junto a las sesiones sin materia.
    const subjectOrNull = sql<string | null>`case when ${subjects.deletedAt} is null then ${focusSessions.subjectId} end`;
    const bySubject = await tx
      .select({ subject_id: subjectOrNull, focus_minutes: minutes })
      .from(focusSessions)
      .leftJoin(subjects, eq(subjects.id, focusSessions.subjectId))
      .where(where)
      .groupBy(sql`1`)
      .orderBy(sql`1`);
    return { by_day: byDay, by_subject: bySubject };
  });
}
