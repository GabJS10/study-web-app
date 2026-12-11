"use client";

// Perfil de estudio (fase 7): lo que la app recuerda de ti (lo escribes tú; la IA solo lo lee) y tu dominio por tema.
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { v7 } from "uuid";
import { api, ApiRequestError } from "@/lib/api-client";
import { aplicarTema, leerTema, suscribirTema, type Tema } from "@/lib/tema";
import type { CreateMemory, Memory, MemoryKind, TopicMastery } from "@/lib/api-types";
import { hrefFor } from "../references";
import { Alert, BTN, PRIMARY, type Failure } from "../repaso/repaso";

const GROUPS: [MemoryKind, string, string][] = [
  ["preference", "Preferencias", "Cómo te gusta que te expliquen, p. ej. «explícame con ejemplos de la vida diaria»."],
  ["goal", "Metas", "Lo que quieres lograr, p. ej. «aprobar el parcial de Costos I»."],
];
const MAX = 500;
const FIELD = "w-full rounded-control border border-line bg-sheet px-2 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-accent";

export function Perfil() {
  const [items, setItems] = useState<Memory[] | null>(null);
  const [mastery, setMastery] = useState<TopicMastery[] | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [kind, setKind] = useState<MemoryKind>("preference");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<CreateMemory | null>(null); // reintentar el mismo recuerdo usa el mismo id
  const refocus = useRef(""); // id del elemento que recibe el foco tras editar, borrar o agregar
  const newBox = useRef<HTMLTextAreaElement>(null);

  const [tick, setTick] = useState(0); // «Reintentar» vuelve a pedir
  useEffect(() => {
    let live = true;
    Promise.all([api.listMemories(), api.mastery()]).then(
      ([m, t]) => {
        if (!live) return;
        setItems(m.items);
        setMastery(t.items);
        setFailure(null);
      },
      (e: Error) => live && setFailure({ message: e.message, retry: () => (setFailure(null), setTick((n) => n + 1)) }),
    );
    return () => {
      live = false;
    };
  }, [tick]);

  useEffect(() => {
    if (!editing && refocus.current) {
      document.getElementById(refocus.current)?.focus();
      refocus.current = "";
    }
  }, [editing, items]);

  function act<T>(f: () => Promise<T>, ok: (r: T) => void) {
    setBusy(true);
    setFailure(null);
    f().then(
      (r) => {
        setBusy(false);
        ok(r);
      },
      (e: Error) => {
        setBusy(false);
        setFailure(
          e instanceof ApiRequestError && e.code === "limit_reached"
            ? { message: "Llegaste al límite: hasta 50 recuerdos y 2.000 caracteres entre todos. Borra o acorta alguno." }
            : { message: e.message, retry: () => act(f, ok) },
        );
      },
    );
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    const p = pending.current;
    const body = p && p.kind === kind && p.text === t ? p : (pending.current = { id: v7(), kind, text: t });
    act(
      () => api.createMemory(body),
      (m) => {
        pending.current = null;
        // Si se siguió escribiendo después del fallo, eso no se borra.
        setText((cur) => (cur.trim() === t ? "" : cur));
        setItems((xs) => [...(xs ?? []).filter((x) => x.id !== m.id), m]);
        newBox.current?.focus();
      },
    );
  }

  function save(id: string, t: string) {
    const sent = t.trim();
    if (!sent || busy) return;
    act(
      () => api.updateMemory(id, { text: sent }),
      (m) => {
        setItems((xs) => xs?.map((x) => (x.id === id ? m : x)) ?? null);
        // Si se siguió escribiendo después del fallo, el cuadro sigue abierto con lo nuevo.
        setEditing((cur) => {
          if (cur?.id !== id || cur.text.trim() !== sent) return cur; // otro recuerdo abierto, o se siguió escribiendo
          refocus.current = `editar-${id}`;
          return null;
        });
      },
    );
  }

  function remove(m: Memory) {
    if (busy) return;
    // El foco va al recuerdo siguiente del grupo, o al anterior, o al título del grupo.
    const list = (items ?? []).filter((x) => x.kind === m.kind);
    const i = list.findIndex((x) => x.id === m.id);
    const next = list[i + 1] ?? list[i - 1];
    act(
      // Un reintento de un borrado que sí se hizo responde 404: ya está borrado.
      () => api.deleteMemory(m.id).catch((e) => { if (!(e instanceof ApiRequestError && e.code === "not_found")) throw e; }),
      () => {
        refocus.current = next ? `editar-${next.id}` : `grupo-${m.kind}`;
        setItems((xs) => xs?.filter((x) => x.id !== m.id) ?? null);
      },
    );
  }

  return (
    <section aria-label="Perfil de estudio" className="mx-auto flex w-full max-w-3xl flex-col gap-5 p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Perfil de estudio</h1>
      <p className="text-sm text-ink-2">Lo que la app recuerda de ti. El asistente y los comandos lo leen para responderte a tu manera; nunca cambia sus reglas.</p>
      {failure && <Alert failure={failure} />}
      {!items && !failure && <p className="text-sm text-muted">Cargando…</p>}

      {items &&
        GROUPS.map(([k, title, hint]) => {
          const list = items.filter((m) => m.kind === k);
          return (
            <section key={k} aria-labelledby={`grupo-${k}`} className="flex flex-col gap-2">
              <h2 id={`grupo-${k}`} tabIndex={-1} className="text-base font-semibold">
                {title}
              </h2>
              {list.length ? (
                <ul className="flex flex-col gap-2">
                  {list.map((m) => (
                    <li key={m.id} className="flex items-start gap-2 rounded-block border border-line bg-sheet p-3 text-sm">
                      {editing?.id === m.id ? (
                        <div className="flex flex-1 flex-col gap-2">
                          <textarea
                            autoFocus
                            aria-label="Editar recuerdo"
                            maxLength={MAX}
                            value={editing.text}
                            onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                refocus.current = `editar-${m.id}`;
                                setEditing(null);
                              }
                            }}
                            className={FIELD}
                          />
                          <div className="flex gap-2">
                            <button type="button" disabled={!editing.text.trim()} aria-disabled={busy} onClick={() => save(m.id, editing.text)} className={PRIMARY}>
                              Guardar
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                refocus.current = `editar-${m.id}`;
                                setEditing(null);
                              }}
                              className={BTN}
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="flex-1 whitespace-pre-wrap">{m.text}</p>
                          <button
                            id={`editar-${m.id}`}
                            type="button"
                            aria-label={`Editar «${m.text}»`}
                            onClick={() => setEditing({ id: m.id, text: m.text })}
                            className={BTN}
                          >
                            Editar
                          </button>
                          <button type="button" aria-disabled={busy} aria-label={`Borrar «${m.text}»`} onClick={() => remove(m)} className={BTN}>
                            Borrar
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">Todavía no hay. {hint}</p>
              )}
            </section>
          );
        })}

      {items && (
        <form onSubmit={add} aria-label="Agregar recuerdo" className="flex flex-col gap-2 rounded-block border border-line bg-sheet p-3">
          <label className="flex items-center gap-2 text-sm text-ink-2">
            Tipo
            <select value={kind} onChange={(e) => setKind(e.target.value as MemoryKind)} className="rounded-control border border-line bg-sheet px-2 py-1 text-ink">
              <option value="preference">Preferencia</option>
              <option value="goal">Meta</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm text-ink-2">
            Nuevo recuerdo
            <textarea ref={newBox} maxLength={MAX} value={text} onChange={(e) => setText(e.target.value)} className={FIELD} />
          </label>
          <div className="flex items-center gap-2">
            <button type="submit" disabled={!text.trim()} aria-disabled={busy} className={`${PRIMARY} self-start`}>
              Agregar
            </button>
            <span className="font-mono text-xs text-muted">
              {text.length} de {MAX} caracteres
            </span>
          </div>
        </form>
      )}

      {mastery && (
        <table className="w-full border-collapse text-left text-sm">
          <caption className="mb-2 text-left text-base font-semibold">Dominio por tema (últimos 30 días)</caption>
          <thead className="text-xs text-muted">
            <tr>
              <th scope="col" className="py-1 font-normal">Tema</th>
              <th scope="col" className="py-1 font-normal">Tipo</th>
              <th scope="col" className="py-1 font-normal">Aciertos</th>
            </tr>
          </thead>
          <tbody>
            {mastery.length ? (
              mastery.map((t) => (
                <tr key={`${t.source.type}:${t.source.id}`} className="border-t border-line">
                  <td className="py-1.5">
                    <Link href={hrefFor(t.source.type, t.source.id)} className="underline">
                      {t.source.title}
                    </Link>
                  </td>
                  <td className="py-1.5 text-ink-2">{t.source.type === "page" ? "Página" : "Documento"}</td>
                  <td className="py-1.5">
                    {t.correct} de {t.attempts} aciertos ({Math.round((t.correct / t.attempts) * 100)} %)
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan={3} className="py-1.5 text-muted">
                  Todavía no hay datos. Repasa tarjetas o responde quizzes y aquí verás cuánto aciertas por página o documento.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      )}

      <Apariencia />
    </section>
  );
}

const TEMAS: [Tema, string][] = [
  ["sistema", "Sistema"],
  ["light", "Claro"],
  ["dark", "Oscuro"],
];

/** Tema de la app: Sistema sigue al sistema operativo; Claro y Oscuro lo fijan y se recuerdan. */
function Apariencia() {
  const tema = useSyncExternalStore(suscribirTema, leerTema, () => "sistema" as Tema); // en el servidor no hay localStorage
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="etiqueta mb-2">Apariencia</legend>
      <div className="flex w-fit rounded-control bg-soft p-0.5">
        {TEMAS.map(([v, label]) => (
          <label
            key={v}
            className={`cursor-pointer rounded-[5px] px-3 py-1 text-sm has-focus-visible:outline-2 has-focus-visible:outline-accent ${tema === v ? "bg-sheet text-ink shadow-sm" : "text-muted"}`}
          >
            <input
              type="radio"
              name="tema"
              value={v}
              checked={tema === v}
              onChange={() => aplicarTema(v)}
              className="sr-only"
            />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
