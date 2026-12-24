"use client";

// Vista previa de un comando con IA (fase 6): muestra el borrador en vivo y nada entra en la página ni se guarda
// sin que el estudiante lo acepte. La usan el editor (menú /) y el lector (menú del subrayado).
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, ApiRequestError, commandStream, notifyFlashcardsChanged } from "@/lib/api-client";
import type { CommandName, CommandResult, CommandSource, Id, QuizQuestion } from "@/lib/api-types";
import { renderMermaid } from "@/lib/mermaid";
import { Diagrama } from "./diagrama";
import { esDeClave, IrAClave, notice } from "./assistant";

const STAGE = { reading: "Leyendo tu página…", generating: "Generando…" } as const;
const TITLE: Record<CommandName, string> = { summarize: "Resumen", explain: "Explicación", mindmap: "Mapa mental", conceptmap: "Mapa conceptual", flashcards: "Tarjetas", quiz: "Quiz" };
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const btn = "rounded-control border border-line px-2.5 py-1 text-sm text-ink-2 hover:text-ink disabled:opacity-50";
const primary = "rounded-control bg-accent px-2.5 py-1 text-sm font-medium text-on-accent disabled:opacity-50";

export type Insertable = Extract<CommandResult, { kind: "text" } | { kind: "mermaid" }>;
type Card = { id: Id; front: string; back: string };
type Question = QuizQuestion & { id: Id };

/** 400 de una página sin texto: el panel ofrece resumir o explicar sus referencias. */
const sinTexto = (e: unknown) =>
  e instanceof ApiRequestError && e.code === "validation_error" && (e.details?.fields as Record<string, unknown> | undefined)?.source === "no tiene texto";

function failure(e: unknown) {
  if (e instanceof ApiRequestError && e.code === "rate_limited") return notice(e);
  if (esDeClave(e)) return (e as Error).message;
  if (e instanceof ApiRequestError && e.code === "too_large") return "La página es muy larga para la IA (más de 6.000 palabras). Divídela en páginas más cortas.";
  return "No se pudo generar.";
}

export function AiPreview(p: {
  command: CommandName;
  source: CommandSource;
  /** Antes de pedir el comando (el editor guarda lo pendiente: el servidor lee el texto guardado). */
  prepare?: () => Promise<unknown>;
  /** Editor: texto o mapa aceptado. */
  onInsert?: (r: Insertable) => void;
  /** Lector: «Guardar como nota» de una explicación; `id` es el mismo para un mismo resultado (reintentar no duplica). */
  onSaveNote?: (text: string, id: Id) => Promise<unknown>;
  onClose: () => void;
}) {
  const [run, setRun] = useState(() => v7());
  const [source, setSource] = useState(p.source); // cambia a references: true con «Resumir (o Explicar) sus referencias»
  const [vacia, setVacia] = useState(false); // la página no tiene texto
  const [text, setText] = useState("");
  const [result, setResult] = useState<CommandResult | null>(null);
  const [error, setError] = useState("");
  const [clave, setClave] = useState(false); // el error se arregla en Perfil
  const [cards, setCards] = useState<Card[]>([]);
  const [quiz, setQuiz] = useState<{ id: Id; title: string; questions: Question[] } | null>(null);
  const [svg, setSvg] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [stage, setStage] = useState<keyof typeof STAGE>("reading");
  const [noteId, setNoteId] = useState("");
  const started = useRef("");
  const ctl = useRef<AbortController | null>(null); // el último pedido
  const running = useRef(false); // sin terminar (cancelado por ocultar la ruta cuenta como sin terminar)
  const stop = useRef<ReturnType<typeof setTimeout>>(undefined);
  const panel = useRef<HTMLElement>(null);
  const svgId = useId().replace(/:/g, "");
  const origin = source.type === "page" ? { page_id: source.id } : { highlight_id: source.id };
  const refs = source.type === "page" && !!source.references;

  function start() {
    started.current = run;
    const c = (ctl.current = new AbortController());
    running.current = true;
    const live = () => ctl.current === c && !c.signal.aborted; // cancelado: ni error ni eventos
    const fail = (e: unknown) => {
      if (!live()) return;
      // «Explicar» manda el bloque del cursor, que puede estar vacío aunque la página no lo esté.
      if (sinTexto(e) && source.type === "page" && (p.command === "explain" || (p.command === "summarize" && !source.block_ids))) {
        setVacia(true);
        if (p.command === "explain") return setError(refs ? "Esta página no tiene referencias para explicar." : "No hay texto para explicar aquí.");
        return setError(refs ? "Esta página no tiene contenido ni referencias para resumir." : "La página está vacía.");
      }
      setError(failure(e));
      setClave(esDeClave(e));
    };
    let ended = false;
    (async () => {
      try {
        await p.prepare?.();
      } catch {
        if (live()) setError("Guarda la página antes de usar la IA.");
        return;
      }
      setText(""); // al reanudar tras ocultar la ruta, el texto vuelve a llegar entero
      await commandStream(
        { id: run, command: p.command, source, tz: tz() },
        (ev) => {
          if (!live()) return;
          if (ev.event === "status") setStage(ev.data.stage);
          else if (ev.event === "token") setText((t) => t + ev.data.text);
          else if (ev.event === "error") {
            ended = true;
            fail(new ApiRequestError(500, ev.data.code, ev.data.message));
          } else if (ev.event === "done") {
            ended = true;
            const r = ev.data.result;
            setResult(r);
            // Los ids se fijan al llegar: reintentar «Guardar» no duplica.
            setNoteId(v7());
            if (r.kind === "flashcards") setCards(r.items.map((c) => ({ ...c, id: v7() })));
            if (r.kind === "quiz") setQuiz({ id: v7(), title: r.title, questions: r.questions.map((q) => ({ ...q, id: v7() })) });
            if (r.kind === "mermaid")
              renderMermaid(`ai-${svgId}`, r.code).then(
                (s) => live() && setSvg(s),
                (e: Error) => live() && setError(`El mapa no se pudo dibujar: ${e.message || "código inválido"}`),
              );
          }
        },
        c.signal,
      );
      if (!ended && live()) setError("La respuesta se cortó antes de terminar.");
    })()
      .catch(fail)
      .finally(() => {
        if (ctl.current === c && !c.signal.aborted) running.current = false;
      });
  }

  useEffect(() => {
    // El efecto se repite sin desmontar (StrictMode, y Activity al volver a mostrar la ruta): el mismo pedido no se
    // repite. La cancelación de la limpieza espera un instante: si el efecto vuelve enseguida (StrictMode), no se cancela.
    // Si se canceló (la ruta estuvo oculta) y no había terminado, se vuelve a pedir con el mismo id.
    clearTimeout(stop.current);
    if (started.current !== run || (running.current && ctl.current?.signal.aborted)) start();
    return () => {
      stop.current = setTimeout(() => ctl.current?.abort());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- un pedido por `run`; el origen solo cambia junto con `run` («Resumir sus referencias»)
  }, [run]);

  // Al terminar, el foco pasa al panel (el lector de pantalla anuncia el resultado y Escape lo descarta).
  const finished = !!(result || error);
  useEffect(() => {
    if (finished) panel.current?.focus();
  }, [finished]);

  function close() {
    ctl.current?.abort();
    p.onClose();
  }

  function again() {
    ctl.current?.abort();
    setText("");
    setStage("reading");
    setCards([]);
    setQuiz(null);
    setResult(null);
    setError("");
    setClave(false);
    setVacia(false);
    setSvg("");
    setSaved("");
    setRun(v7());
  }

  async function save(f: () => Promise<unknown>, ok: string) {
    setSaving(true);
    setError("");
    try {
      await f();
      setSaved(ok);
    } catch (e) {
      setError(e instanceof Error ? `No se pudo guardar: ${e.message}` : "No se pudo guardar.");
    } finally {
      setSaving(false);
    }
  }

  const status = error ? "" : result ? saved || "Listo." : STAGE[stage];
  const shown = plainText(result?.kind === "text" ? result.text : text);

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label={`${TITLE[p.command]} con IA`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
      className="flex flex-col gap-2 rounded-block border border-line bg-sheet p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{refs ? `${TITLE[p.command]} de las referencias` : TITLE[p.command]}</h3>
        <span aria-live="polite" className="font-mono text-xs text-muted">
          {status}
        </span>
      </div>

      {(p.command === "summarize" || p.command === "explain") && shown && <p className="max-h-80 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{shown}</p>}
      {svg && <Diagrama svg={svg} alto="20rem" />}

      {result?.kind === "flashcards" && !saved && (
        // Mientras se guarda no se edita: lo que dice «guardadas» es lo que se mandó.
        <fieldset disabled={saving} className="min-w-0">
        <ol className="flex max-h-96 flex-col gap-2 overflow-y-auto">
          {cards.map((c, i) => (
            <li key={c.id} className="flex flex-col gap-1 border-b border-line pb-2">
              <label className="text-xs text-muted">
                Frente
                <textarea
                  aria-label={`Frente de la tarjeta ${i + 1}`}
                  value={c.front}
                  maxLength={1000}
                  rows={2}
                  onChange={(e) => {
                    const front = e.target.value; // ya: el actualizador corre después, y React puede haber repuesto el valor del campo
                    setCards((cs) => cs.map((x) => (x.id === c.id ? { ...x, front } : x)));
                  }}
                  className="mt-0.5 w-full rounded-control border border-line bg-sheet px-2 py-1 text-sm text-ink"
                />
              </label>
              <label className="text-xs text-muted">
                Reverso
                <textarea
                  aria-label={`Reverso de la tarjeta ${i + 1}`}
                  value={c.back}
                  maxLength={4000}
                  rows={2}
                  onChange={(e) => {
                    const back = e.target.value; // ya: el actualizador corre después, y React puede haber repuesto el valor del campo
                    setCards((cs) => cs.map((x) => (x.id === c.id ? { ...x, back } : x)));
                  }}
                  className="mt-0.5 w-full rounded-control border border-line bg-sheet px-2 py-1 text-sm text-ink"
                />
              </label>
              <button type="button" className={`${btn} self-end`} aria-label={`Quitar la tarjeta ${i + 1}`} onClick={() => setCards((cs) => cs.filter((x) => x.id !== c.id))}>
                Quitar
              </button>
            </li>
          ))}
        </ol>
        </fieldset>
      )}

      {quiz && !saved && (
        <fieldset disabled={saving} className="flex min-w-0 flex-col gap-2">
          <label className="text-xs text-muted">
            Título del quiz
            <input
              value={quiz.title}
              maxLength={200}
              onChange={(e) => setQuiz({ ...quiz, title: e.target.value })}
              className="mt-0.5 w-full rounded-control border border-line bg-sheet px-2 py-1 text-sm text-ink"
            />
          </label>
          <ol className="flex max-h-96 list-decimal flex-col gap-2 overflow-y-auto pl-5 text-sm">
            {quiz.questions.map((q, i) => (
              <li key={q.id}>
                <p className="text-ink">{q.prompt}</p>
                <p className="text-xs text-muted">Respuesta: {q.options[q.answer]}</p>
                <button
                  type="button"
                  className={btn}
                  aria-label={`Quitar la pregunta ${i + 1}`}
                  onClick={() => setQuiz({ ...quiz, questions: quiz.questions.filter((x) => x.id !== q.id) })}
                >
                  Quitar
                </button>
              </li>
            ))}
          </ol>
        </fieldset>
      )}

      {error && (
        <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
          {error}
          {clave && <> <IrAClave /></>}
        </p>
      )}
      {saved && (p.command === "flashcards" || p.command === "quiz") && (
        <Link href="/app/repaso" className="text-sm text-accent-ink underline">
          Ir a Repaso
        </Link>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {(result?.kind === "text" || (result?.kind === "mermaid" && svg)) && p.onInsert && (
          <button type="button" className={primary} onClick={() => (p.onInsert!(result), close())}>
            Insertar
          </button>
        )}
        {result?.kind === "text" && p.onSaveNote && !saved && (
          <button type="button" className={primary} disabled={saving} onClick={() => save(() => p.onSaveNote!(plainText(result.text).slice(0, 20000), noteId), "Guardada como nota.")}>
            Guardar como nota
          </button>
        )}
        {result?.kind === "flashcards" && !saved && (
          <button
            type="button"
            className={primary}
            disabled={saving || !cards.length || cards.some((c) => !c.front.trim() || !c.back.trim())}
            onClick={() =>
              save(
                () => api.createFlashcards({ items: cards.map((c) => ({ id: c.id, front: c.front.trim(), back: c.back.trim(), origin: "ai", ...origin })) }).then(notifyFlashcardsChanged),
                `${cards.length === 1 ? "Guardada 1 tarjeta" : `Guardadas ${cards.length} tarjetas`}.`,
              )
            }
          >
            {cards.length === 1 ? "Guardar 1 tarjeta" : `Guardar ${cards.length} tarjetas`}
          </button>
        )}
        {quiz && !saved && (
          <button
            type="button"
            className={primary}
            disabled={saving || !quiz.questions.length || !quiz.title.trim()}
            onClick={() =>
              save(() => api.createQuiz({ id: quiz.id, title: quiz.title.trim(), questions: quiz.questions.map((q) => ({ prompt: q.prompt, options: q.options, answer: q.answer, explanation: q.explanation, quote: q.quote })), ...origin }), "Quiz guardado.")
            }
          >
            Guardar quiz
          </button>
        )}
        {vacia && !refs && source.type === "page" && (
          <button type="button" className={primary} onClick={() => (setSource({ type: "page", id: source.id, references: true }), again())}>
            {p.command === "explain" ? "Explicar" : "Resumir"} sus referencias
          </button>
        )}
        {(result || error) && !saved && !vacia && (
          <button type="button" className={btn} onClick={again}>
            {error && !result ? "Reintentar" : "Volver a generar"}
          </button>
        )}
        <button type="button" className={btn} onClick={close}>
          {saved ? "Cerrar" : "Descartar"}
        </button>
      </div>
    </section>
  );
}

/** Markdown simple del modelo → texto para leer (vista previa y notas, que son texto plano). «Insertar» usa el markdown original. */
export function plainText(md: string) {
  return md
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^(\s*)[-*]\s+/gm, "$1• ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)(.+?)\*(?!\w)/g, "$1$2");
}
