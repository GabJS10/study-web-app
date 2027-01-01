// Lógica pura de la sesión de lectura (un pomodoro, fase 1b). Sin React ni Date.now(): la hora llega como parámetro (ms).
// El tiempo se calcula con la hora de fin, así no se desvía si la pestaña duerme.
import { v5 } from "uuid";
import type { CreateFocusSession, FocusPhase, FocusSettings, Id } from "./api-types";

export type Durations = Pick<FocusSettings, "focus_minutes" | "short_break_minutes" | "long_break_minutes" | "cycles_before_long">;

export type PomoState = {
  id: Id; // id de la sesión de esta fase (se registra con él: idempotente)
  phase: FocusPhase;
  cycle: number; // nº del enfoque actual dentro de la serie, 1..cycles_before_long
  startedAt: number;
  endsAt: number;
  pausedAt: number | null;
  subject_id: Id | null;
  page_id: Id | null;
  reading_id?: Id | null; // falta en lo guardado antes de ligar la sesión al libro
};

export type Context = { subject_id: Id | null; page_id: Id | null; reading_id?: Id | null; document_id?: Id };

const MIN = 60_000;
// Espacio fijo para derivar el id de la fase siguiente: dos pestañas con el mismo estado llegan al mismo id.
const NEXT_NS = "6f1c2a4e-5d1b-4c8e-9a43-0b7e2f6d9c51";

export function phaseMs(phase: FocusPhase, d: Durations) {
  const m = phase === "focus" ? d.focus_minutes : phase === "short_break" ? d.short_break_minutes : d.long_break_minutes;
  return m * MIN;
}

export function start(d: Durations, now: number, id: Id, ctx: Context): PomoState {
  return { id, phase: "focus", cycle: 1, startedAt: now, endsAt: now + phaseMs("focus", d), pausedAt: null, ...ctx };
}

export function remaining(s: PomoState, now: number) {
  return Math.max(0, s.endsAt - (s.pausedAt ?? now));
}

export const pause = (s: PomoState, now: number): PomoState => (s.pausedAt === null ? { ...s, pausedAt: now } : s);

export const resume = (s: PomoState, now: number): PomoState =>
  // Se corren inicio y fin: la pausa no cuenta como tiempo de la fase.
  s.pausedAt === null ? s : { ...s, startedAt: s.startedAt + (now - s.pausedAt), endsAt: s.endsAt + (now - s.pausedAt), pausedAt: null };

function session(s: PomoState, endedAt: number, completed: boolean): CreateFocusSession {
  return {
    id: s.id,
    phase: s.phase,
    started_at: new Date(s.startedAt).toISOString(),
    ended_at: new Date(endedAt).toISOString(),
    completed,
    subject_id: s.subject_id,
    page_id: s.page_id,
    reading_id: s.reading_id ?? null,
  };
}

/** La fase que sigue, empezando en `at`. */
function nextPhase(s: PomoState, d: Durations, at: number, ctx: Context): PomoState {
  const cycles = Math.max(1, d.cycles_before_long);
  let phase: FocusPhase;
  let cycle = s.cycle;
  if (s.phase === "focus") phase = s.cycle >= cycles ? "long_break" : "short_break";
  else {
    phase = "focus";
    cycle = s.phase === "long_break" ? 1 : s.cycle + 1;
  }
  // shortcut: id UUIDv5 (no v7) para que sea determinista; la API acepta cualquier UUID.
  const id = v5(`${s.id}:siguiente`, NEXT_NS);
  return { id, phase, cycle, startedAt: at, endsAt: at + phaseMs(phase, d), pausedAt: null, ...ctx };
}

/**
 * Si la fase terminó, la registra (una sola vez) y pasa a la siguiente, que empieza `now`.
 * Al recargar con una fase vencida hace una sola transición: no inventa sesiones mientras no estabas.
 */
export function advance(s: PomoState, d: Durations, now: number, ctx: Context): { state: PomoState; finished: CreateFocusSession | null } {
  if (s.pausedAt !== null || now < s.endsAt) return { state: s, finished: null };
  return { state: nextPhase(s, d, now, ctx), finished: session(s, s.endsAt, true) };
}

/** Saltar: registra la fase como no completada y pasa a la siguiente. */
export function skip(s: PomoState, d: Durations, now: number, ctx: Context) {
  const end = Math.min(s.pausedAt ?? now, s.endsAt);
  return { state: nextPhase(s, d, now, ctx), finished: end > s.startedAt ? session(s, end, false) : null };
}

/** Detener: registra lo hecho (si duró algo) y no deja estado. */
export function stop(s: PomoState, now: number): CreateFocusSession | null {
  const end = Math.min(s.pausedAt ?? now, s.endsAt);
  return end > s.startedAt ? session(s, end, end >= s.endsAt) : null;
}
