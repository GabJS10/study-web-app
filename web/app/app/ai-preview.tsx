"use client";

// Vista previa de un comando con IA (fase 6): muestra el borrador en vivo y nada entra en la página ni se guarda
// sin que el estudiante lo acepte. La usan el editor (menú /) y el lector (menú del subrayado).
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, ApiRequestError, commandStream } from "@/lib/api-client";
import type { CommandName, CommandResult, CommandSource, Id, QuizQuestion } from "@/lib/api-types";
import { renderMermaid } from "@/lib/mermaid";
import { notice } from "./assistant";

const TITLE: Record<CommandName, string> = { summarize: "Resumen", explain: "Explicación", mindmap: "Mapa conceptual", flashcards: "Tarjetas", quiz: "Quiz" };
const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const btn = "rounded-control border border-line px-2.5 py-1 text-sm text-ink-2 hover:text-ink disabled:opacity-50";
const primary = "rounded-control bg-accent px-2.5 py-1 text-sm font-medium text-on-accent disabled:opacity-50";

export type Insertable = Extract<CommandResult, { kind: "text" } | { kind: "mermaid" }>;
type Card = { id: Id; front: string; back: string };
type Question = QuizQuestion & { id: Id };

function failure(e: unknown) {
  if (e instanceof ApiRequestError && e.code === "rate_limited") return notice(e);
  if (e instanceof ApiRequestError && e.code === "too_large") return "La página es muy larga: elige algunos bloques.";
  return "No se pudo generar.";
}

export function AiPreview(p: {
  command: CommandName;
  source: CommandSource;
  /** Antes de pedir el comando (el editor guarda lo pendiente: el servidor lee el texto guardado). */
  prepare?: () => Promise<unknown>;
  /** Editor: texto o mapa aceptado. */
  onInsert?: (r: Insertable) => void;
  /** Lector: «Guardar como nota» de una explicación. */
  onSaveNote?: (text: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const [run, setRun] = useState(() => v7());
  const [text, setText] = useState("");
  const [result, setResult] = useState<CommandResult | null>(null);
  const [error, setError] = useState("");
  const [cards, setCards] = useState<Card[]>([]);
  const [quiz, setQuiz] = useState<{ id: Id; title: string; questions: Question[] } | null>(null);
  const [svg, setSvg] = useState("");
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const started = useRef("");
  const svgId = useId().replace(/:/g, "");
  const origin = p.source.type === "page" ? { page_id: p.source.id } : { highlight_id: p.source.id };

  useEffect(() => {
    // El efecto se repite (StrictMode, y Activity al volver a mostrar la ruta): el mismo pedido no se repite, y sus
    // eventos siguen llegando. Solo se descartan los de un pedido anterior («Volver a generar»).
    if (started.current === run) return;
    started.current = run;
    const live = () => started.current === run;
    const fail = (e: unknown) => live() && setError(failure(e));
    (async () => {
      await p.prepare?.();
      await commandStream({ id: run, command: p.command, source: p.source, tz: tz() }, (ev) => {
        if (!live()) return;
        if (ev.event === "token") setText((t) => t + ev.data.text);
        else if (ev.event === "error") fail(new ApiRequestError(500, ev.data.code, ev.data.message));
        else if (ev.event === "done") {
          const r = ev.data.result;
          setResult(r);
          // Los ids se fijan al llegar: reintentar «Guardar» no duplica.
          if (r.kind === "flashcards") setCards(r.items.map((c) => ({ ...c, id: v7() })));
          if (r.kind === "quiz") setQuiz({ id: v7(), title: r.title, questions: r.questions.map((q) => ({ ...q, id: v7() })) });
          if (r.kind === "mermaid")
            renderMermaid(`ai-${svgId}`, r.code).then(
              (s) => live() && setSvg(s),
              (e: Error) => live() && setError(`El mapa no se pudo dibujar: ${e.message || "código inválido"}`),
            );
        }
      });
    })().catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- un pedido por `run`; el origen no cambia mientras el panel está abierto
  }, [run]);

  function again() {
    setText("");
    setResult(null);
    setError("");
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

  const status = error ? "" : result ? (saved || "Listo.") : "Generando…";
  const shown = plainText(result?.kind === "text" ? result.text : text);

  return (
    <section aria-label={`${TITLE[p.command]} con IA`} className="flex flex-col gap-2 rounded-block border border-line bg-sheet p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{TITLE[p.command]}</h3>
        <span aria-live="polite" className="font-mono text-xs text-muted">
          {status}
        </span>
      </div>

      {(p.command === "summarize" || p.command === "explain") && shown && <p className="max-h-80 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{shown}</p>}
      {svg && <div className="flex max-h-80 justify-center overflow-auto" dangerouslySetInnerHTML={{ __html: svg }} />}

      {result?.kind === "flashcards" && !saved && (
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
                  onChange={(e) => setCards((cs) => cs.map((x) => (x.id === c.id ? { ...x, front: e.target.value } : x)))}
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
                  onChange={(e) => setCards((cs) => cs.map((x) => (x.id === c.id ? { ...x, back: e.target.value } : x)))}
                  className="mt-0.5 w-full rounded-control border border-line bg-sheet px-2 py-1 text-sm text-ink"
                />
              </label>
              <button type="button" className={`${btn} self-end`} aria-label={`Quitar la tarjeta ${i + 1}`} onClick={() => setCards((cs) => cs.filter((x) => x.id !== c.id))}>
                Quitar
              </button>
            </li>
          ))}
        </ol>
      )}

      {quiz && !saved && (
        <div className="flex flex-col gap-2">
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
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-control border border-focus-line bg-focus-bg px-3 py-2 text-sm text-focus-ink">
          {error}
        </p>
      )}
      {saved && (p.command === "flashcards" || p.command === "quiz") && (
        <Link href="/app/repaso" className="text-sm text-accent-ink underline">
          Ir a Repaso
        </Link>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {(result?.kind === "text" || (result?.kind === "mermaid" && svg)) && p.onInsert && (
          <button type="button" className={primary} onClick={() => (p.onInsert!(result), p.onClose())}>
            Insertar
          </button>
        )}
        {result?.kind === "text" && p.onSaveNote && !saved && (
          <button type="button" className={primary} disabled={saving} onClick={() => save(() => p.onSaveNote!(plainText(result.text).slice(0, 20000)), "Guardada como nota.")}>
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
                () => api.createFlashcards({ items: cards.map((c) => ({ id: c.id, front: c.front.trim(), back: c.back.trim(), origin: "ai", ...origin })) }),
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
        {(result || error) && !saved && (
          <button type="button" className={btn} onClick={again}>
            {error && !result ? "Reintentar" : "Volver a generar"}
          </button>
        )}
        <button type="button" className={btn} onClick={p.onClose}>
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
