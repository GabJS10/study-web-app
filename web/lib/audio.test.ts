import { describe, expect, it } from "vitest";
import type { Sound } from "./api-types";
import { noise, SoundEngine } from "./audio";

// Semilla fija para que la prueba sea reproducible.
function seeded(seed = 1) {
  return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
}

describe("ruido generado", () => {
  for (const kind of ["white", "brown"] as const)
    it(`${kind}: dura lo pedido, no es silencio, sin NaN y sin salto en el empalme`, () => {
      const sr = 8000;
      const d = noise(kind, sr, 4, seeded());
      expect(d.length).toBe(4 * sr);
      expect(d.every(Number.isFinite)).toBe(true);
      const rms = Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length);
      expect(rms).toBeGreaterThan(0.01);
      expect(Math.max(...d.map(Math.abs))).toBeLessThanOrEqual(1);
      // El salto entre el último y el primer sample no es mayor que el salto típico entre vecinos.
      const steps = d.slice(1).map((x, i) => Math.abs(x - d[i])).sort((a, b) => a - b);
      expect(Math.abs(d[0] - d[d.length - 1])).toBeLessThanOrEqual(steps[Math.floor(steps.length * 0.999)]);
    });
});

// AudioContext mínimo de mentira: solo lo que usa SoundEngine.
function fakeContext() {
  const node = () => ({ connect: (x: unknown) => x, disconnect() {} });
  return {
    state: "running",
    sampleRate: 8000,
    currentTime: 0,
    destination: {},
    resume: async () => {},
    createBuffer: (_c: number, length: number) => ({ length, copyToChannel() {} }),
    decodeAudioData: async () => ({ length: 1 }),
    createGain: () => ({ ...node(), gain: { value: 1, setTargetAtTime(v: number) { this.value = v; } } }),
    createBufferSource: () => ({ ...node(), loop: false, buffer: null, start() {}, stop() {} }),
  } as unknown as AudioContext;
}

const sounds: Sound[] = [
  { id: "brown", name: "Ruido marrón", kind: "generated" },
  { id: "rain", name: "Lluvia", kind: "file", url: "/sounds/rain.m4a" },
];

describe("SoundEngine", () => {
  it("cada fuente activa se repite con loop, con su volumen; silencio en descansos baja a 0", async () => {
    globalThis.fetch = (async () => ({ arrayBuffer: async () => new ArrayBuffer(8) })) as unknown as typeof fetch;
    const e = new SoundEngine(fakeContext);
    await e.apply([{ sound_id: "brown", volume: 0.4 }, { sound_id: "rain", volume: 0.7 }], sounds, false);
    expect(e.active()).toEqual([
      { id: "brown", loop: true, volume: 0.4 },
      { id: "rain", loop: true, volume: 0.7 },
    ]);
    await e.apply([{ sound_id: "brown", volume: 0.4 }, { sound_id: "rain", volume: 0.7 }], sounds, true);
    expect(e.active().map((v) => v.volume)).toEqual([0, 0]);
    await e.apply([{ sound_id: "rain", volume: 0.5 }], sounds, false);
    expect(e.active()).toEqual([{ id: "rain", loop: true, volume: 0.5 }]);
    e.stopAll();
    expect(e.active()).toEqual([]);
  });
});
