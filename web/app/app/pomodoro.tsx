"use client";

// Sesión de lectura (un pomodoro): la pastilla en la barra superior de /app (fase 1b). Vive en el layout: sigue corriendo al cambiar de página.
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { v7 } from "uuid";
import { api, ApiRequestError, notifyFocusChanged } from "@/lib/api-client";
import type { CreateFocusSession, FocusPhase, FocusSettings, FocusStats, Sound, SoundId, Subject } from "@/lib/api-types";
import { SoundEngine } from "@/lib/audio";
import * as pomo from "@/lib/pomodoro";
import { CuadroMateria } from "./color-materia";
import { BTN } from "./recordar/recordar";

// Por cuenta: el pomodoro y las sesiones pendientes de una cuenta no pasan a otra en el mismo navegador.
const stateKey = (user: string) => `estudio:${user}:pomodoro`;
const pendingKey = (user: string) => `estudio:${user}:pomodoro:pending`;
const LEGACY_KEYS = ["estudio:pomodoro", "estudio:pomodoro:pending"]; // sin dueño: de antes de separar por cuenta
const CHANNEL = "estudio-pomodoro";
export const PAGE_OPEN = "estudio:page-open";

const DEFAULTS: FocusSettings = {
  focus_minutes: 25,
  short_break_minutes: 5,
  long_break_minutes: 15,
  cycles_before_long: 4,
  sound_mix: [],
  mute_on_breaks: false,
};
const LIMITS = {
  focus_minutes: [1, 180, "Lectura"],
  short_break_minutes: [1, 60, "Descanso corto"],
  long_break_minutes: [1, 120, "Descanso largo"],
  cycles_before_long: [1, 12, "Ciclos antes del largo"],
} as const;
// Rechazos por los datos (no se arreglan reintentando): validación, inexistente, id en conflicto, demasiado grande.
const DISCARD = new Set([400, 404, 409, 413]);
const PHASE: Record<FocusPhase, string> = { focus: "Lectura", short_break: "Descanso corto", long_break: "Descanso largo" };

// Lo abierto, para ligar cada sesión a su Sala, su página y su libro (lo publican PageView y el lector).
// shortcut: cuenta lo abierto al empezar cada fase; si se abre el libro después, esa fase no lo lleva. Cambiarlo si se muestran minutos por libro.
let openPage: pomo.Context = { subject_id: null, page_id: null };
/** Página y materia abiertas ahora (las usa también el asistente como alcance). */
export const openPageContext = () => openPage;
export function notifyPageOpen(ctx: pomo.Context | null) {
  openPage = ctx ?? { subject_id: null, page_id: null };
  window.dispatchEvent(new Event(PAGE_OPEN));
}

function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sin almacenamiento (modo privado): el pomodoro sigue, solo no sobrevive a recargar.
  }
}

const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
// Hora actual para los manejadores de eventos (fuera del componente: no se llama durante el render).
const nowMs = () => Date.now();
const ymd = (d: Date, tz: string) => d.toLocaleDateString("en-CA", { timeZone: tz }); // YYYY-MM-DD

export function Pomodoro({ userId }: { userId: string }) {
  const STATE_KEY = stateKey(userId);
  const PENDING_KEY = pendingKey(userId);
  const [settings, setSettings] = useState<FocusSettings>(DEFAULTS);
  const [loaded, setLoaded] = useState(false); // hasta tener los ajustes del usuario no se inicia ni se avanza de fase
  const [drafts, setDrafts] = useState<Partial<Record<keyof typeof LIMITS, string>>>({});
  const [sounds, setSounds] = useState<Sound[]>([]);
  const [state, setState] = useState<pomo.PomoState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [otherTab, setOtherTab] = useState(false);
  const [notice, setNotice] = useState("");
  const [stats, setStats] = useState<{ data: FocusStats; subjects: Subject[]; today: string } | null>(null);
  const engine = useRef<SoundEngine | null>(null);
  const audioOn = useRef(false); // el navegador solo deja sonar tras un gesto del usuario
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const channel = useRef<BroadcastChannel | null>(null);
  const flushing = useRef(false);

  const sound = () => (engine.current ??= new SoundEngine());
  // Se guarda al cambiar, no en un efecto: un efecto al montar escribiría null antes de leer lo guardado.
  const save = useCallback((s: pomo.PomoState | null) => {
    write(STATE_KEY, s);
    setState(s);
  }, [STATE_KEY]);

  // Sesiones pendientes de registrar: se guardan antes de enviarlas para no perderlas sin conexión.
  const flushPending = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      for (let pending = read<CreateFocusSession[]>(PENDING_KEY, []); pending.length; pending = read(PENDING_KEY, [])) {
        try {
          await api.createFocusSession({ ...pending[0], client_now: new Date().toISOString() });
          notifyFocusChanged();
        } catch (e) {
          // Solo se descarta lo que el servidor rechaza por los datos; lo demás (sin conexión, sesión vencida,
          // límite de peticiones, error del servidor) se reintenta después.
          if (!(e instanceof ApiRequestError) || !DISCARD.has(e.status)) return;
          console.error("Sesión de pomodoro rechazada", e);
        }
        write(PENDING_KEY, read<CreateFocusSession[]>(PENDING_KEY, []).filter((s) => s.id !== pending[0].id));
      }
    } finally {
      flushing.current = false;
    }
  }, [PENDING_KEY]);

  const record = useCallback(
    (s: CreateFocusSession | null) => {
      if (!s) return;
      write(PENDING_KEY, [...read<CreateFocusSession[]>(PENDING_KEY, []).filter((p) => p.id !== s.id), s]);
      flushPending();
    },
    [flushPending, PENDING_KEY],
  );

  // Carga inicial: estado guardado, ajustes y sonidos.
  useEffect(() => {
    for (const k of LEGACY_KEYS) write(k, null);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setState(read<pomo.PomoState | null>(STATE_KEY, null));
    api.getFocusSettings().then(
      (s) => {
        setSettings(s);
        setLoaded(true);
      },
      () => {
        setNotice("No se pudieron cargar los ajustes de tu sesión de lectura.");
        setLoaded(true);
      },
    );
    api.listSounds().then((r) => setSounds(r.items), () => {});
    flushPending();
    window.addEventListener("online", flushPending);
    // Otra pestaña cambió el estado (pausa, fase nueva): se sigue el mismo, no uno propio.
    const onStorage = (e: StorageEvent) => {
      if (e.key === STATE_KEY) setState(read<pomo.PomoState | null>(STATE_KEY, null));
    };
    window.addEventListener("storage", onStorage);
    const ch = new BroadcastChannel(CHANNEL);
    channel.current = ch;
    ch.postMessage("ping");
    return () => {
      window.removeEventListener("online", flushPending);
      window.removeEventListener("storage", onStorage);
      ch.close();
    };
  }, [flushPending, STATE_KEY]);

  // Aviso si hay otro pomodoro corriendo en otra pestaña.
  useEffect(() => {
    const ch = channel.current;
    if (!ch) return;
    ch.onmessage = (m) => {
      if (m.data === "ping" && state) ch.postMessage("running");
      if (m.data === "running") setOtherTab(true);
    };
  }, [state]);

  // El reloj: calcula con la hora de fin; al vencer, registra la fase y pasa a la siguiente.
  useEffect(() => {
    if (!loaded || !state || state.pausedAt !== null) return;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      const r = pomo.advance(state, settings, t, openPage);
      if (!r.finished) return;
      record(r.finished);
      save(r.state);
      const msg = r.state.phase === "focus" ? "A leer: empieza la sesión." : `${PHASE[r.state.phase]}: toca descansar.`;
      if (audioOn.current) sound().chime();
      // Con la app delante basta el aviso de la página. Si no, avisa el navegador y el de la página espera a que se cierre.
      const delante = document.hasFocus();
      toast("Sesión de lectura", { id: "pomodoro", description: msg, duration: delante ? 10_000 : Infinity });
      if (!delante && typeof Notification !== "undefined" && Notification.permission === "granted") new Notification("Sesión de lectura", { body: msg });
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [loaded, state, settings, record, save]);

  // El audio sigue la mezcla, la fase y el «silencio en descansos». Solo después de un gesto.
  const syncAudio = useCallback(() => {
    if (!audioOn.current) return;
    if (!state) return sound().stopAll();
    sound()
      .apply(settings.sound_mix, sounds, settings.mute_on_breaks && state.phase !== "focus")
      .catch(() => setNotice("No se pudo reproducir un sonido."));
  }, [state, settings, sounds]);
  useEffect(syncAudio, [syncAudio]);

  const gesture = () => {
    audioOn.current = true; // tras un clic el navegador ya deja sonar
  };

  function startPomodoro() {
    if (!loaded) return;
    gesture();
    if (typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission();
    const t = nowMs();
    setNow(t);
    save(pomo.start(settings, t, v7(), openPage));
    channel.current?.postMessage("running");
  }
  function act(kind: "pause" | "resume" | "skip" | "stop") {
    if (!state) return;
    gesture();
    const t = nowMs();
    setNow(t);
    if (kind === "pause") save(pomo.pause(state, t));
    if (kind === "resume") save(pomo.resume(state, t));
    if (kind === "skip") {
      const r = pomo.skip(state, settings, t, openPage);
      record(r.finished);
      save(r.state);
    }
    if (kind === "stop") {
      record(pomo.stop(state, t));
      save(null);
      setOtherTab(false);
    }
  }

  function change(patch: Partial<FocusSettings>) {
    gesture();
    const next = { ...settings, ...patch };
    setSettings(next);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      api.putFocusSettings(next).then(
        () => setNotice(""),
        (e: Error) => setNotice(`No se guardaron los ajustes: ${e.message}`),
      );
    }, 600);
  }

  function setVolume(id: SoundId, volume: number | null) {
    const rest = settings.sound_mix.filter((m) => m.sound_id !== id);
    change({ sound_mix: volume === null ? rest : [...rest, { sound_id: id, volume }] });
  }

  async function loadStats() {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const t = new Date();
    const today = ymd(t, tz);
    try {
      const [data, subjects] = await Promise.all([
        api.focusStats(ymd(new Date(t.getTime() - 6 * 86_400_000), tz), today, tz),
        api.listSubjects(),
      ]);
      setStats({ data, subjects: subjects.items, today });
    } catch {
      setStats(null);
    }
  }

  function togglePanel() {
    gesture();
    syncAudio();
    if (!open) loadStats();
    setOpen(!open);
  }

  const left = state ? pomo.remaining(state, now) : settings.focus_minutes * 60_000;
  const mixNames = settings.sound_mix.map((m) => sounds.find((s) => s.id === m.sound_id)?.name).filter(Boolean).join(" + ");
  const label = state
    ? `${PHASE[state.phase]}${state.phase === "focus" ? ` ${state.cycle}/${settings.cycles_before_long}` : ""}${state.pausedAt !== null ? ", en pausa" : ""}`
    : "Sesión de lectura";
  const todayMin = stats?.data.by_day.find((d) => d.date === stats.today)?.focus_minutes ?? 0;
  const weekMin = stats?.data.by_day.reduce((s, d) => s + d.focus_minutes, 0) ?? 0;

  return (
    <div className="relative">
      <div className="flex h-8 items-center gap-2 rounded-full border border-focus-line bg-focus-bg pr-1 pl-1 text-focus-ink">
        <button
          onClick={togglePanel}
          aria-expanded={open}
          aria-controls="pomodoro-panel"
          className="flex h-full items-center gap-2 rounded-full px-2"
        >
          <span role="timer" aria-label={`Quedan ${clock(left)}`} className="cifra text-sm font-medium">
            {clock(left)}
          </span>
          <span className="text-xs group-data-lector/barra:sr-only">{label}</span>
          {mixNames && <span className="max-w-32 truncate text-xs opacity-75 group-data-lector/barra:hidden">{mixNames}</span>}
        </button>
        {!state ? (
          <IconButton label="Iniciar la sesión de lectura" onClick={startPomodoro} icon="play" disabled={!loaded} />
        ) : state.pausedAt !== null ? (
          <IconButton label="Seguir la sesión de lectura" onClick={() => act("resume")} icon="play" />
        ) : (
          <IconButton label="Pausar la sesión de lectura" onClick={() => act("pause")} icon="pause" />
        )}
      </div>

      {open && (
        <div
          id="pomodoro-panel"
          role="dialog"
          aria-label="Sesión de lectura"
          className="aparece-sube fixed top-12 right-4 z-30 group-data-lector/barra:top-auto group-data-lector/barra:max-h-[calc(100dvh-8rem)] group-data-lector/barra:bottom-28 md:group-data-lector/barra:absolute md:group-data-lector/barra:right-0 md:group-data-lector/barra:bottom-[calc(100%+0.75rem)] flex max-h-[calc(100dvh-4rem)] w-[min(22rem,calc(100vw-2rem))] flex-col overflow-y-auto gap-4 rounded-block border border-line bg-sheet p-4 text-sm text-ink shadow-lg"
        >
          {/* El tiempo, la fase y pausar o seguir están en la pastilla, justo encima. */}
          {state && (
            <div className="flex flex-wrap gap-2">
              <PanelButton onClick={() => act("skip")}>Saltar fase</PanelButton>
              <PanelButton onClick={() => act("stop")}>Detener</PanelButton>
            </div>
          )}
          {otherTab && (
            <p role="status" className="rounded-control bg-focus-bg px-3 py-2 text-focus-ink">
              Hay una sesión de lectura en marcha en otra pestaña.
            </p>
          )}

          <div className="flex flex-col gap-1">
            <span className="etiqueta">Tiempo de lectura</span>
            {stats ? (
              <>
                <p className="flex gap-4">
                  <span>Hoy: <strong>{todayMin} min</strong></span>
                  <span>Últimos 7 días: <strong>{weekMin} min</strong></span>
                </p>
                {stats.data.by_subject.map((b) => (
                  <p key={b.subject_id ?? "ninguna"} className="flex items-center gap-1.5 text-xs text-ink-2">
                    {b.subject_id && <CuadroMateria id={b.subject_id} />}
                    {stats.subjects.find((s) => s.id === b.subject_id)?.name ?? "Sin Sala"}: {b.focus_minutes} min
                  </p>
                ))}
              </>
            ) : (
              <p className="text-xs text-muted">Sin datos todavía.</p>
            )}
          </div>

          <details className="border-t border-line pt-3">
            <summary className="cursor-pointer rounded-control font-medium focus-visible:outline-2 focus-visible:outline-accent">Ajustes</summary>
            <div className="mt-3 flex flex-col gap-4">
              <fieldset className="grid grid-cols-2 gap-2">
                <legend className="etiqueta mb-1">Tiempos (min)</legend>
                {(Object.keys(LIMITS) as (keyof typeof LIMITS)[]).map((k) => (
                  <label key={k} className="flex flex-col gap-1 text-xs text-ink-2">
                    {LIMITS[k][2]}
                    <input
                      type="number"
                      min={LIMITS[k][0]}
                      max={LIMITS[k][1]}
                      step={1}
                      // Borrador mientras se escribe: vaciar el campo no lo fuerza a 1 (escribir "30" daba 130).
                      value={drafts[k] ?? settings[k]}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setDrafts((d) => ({ ...d, [k]: raw }));
                        const v = Number(raw);
                        if (raw !== "" && Number.isInteger(v) && v >= LIMITS[k][0] && v <= LIMITS[k][1]) change({ [k]: v });
                      }}
                      onBlur={() => setDrafts((d) => ({ ...d, [k]: undefined }))}
                      className="rounded-control border border-line bg-sheet px-2 py-1 text-sm text-ink"
                    />
                  </label>
                ))}
              </fieldset>

              <fieldset className="flex flex-col gap-2">
                <legend className="etiqueta mb-1">Sonidos</legend>
                {sounds.length === 0 && <p className="text-xs text-muted">Cargando sonidos…</p>}
                {sounds.map((s) => {
                  const m = settings.sound_mix.find((x) => x.sound_id === s.id);
                  return (
                    <div key={s.id} className="flex items-center gap-2">
                      <label className="flex w-32 items-center gap-2">
                        <input type="checkbox" checked={!!m} onChange={(e) => setVolume(s.id, e.target.checked ? 0.5 : null)} />
                        {s.name}
                      </label>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={m?.volume ?? 0.5}
                        disabled={!m}
                        aria-label={`Volumen de ${s.name}`}
                        onChange={(e) => setVolume(s.id, Number(e.target.value))}
                        className="flex-1 accent-[var(--focus-solid)]"
                      />
                    </div>
                  );
                })}
                <label className="flex items-center gap-2 text-ink-2">
                  <input type="checkbox" checked={settings.mute_on_breaks} onChange={(e) => change({ mute_on_breaks: e.target.checked })} />
                  Silencio en los descansos
                </label>
              </fieldset>
            </div>
          </details>

          {notice && (
            <p role="alert" className="text-xs text-err">
              {notice}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function IconButton({ label, onClick, icon, disabled }: { label: string; onClick: () => void; icon: "play" | "pause"; disabled?: boolean }) {
  return (
    <button aria-label={label} onClick={onClick} disabled={disabled} className="flex size-6 items-center justify-center rounded-full bg-focus-solid text-on-accent disabled:opacity-50">
      <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        {icon === "pause" ? (
          <>
            <rect x="6" y="5" width="4" height="14" rx="1" />
            <rect x="14" y="5" width="4" height="14" rx="1" />
          </>
        ) : (
          <path d="M7 4.5v15l13-7.5z" />
        )}
      </svg>
    </button>
  );
}

function PanelButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={BTN}>
      {children}
    </button>
  );
}
