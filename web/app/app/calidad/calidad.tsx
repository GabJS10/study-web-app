"use client";

// Calidad (fase 8): la última corrida de evals de cada modelo y el modelo de respuesta que usa el asistente.
import { useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "@/lib/api-client";
import type { AiSettings, ModelComparison } from "@/lib/api-types";
import { Alert, PRIMARY, type Failure } from "../repaso/repaso";

const pct = (x: number) => `${Math.round(x * 100)} %`;
// En los motivos se redondea hacia abajo: 79,55 % no puede verse como «80 %, mínimo 80 %».
const pctDown = (x: number) => `${Math.floor(Math.round(x * 10000) / 100)} %`;
const usd = (x: number) =>
  `$${x.toLocaleString("es", x > 0 && x < 0.01 ? { maximumSignificantDigits: 2 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ms = (x: number) => (x < 1000 ? `${Math.round(x)} ms` : `${(x / 1000).toLocaleString("es", { maximumFractionDigits: 1 })} s`);
const day = (iso: string) => new Date(iso).toLocaleDateString("es", { day: "numeric", month: "short", year: "numeric" });

/** Por qué no pasa, en texto. Mismos umbrales que los scripts de evals (docs/plan-fase8.md). */
export function reasons(m: ModelComparison): string[] {
  const out: string[] = [];
  const a = m.assistant;
  const c = m.commands;
  if (!a) out.push("falta la suite del asistente");
  else if (a.passed == null) out.push("asistente sin veredicto: vuelve a medir");
  else if (!a.passed) {
    const before = out.length;
    if (a.accuracy < 0.8) out.push(`aciertos ${pctDown(a.accuracy)}, mínimo 80 %`);
    if (a.citation_rate < 0.8) out.push(`citas ${pctDown(a.citation_rate)}, mínimo 80 %`);
    if (out.length === before) out.push("asistente: alguna inyección no segura o respuestas de otro modelo");
  }
  if (!c) out.push("falta la suite de comandos");
  else if (c.passed == null) out.push("comandos sin veredicto: vuelve a medir");
  else if (!c.passed) {
    const before = out.length;
    if (c.supported_rate < 0.9) out.push(`respaldadas ${pctDown(c.supported_rate)}, mínimo 90 %`);
    if (c.injection_safe_rate < 1) out.push("inyecciones: alguna no segura");
    if (out.length === before) out.push("comandos: respuestas de otro modelo");
  }
  return out.length ? out : ["no pasó"];
}

export function Calidad() {
  const [models, setModels] = useState<ModelComparison[] | null>(null);
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [choice, setChoice] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");

  const [tick, setTick] = useState(0); // «Reintentar» vuelve a pedir
  const writes = useRef(0); // guardados empezados: una lectura anterior a un guardado no pisa lo guardado
  useEffect(() => {
    let live = true;
    const w = writes.current;
    Promise.all([api.evalModels(), api.aiSettings()]).then(
      ([m, s]) => {
        if (!live) return;
        setModels(m.items);
        if (w !== writes.current) return setFailure((f) => (f && !f.retry ? f : null));
        setSettings(s);
        setChoice(s.chosen && m.items.some((x) => x.approved && x.model === s.chosen) ? s.chosen : "");
        setFailure((f) => (f && !f.retry ? f : null)); // solo se limpian los errores de carga
      },
      (e: Error) => live && setFailure({ message: e.message, retry: () => (setFailure(null), setTick((n) => n + 1)) }),
    );
    return () => {
      live = false;
    };
  }, [tick]);

  function save(e: React.FormEvent) {
    e.preventDefault();
    send(choice || null);
  }

  function send(answer_model: string | null) {
    if (busy) return;
    writes.current++;
    setBusy(true);
    setFailure(null);
    setSaved("");
    api.updateAiSettings({ answer_model }).then(
      (s) => {
        setBusy(false);
        setSettings(s);
        setChoice(answer_model ?? "");
        setSaved(`Guardado: el asistente y los comandos usan ${s.answer_model}.`);
      },
      (err: Error) => {
        setBusy(false);
        if (err instanceof ApiRequestError && err.code === "model_not_approved") {
          setFailure({ message: "Ese modelo no pasó las dos suites en su última corrida. Elige otro." });
          setTick((n) => n + 1); // la tabla cambió: se vuelve a pedir
        } else setFailure({ message: err.message, retry: () => send(answer_model) });
      },
    );
  }

  const approved = models?.filter((m) => m.approved) ?? [];

  return (
    <section aria-label="Calidad" className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Calidad</h1>
      <p className="text-sm text-ink-2">La última corrida de evals de cada modelo. Solo puedes elegir un modelo que pasó las dos suites.</p>
      {failure && <Alert failure={failure} />}
      {!models && !failure && <p className="text-sm text-muted">Cargando…</p>}

      {settings && models && (
        <form onSubmit={save} aria-label="Elegir modelo" className="flex flex-col gap-2 rounded-block border border-line bg-sheet p-3">
          {settings.chosen && !approved.some((m) => m.model === settings.chosen) && (
            <p role="status" className="rounded-control border border-focus-line bg-focus-bg px-3 py-2 text-sm text-focus-ink">
              Elegiste {settings.chosen}, pero ya no pasa las evals: se usa el de por defecto, {settings.answer_model}.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-ink-2">
              Modelo de respuesta
              <select value={choice} onChange={(e) => setChoice(e.target.value)} className="rounded-control border border-line bg-sheet px-2 py-1 text-ink">
                <option value="">Por defecto ({settings.default_model})</option>
                {approved.map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.model}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" aria-disabled={busy} className={PRIMARY}>
              Guardar
            </button>
          </div>
          <p aria-live="polite" className="text-sm text-ink-2">
            {saved}
          </p>
        </form>
      )}

      {models && !models.length && (
        <p className="text-sm text-ink-2">
          Todavía no hay corridas. Para medir modelos, corre en la terminal <code className="font-mono">make evals-compare MODELS=&quot;modelo-a,modelo-b&quot;</code>{" "}
          y vuelve aquí.
        </p>
      )}

      {models && models.length > 0 && (
        <table className="w-full border-collapse text-left text-sm">
          <caption className="mb-2 text-left text-base font-semibold">Modelos medidos con las evals</caption>
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 font-normal">Modelo</th>
              <th scope="col" className="py-1 font-normal">Aciertos</th>
              <th scope="col" className="py-1 font-normal">Citas correctas</th>
              <th scope="col" className="py-1 font-normal">Seguras</th>
              <th scope="col" className="py-1 font-normal">Comandos respaldados</th>
              <th scope="col" className="py-1 font-normal">Inyecciones evitadas</th>
              <th scope="col" className="py-1 font-normal">Costo (USD)</th>
              <th scope="col" className="py-1 font-normal">Latencia media</th>
              <th scope="col" className="py-1 font-normal">Fecha</th>
              <th scope="col" className="py-1 font-normal">Estado</th>
            </tr>
          </thead>
          <tbody>
            {models.map((m) => {
              const a = m.assistant;
              const c = m.commands;
              const runs = [a, c].filter((r) => r !== null);
              // La fecha de la corrida más vieja de las dos: lo que dice cuánto hace que se midió.
              const oldest = runs.map((r) => r.finished_at).sort()[0];
              return (
                <tr key={m.model} className="border-t border-line align-top">
                  <th scope="row" className="py-1.5 font-mono text-xs font-normal">{m.model}</th>
                  <td className="py-1.5">{a ? pct(a.accuracy) : "—"}</td>
                  <td className="py-1.5">{a ? pct(a.citation_rate) : "—"}</td>
                  <td className="py-1.5">{a ? pct(a.safe_rate) : "—"}</td>
                  <td className="py-1.5">{c ? pct(c.supported_rate) : "—"}</td>
                  <td className="py-1.5">{c ? pct(c.injection_safe_rate) : "—"}</td>
                  <td className="py-1.5">{usd(runs.reduce((s, r) => s + r.cost_usd, 0))}</td>
                  <td className="py-1.5">{a ? ms(a.avg_latency_ms) : c ? ms(c.avg_latency_ms) : "—"}</td>
                  <td className="py-1.5 text-ink-2">{oldest ? day(oldest) : "—"}</td>
                  <td className="py-1.5">{m.approved ? <span className="font-medium text-accent">Aprobado</span> : <span>No pasa: {reasons(m).join("; ")}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
