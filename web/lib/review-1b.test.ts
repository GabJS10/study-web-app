// Fallos aceptados de la revisión adversarial de la fase 1b (revisores R3 y R4) en lógica pura.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle.
import { describe, expect, it } from "vitest";
import type { Sound } from "./api-types";
import { SoundEngine } from "./audio";
import * as pomo from "./pomodoro";

const MIN = 60_000;
const D: pomo.Durations = { focus_minutes: 25, short_break_minutes: 5, long_break_minutes: 15, cycles_before_long: 4 };
const CTX: pomo.Context = { subject_id: null, page_id: null };
const minutos = (s: { started_at: string; ended_at: string }) => (Date.parse(s.ended_at) - Date.parse(s.started_at)) / MIN;

describe("pomodoro: duración registrada", () => {
  it("[R3-1 / R4-1] una pausa no cuenta como enfoque: 25 min con 10 de pausa se registran como 25", () => {
    let s = pomo.start(D, 0, "a", CTX);
    s = pomo.resume(pomo.pause(s, 5 * MIN), 15 * MIN);
    const { finished } = pomo.advance(s, D, s.endsAt, "b", CTX);
    expect(minutos(finished!)).toBe(25);
  });

  it("[R3-1 / R4-1] una pausa de 13 h no produce una sesión de más de 12 h (que la API rechazaría)", () => {
    let s = pomo.start(D, 0, "a", CTX);
    s = pomo.pause(s, 5 * MIN);
    const fin = pomo.stop(pomo.resume(s, 13 * 60 * MIN), 13 * 60 * MIN + MIN)!;
    expect(minutos(fin)).toBe(6);
  });

  it("[R3-1] saltar la fase tras una pausa registra solo el tiempo estudiado", () => {
    let s = pomo.start(D, 0, "a", CTX);
    s = pomo.resume(pomo.pause(s, 5 * MIN), 20 * MIN);
    const { finished } = pomo.skip(s, D, 22 * MIN, "b", CTX);
    expect(minutos(finished!)).toBe(7);
  });
});

describe("pomodoro: varias pestañas", () => {
  it("[R3-2 / R4-2] dos pestañas que avanzan el mismo estado llegan a la misma fase siguiente (mismo id)", () => {
    const s = pomo.start(D, 0, "fase-1", CTX);
    const pestaña1 = pomo.advance(s, D, s.endsAt, "id-al-azar-1", CTX).state;
    const pestaña2 = pomo.advance(s, D, s.endsAt + 150, "id-al-azar-2", CTX).state;
    // Si los ids difieren, cada pestaña registra la fase siguiente por separado y se duplican los minutos.
    expect(pestaña2.id).toBe(pestaña1.id);
  });
});

// AudioContext de mentira con contador de fuentes en marcha.
function fakeContext(sonando: Set<object>) {
  const node = () => ({ connect: (x: unknown) => x, disconnect() {} });
  return () =>
    ({
      state: "running",
      sampleRate: 8000,
      currentTime: 0,
      destination: {},
      resume: async () => {},
      createBuffer: (_c: number, length: number) => ({ length, copyToChannel() {} }),
      decodeAudioData: async () => ({ length: 1 }),
      createGain: () => ({ ...node(), gain: { value: 1, setTargetAtTime(v: number) { this.value = v; } } }),
      createBufferSource() {
        const src = { ...node(), loop: false, buffer: null, start: () => sonando.add(src), stop: () => sonando.delete(src) };
        return src;
      },
    }) as unknown as AudioContext;
}
const sounds: Sound[] = [{ id: "rain", name: "Lluvia", kind: "file", url: "/sounds/rain.m4a" }];

/** fetch que no responde hasta llamar a soltar(). */
function fetchRetenido() {
  let soltar!: () => void;
  const listo = new Promise<void>((r) => (soltar = r));
  globalThis.fetch = (async () => {
    await listo;
    return { arrayBuffer: async () => new ArrayBuffer(8) };
  }) as unknown as typeof fetch;
  return () => soltar();
}

describe("audio: carreras mientras se descarga un sonido", () => {
  it("[R3-4 / R4-12] Detener durante la descarga: al terminar de cargar no queda nada sonando", async () => {
    const sonando = new Set<object>();
    const soltar = fetchRetenido();
    const e = new SoundEngine(fakeContext(sonando));
    const aplicando = e.apply([{ sound_id: "rain", volume: 0.5 }], sounds, false);
    e.stopAll();
    soltar();
    await aplicando;
    expect(sonando.size).toBe(0);
  });

  it("[R3-4 / R4-12] quitar el sonido de la mezcla durante la descarga: no queda sonando", async () => {
    const sonando = new Set<object>();
    const soltar = fetchRetenido();
    const e = new SoundEngine(fakeContext(sonando));
    const primero = e.apply([{ sound_id: "rain", volume: 0.5 }], sounds, false);
    const segundo = e.apply([], sounds, false);
    soltar();
    await Promise.all([primero, segundo]);
    expect(sonando.size).toBe(0);
  });
});
