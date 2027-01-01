"use client";

// Modelo de respuesta (fase 8): el que usan el asistente y los comandos. Solo se eligen los que pasan las pruebas de calidad.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "@/lib/api-client";
import type { AiSettings, ModelComparison } from "@/lib/api-types";
import { Alert, BTN, type Failure } from "../recordar/recordar";

export function Modelo() {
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
          setFailure({ message: "Ese modelo no pasó las últimas pruebas de calidad. Elige otro." });
          setTick((n) => n + 1); // la lista cambió: se vuelve a pedir
        } else setFailure({ message: err.message, retry: () => send(answer_model) });
      },
    );
  }

  const approved = models?.filter((m) => m.approved) ?? [];

  return (
    <section aria-labelledby="titulo-modelo" className="flex flex-col gap-2">
      <h2 id="titulo-modelo" className="etiqueta">
        Modelo de IA
      </h2>
      {failure && <Alert failure={failure} />}
      {settings && models && (
        <form onSubmit={save} aria-label="Elegir modelo" className="flex flex-col gap-2 rounded-block border border-line bg-sheet p-3">
          {settings.chosen && !approved.some((m) => m.model === settings.chosen) && (
            <p role="status" className="rounded-control border border-focus-line bg-focus-bg px-3 py-2 text-sm text-focus-ink">
              Elegiste {settings.chosen}, pero ya no pasa las pruebas de calidad: se usa el de por defecto, {settings.answer_model}.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-ink-2">
              Modelo de respuesta
              <select value={choice} onChange={(e) => setChoice(e.target.value)} className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink">
                <option value="">Por defecto ({settings.default_model})</option>
                {approved.map((m) => (
                  <option key={m.model} value={m.model}>
                    {m.model}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" aria-disabled={busy} className={BTN}>
              Guardar
            </button>
            <Link href="/app/calidad" className="ml-auto text-sm text-accent-ink underline">
              Comparar modelos
            </Link>
          </div>
          <p aria-live="polite" className="text-sm text-ink-2 empty:hidden">
            {saved}
          </p>
        </form>
      )}
    </section>
  );
}
