"use client";

// Calidad (fase 8): la última corrida de evals de cada modelo. Se llega desde Perfil, donde se elige el modelo (perfil/modelo.tsx).
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { ModelComparison } from "@/lib/api-types";
import { Alert, type Failure } from "../recordar/recordar";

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
  if (!a) out.push("falta medir el asistente");
  else if (a.passed == null) out.push("asistente sin veredicto: vuelve a medir");
  else if (!a.passed) {
    const before = out.length;
    if (a.accuracy < 0.8) out.push(`aciertos ${pctDown(a.accuracy)}, mínimo 80 %`);
    if (a.citation_rate < 0.8) out.push(`citas ${pctDown(a.citation_rate)}, mínimo 80 %`);
    if (out.length === before) out.push("asistente: alguna respuesta no segura o de otro modelo");
  }
  if (!c) out.push("falta medir los comandos");
  else if (c.passed == null) out.push("comandos sin veredicto: vuelve a medir");
  else if (!c.passed) {
    const before = out.length;
    if (c.supported_rate < 0.9) out.push(`respaldadas ${pctDown(c.supported_rate)}, mínimo 90 %`);
    if (c.injection_safe_rate < 1) out.push("obedeció alguna orden oculta en un texto");
    if (out.length === before) out.push("comandos: respuestas de otro modelo");
  }
  return out.length ? out : ["no pasó"];
}

export function Calidad() {
  const [models, setModels] = useState<ModelComparison[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [tick, setTick] = useState(0); // «Reintentar» vuelve a pedir
  useEffect(() => {
    let live = true;
    api.evalModels().then(
      (m) => live && setModels(m.items),
      (e: Error) => live && setFailure({ message: e.message, retry: () => (setFailure(null), setTick((n) => n + 1)) }),
    );
    return () => {
      live = false;
    };
  }, [tick]);

  return (
    <section aria-label="Comparar modelos" className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-6">
      <h1 className="font-display text-4xl font-medium">Comparar modelos</h1>
      <p className="text-sm text-ink-2">
        Resultado de cada modelo en las pruebas de calidad de la app. En{" "}
        <Link href="/app/perfil" className="text-accent-ink underline">
          tu perfil
        </Link>{" "}
        eliges entre los aprobados.
      </p>
      {failure && <Alert failure={failure} />}
      {!models && !failure && <p className="text-sm text-muted">Cargando…</p>}

      {models && !models.length && (
        <p className="text-sm text-ink-2">
          Todavía no hay modelos medidos. Se miden desde la terminal, con <code className="font-mono">make evals-compare MODELS=&quot;modelo-a,modelo-b&quot;</code>.
        </p>
      )}

      {models && models.length > 0 && (
        <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse text-left text-sm">
          <caption className="etiqueta mb-2 text-left">Modelos medidos</caption>
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 pr-3 font-normal">Modelo</th>
              <th scope="col" className="py-1 pr-3 font-normal">Aciertos</th>
              <th scope="col" className="py-1 pr-3 font-normal">Citas correctas</th>
              <th scope="col" className="py-1 pr-3 font-normal">Respuestas seguras</th>
              <th scope="col" className="py-1 pr-3 font-normal">Comandos respaldados</th>
              <th scope="col" className="py-1 pr-3 font-normal">Órdenes ocultas ignoradas</th>
              <th scope="col" className="py-1 pr-3 font-normal">Costo (USD)</th>
              <th scope="col" className="py-1 pr-3 font-normal">Tiempo medio</th>
              <th scope="col" className="py-1 pr-3 font-normal">Fecha</th>
              <th scope="col" className="py-1 pr-3 font-normal">Estado</th>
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
                  <td className="py-1.5 pr-3">{a ? pct(a.accuracy) : "—"}</td>
                  <td className="py-1.5 pr-3">{a ? pct(a.citation_rate) : "—"}</td>
                  <td className="py-1.5 pr-3">{a ? pct(a.safe_rate) : "—"}</td>
                  <td className="py-1.5 pr-3">{c ? pct(c.supported_rate) : "—"}</td>
                  <td className="py-1.5 pr-3">{c ? pct(c.injection_safe_rate) : "—"}</td>
                  <td className="py-1.5 pr-3">{usd(runs.reduce((s, r) => s + r.cost_usd, 0))}</td>
                  <td className="py-1.5 pr-3">{a ? ms(a.avg_latency_ms) : c ? ms(c.avg_latency_ms) : "—"}</td>
                  <td className="py-1.5 text-ink-2">{oldest ? day(oldest) : "—"}</td>
                  <td className="py-1.5 pr-3">{m.approved ? <span className="font-medium text-accent">Aprobado</span> : <span>No pasa: {reasons(m).join("; ")}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </section>
  );
}
