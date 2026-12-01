// Audio del pomodoro (fase 1b): un AudioContext y un GainNode por sonido.
// Todo se repite con AudioBufferSourceNode.loop sobre audio ya decodificado: <audio loop> deja un silencio al reiniciar.
import type { Sound, SoundId, SoundMixEntry } from "./api-types";

const FADE_S = 0.25; // fundido en el empalme del ruido generado

/**
 * Ruido en bucle: genera `seconds` + un tramo extra y funde ese tramo con el inicio,
 * así el último sample empalma con el primero sin clic.
 */
export function noise(kind: "white" | "brown", sampleRate: number, seconds = 4, rand = Math.random): Float32Array<ArrayBuffer> {
  const n = Math.round(sampleRate * seconds);
  const f = Math.round(sampleRate * FADE_S);
  const raw = new Float32Array(n + f);
  let last = 0;
  for (let i = 0; i < raw.length; i++) {
    const w = rand() * 2 - 1;
    if (kind === "white") raw[i] = w * 0.5;
    else {
      last = (last + 0.02 * w) / 1.02; // ruido marrón: blanco integrado con fuga
      raw[i] = last * 3.5;
    }
  }
  const out = new Float32Array(raw.subarray(0, n));
  for (let i = 0; i < f; i++) {
    const t = i / f;
    out[i] = raw[i] * t + raw[n + i] * (1 - t); // out[0] continúa a raw[n-1] = out[n-1]
  }
  return out;
}

type Voice = { gain: GainNode; source: AudioBufferSourceNode };

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private voices = new Map<SoundId, Voice>();
  private gen = 0; // sube con cada apply() y stopAll(); invalida las descargas en curso
  private buffers = new Map<SoundId, Promise<AudioBuffer>>();

  constructor(private makeContext: () => AudioContext = () => new AudioContext()) {}

  private context() {
    this.ctx ??= this.makeContext();
    return this.ctx;
  }

  private buffer(sound: Sound): Promise<AudioBuffer> {
    let b = this.buffers.get(sound.id);
    if (!b) {
      const ctx = this.context();
      b =
        sound.kind === "generated"
          ? Promise.resolve().then(() => {
              const data = noise(sound.id === "brown" ? "brown" : "white", ctx.sampleRate);
              const buf = ctx.createBuffer(1, data.length, ctx.sampleRate);
              buf.copyToChannel(data, 0);
              return buf;
            })
          : fetch(sound.url!).then((r) => r.arrayBuffer()).then((a) => ctx.decodeAudioData(a));
      b.catch(() => this.buffers.delete(sound.id)); // si falla la descarga, se reintenta la próxima vez
      this.buffers.set(sound.id, b);
    }
    return b;
  }

  /** Deja sonando exactamente la mezcla pedida (volumen 0 si `muted`). Llamar tras un gesto del usuario. */
  async apply(mix: SoundMixEntry[], sounds: Sound[], muted: boolean) {
    const gen = ++this.gen;
    const ctx = this.context();
    if (ctx.state === "suspended") await ctx.resume();
    const wanted = new Map(mix.filter((m) => m.volume > 0).map((m) => [m.sound_id, m.volume]));
    for (const [id, v] of this.voices)
      if (!wanted.has(id)) {
        v.source.stop();
        v.gain.disconnect();
        this.voices.delete(id);
      }
    for (const [id, volume] of wanted) {
      const target = muted ? 0 : volume;
      const v = this.voices.get(id);
      if (v) {
        v.gain.gain.setTargetAtTime(target, ctx.currentTime, 0.1);
        continue;
      }
      const sound = sounds.find((s) => s.id === id);
      if (!sound) continue;
      const buffer = await this.buffer(sound);
      // Mientras se descargaba llegó otra mezcla o un stopAll(): manda la llamada más reciente.
      if (gen !== this.gen) return;
      if (this.voices.has(id)) continue;
      const gain = ctx.createGain();
      gain.gain.value = target;
      gain.connect(ctx.destination);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      source.start();
      this.voices.set(id, { gain, source });
    }
  }

  stopAll() {
    this.gen++;
    for (const v of this.voices.values()) {
      v.source.stop();
      v.gain.disconnect();
    }
    this.voices.clear();
  }

  /** Para pruebas: qué suena y si cada fuente se repite con loop. */
  active() {
    return [...this.voices].map(([id, v]) => ({ id, loop: v.source.loop, volume: v.gain.gain.value }));
  }

  /** Tono corto de cambio de fase, generado (sin archivo). */
  chime() {
    const ctx = this.context();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.65);
  }
}
