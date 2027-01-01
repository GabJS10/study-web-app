import { describe, expect, it } from "vitest";
import { advance, pause, remaining, resume, skip, start, stop, type Durations } from "./pomodoro";

const d: Durations = { focus_minutes: 25, short_break_minutes: 5, long_break_minutes: 15, cycles_before_long: 4 };
const ctx = { subject_id: "s1", page_id: "p1" };
const M = 60_000;
let n = 0;
const id = () => `id${++n}`;

describe("pomodoro", () => {
  it("enfoque → descanso corto, y al cuarto enfoque → descanso largo; después vuelve al ciclo 1", () => {
    let s = start(d, 0, id(), ctx);
    const fases: string[] = [s.phase];
    let t = 0;
    for (let i = 0; i < 9; i++) {
      t = s.endsAt;
      const r = advance(s, d, t, ctx);
      expect(r.finished).toMatchObject({ phase: s.phase, completed: true });
      s = r.state;
      fases.push(`${s.phase}${s.phase === "focus" ? s.cycle : ""}`);
    }
    expect(fases).toEqual([
      "focus", "short_break", "focus2", "short_break", "focus3", "short_break", "focus4", "long_break", "focus1", "short_break",
    ]);
  });

  it("la sesión lleva el libro abierto al empezar la fase; una guardada sin él sigue valiendo", () => {
    const s = start(d, 0, id(), { ...ctx, reading_id: "l1" });
    const r = advance(s, d, 25 * M, { ...ctx, reading_id: "l2" });
    expect(r.finished).toMatchObject({ reading_id: "l1" });
    expect(stop(r.state, 26 * M)).toMatchObject({ reading_id: "l2" });
    expect(stop(start(d, 0, id(), ctx), M)).toMatchObject({ reading_id: null });
  });

  it("antes de la hora de fin no cambia ni registra nada", () => {
    const s = start(d, 0, id(), ctx);
    expect(advance(s, d, 25 * M - 1, ctx)).toEqual({ state: s, finished: null });
    expect(remaining(s, 10 * M)).toBe(15 * M);
  });

  it("pausa y reanudación: la hora de fin se corre lo que duró la pausa", () => {
    let s = start(d, 0, id(), ctx);
    s = pause(s, 10 * M);
    expect(remaining(s, 50 * M)).toBe(15 * M); // pausado, el tiempo no corre
    expect(advance(s, d, 60 * M, ctx).finished).toBeNull(); // pausado no vence
    s = resume(s, 13 * M);
    expect(s.endsAt).toBe(28 * M);
    expect(remaining(s, 20 * M)).toBe(8 * M);
  });

  it("recargar con una fase ya vencida: una sola transición y la sesión se registra una sola vez", () => {
    const s = start(d, 0, id(), ctx);
    const r = advance(s, d, 3 * 60 * M, ctx); // volvió 3 h después
    expect(r.finished).toMatchObject({ id: s.id, phase: "focus", completed: true, ended_at: new Date(25 * M).toISOString() });
    expect(r.state.phase).toBe("short_break");
    expect(r.state.startedAt).toBe(3 * 60 * M); // el descanso empieza ahora, no hace 2 h
    // Repetir el cálculo con el estado nuevo no vuelve a registrar.
    expect(advance(r.state, d, 3 * 60 * M + 1000, ctx).finished).toBeNull();
  });

  it("cambiar los ajustes a mitad de fase no altera la fase actual; aplica a la siguiente", () => {
    const s = start(d, 0, id(), ctx);
    const d2 = { ...d, focus_minutes: 50, short_break_minutes: 10 };
    expect(advance(s, d2, 24 * M, ctx).state).toBe(s);
    const r = advance(s, d2, 25 * M, ctx);
    expect(r.state.endsAt - r.state.startedAt).toBe(10 * M);
  });

  it("saltar registra la fase como no completada; detener registra lo hecho", () => {
    const s = start(d, 0, id(), ctx);
    const r = skip(s, d, 5 * M, ctx);
    expect(r.finished).toMatchObject({ completed: false, ended_at: new Date(5 * M).toISOString(), subject_id: "s1", page_id: "p1" });
    expect(r.state.phase).toBe("short_break");
    expect(stop(r.state, 7 * M)).toMatchObject({ phase: "short_break", completed: false });
    expect(stop(start(d, 0, id(), ctx), 0)).toBeNull(); // no duró nada
  });
});
