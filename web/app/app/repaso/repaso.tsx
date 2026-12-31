"use client";

// Repaso (fase 6): las tarjetas que vencen hoy (FSRS en el servidor) y los quizzes guardados.
// cacheComponents: al volver a esta ruta los efectos se repiten y el repaso empieza de nuevo con lo que vence.
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState, ViewTransition } from "react";
import { v7 } from "uuid";
import { api, notifyFlashcardsChanged } from "@/lib/api-client";
import type { AttemptResult, Flashcard, FlashcardRating, Id, Quiz, QuizSummary, Subject } from "@/lib/api-types";
import { CuadroMateria } from "../color-materia";
import { hrefFor } from "../references";

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const RATINGS: [FlashcardRating, string, string][] = [
  [1, "Otra vez", "text-err"],
  [2, "Difícil", "text-warn"],
  [3, "Bien", "text-accent-ink"],
  [4, "Fácil", "text-ok"],
];
export const BTN = "inline-flex h-[30px] items-center rounded-control border border-line bg-sheet px-3 text-sm hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50";
export const PRIMARY = "inline-flex h-[30px] items-center gap-1 rounded-control bg-accent px-3 text-sm font-medium text-on-accent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50";

export type Failure = { message: string; retry?: () => void }; // sin retry: reintentar no cambiaría nada

export function Alert({ failure }: { failure: Failure }) {
  return (
    <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
      {failure.message}{" "}
      {failure.retry && (
        <button type="button" onClick={failure.retry} className="underline">
          Reintentar
        </button>
      )}
    </p>
  );
}

/** Escribiendo en un campo, las teclas son del campo; el espacio sobre un botón o enlace es de ese control. */
const typing = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
const onControl = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('button, a[href], [role="button"], [role="tab"]');

function Cards({ subjectId }: { subjectId: Id }) {
  const [cards, setCards] = useState<Flashcard[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  // Un id y una hora por tarjeta: reintentar tras un fallo manda lo mismo y el servidor reconoce el repaso ya guardado.
  const attempt = useRef({ id: v7(), at: "" }); // ref: «Reintentar» guarda un cierre viejo y debe ver la hora ya fijada
  const focusNext = useRef(false);
  const showBtn = useRef<HTMLButtonElement>(null);
  const endMsg = useRef<HTMLParagraphElement>(null);

  // `after` vacío: la primera página, y el repaso empieza de nuevo (también al volver a la ruta: el efecto se repite).
  const seq = useRef(0);
  const load = useCallback(
    (after = "") => {
      const n = ++seq.current; // solo la carga más nueva
      api.listFlashcards({ due: "today", tz: tz(), ...(subjectId && { subject_id: subjectId }), ...(after && { cursor: after }) }).then(
        (r) => {
          if (n !== seq.current) return;
          if (after) setCards((cs) => [...(cs ?? []), ...r.items]);
          else {
            setCards(r.items);
            setIdx(0);
            setReviewed(0);
            setRevealed(false);
          }
          setCursor(r.next_cursor ?? null);
          setFailure(null);
        },
        (e: Error) => n === seq.current && setFailure({ message: e.message, retry: () => (setFailure(null), load(after)) }),
      );
    },
    [subjectId],
  );
  useEffect(() => load(), [load]);

  const card = cards?.[idx];

  function rate(rating: FlashcardRating) {
    if (!card || busy || !cards) return;
    setBusy(true);
    setFailure(null);
    const a = attempt.current;
    a.at ||= new Date().toISOString();
    const done = () => {
      // En una transición: la tarjeta calificada sale hacia la izquierda y entra la siguiente (ViewTransition).
      startTransition(() => {
        setIdx(idx + 1);
        setReviewed((n) => n + 1);
        setRevealed(false);
        setBusy(false); // en la misma transición: sin un render intermedio con la tarjeta vieja y busy en false
      });
      attempt.current = { id: v7(), at: "" };
      focusNext.current = true;
      notifyFlashcardsChanged();
      // Se terminó esta página y hay más: la siguiente.
      if (idx + 1 >= cards.length && cursor) load(cursor);
    };
    api.reviewFlashcard(card.id, { id: a.id, rating, reviewed_at: a.at }).then(done, (e: Error & { code?: string }) => {
      // Ese id ya existe con otra nota: un envío anterior sí se guardó, así que la tarjeta ya está calificada.
      if (e.code === "id_conflict") return done();
      setBusy(false);
      setFailure({ message: e.message, retry: () => rate(rating) });
    });
  }

  // Tras calificar, el foco va a la tarjeta siguiente (o al mensaje final): no se queda en un botón que ya no está.
  useEffect(() => {
    if (!focusNext.current || busy) return;
    const el = showBtn.current ?? (cursor ? null : endMsg.current);
    if (!el) return;
    focusNext.current = false;
    el.focus();
  });

  // useLayoutEffect: el atajo ya responde en cuanto la tarjeta está en pantalla (un useEffect llega un poco después).
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || typing(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === " " && !revealed && !onControl(e.target)) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        rate(Number(e.key) as FlashcardRating);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // sin dependencias: se vuelve a suscribir en cada render y siempre ve la tarjeta y el estado de ahora

  return (
    <div className="flex flex-col gap-4">
      <p ref={endMsg} tabIndex={-1} aria-live="polite" className="cifra text-sm text-muted">
        {!cards
          ? failure
            ? ""
            : "Cargando tarjetas…"
          : card
            ? `Tarjeta ${idx + 1} de ${cards.length}${cursor ? "+" : ""}`
            : cursor
              ? "Cargando más tarjetas…"
              : `Nada más por hoy. Repasaste ${reviewed} ${reviewed === 1 ? "tarjeta" : "tarjetas"}.`}
      </p>
      {failure && <Alert failure={failure} />}
      {card && (
        <ViewTransition key={card.id} enter="tarjeta-entra" exit="tarjeta-sale" default="none">
        <article aria-label="Tarjeta" className="flex min-h-72 flex-col gap-5 rounded-sheet border border-line bg-sheet px-8 py-7 shadow-sheet">
          <p className="whitespace-pre-wrap font-read text-2xl leading-snug">{card.front}</p>
          {revealed ? (
            <>
              <p className="aparece-baja whitespace-pre-wrap border-t border-dashed border-line pt-5 font-read text-lg leading-relaxed text-ink-2">{card.back}</p>
              <div role="group" aria-label="Calificar" className="mt-auto grid grid-cols-2 gap-2 sm:grid-cols-4">
                {RATINGS.map(([r, label, tone]) => (
                  <button
                    key={r}
                    type="button"
                    disabled={busy}
                    onClick={() => rate(r)}
                    aria-keyshortcuts={String(r)}
                    className={`rounded-block border border-line bg-sheet px-3 py-2 text-sm font-medium hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 ${tone}`}
                  >
                    {label} <span className="cifra font-normal text-muted">({r})</span>
                  </button>
                ))}
              </div>
            </>
          ) : (
            <button ref={showBtn} type="button" onClick={() => setRevealed(true)} aria-keyshortcuts="Space" className={`${PRIMARY} self-start`}>
              Mostrar respuesta <kbd className="cifra text-xs">(espacio)</kbd>
            </button>
          )}
          <p className="text-xs text-muted">
            {card.source_trashed ? (
              "Origen en la papelera"
            ) : card.highlight_id || card.page_id ? (
              <Link href={card.highlight_id ? hrefFor("highlight", card.highlight_id) : hrefFor("page", card.page_id!)} className="underline">
                Ir al origen
              </Link>
            ) : null}
          </p>
        </article>
        </ViewTransition>
      )}
    </div>
  );
}

function QuizRun({ quiz, onBack }: { quiz: Quiz; onBack: () => void }) {
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<AttemptResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const idx = answers.length;
  const [choice, setChoice] = useState<number | null>(null);
  const q = quiz.questions[idx] ?? quiz.questions[quiz.questions.length - 1];
  const last = idx === quiz.questions.length - 1;

  // Un id por intento: reintentar o volver a pulsar «Terminar» tras un fallo no lo guarda dos veces.
  const [attemptId, setAttemptId] = useState(() => v7());
  function finish(all: number[], id = attemptId) {
    setBusy(true);
    setFailure(null);
    api.createAttempt(quiz.id, { id, answers: all }).then(
      (r) => {
        setResult(r);
        setBusy(false);
      },
      (e: Error) => {
        setBusy(false);
        setFailure({ message: e.message, retry: () => finish(all, id) });
      },
    );
  }
  const next = () => {
    if (choice === null) return;
    if (last) return finish([...answers, choice]);
    setAnswers([...answers, choice]);
    setChoice(null);
  };
  const restart = () => {
    setAttemptId(v7());
    setAnswers([]);
    setChoice(null);
    setResult(null);
  };

  if (result)
    return (
      <section aria-label={`Resultado de ${quiz.title}`} className="flex flex-col gap-4">
        <p aria-live="polite" className="text-lg font-medium">
          {result.score} de {result.total} correctas
        </p>
        <ol className="flex flex-col gap-3">
          {quiz.questions.map((qq, i) => {
            const mine = result.attempt.answers[i];
            const ok = mine === result.correct[i];
            return (
              <li key={i} className="flex flex-col gap-1 rounded-block border border-line bg-sheet p-3 text-sm">
                <p className="font-medium">
                  {ok ? "✓" : "✗"} {qq.prompt}
                </p>
                {!ok && <p className="text-ink-2">Tu respuesta: {qq.options[mine] ?? "—"}</p>}
                <p>Correcta: {qq.options[result.correct[i]]}</p>
                <p className="text-ink-2">{qq.explanation}</p>
                <blockquote className="border-l-2 border-line pl-2 text-muted">{qq.quote}</blockquote>
              </li>
            );
          })}
        </ol>
        <div className="flex gap-2">
          <button type="button" onClick={restart} className={PRIMARY}>
            Repetir
          </button>
          <button type="button" onClick={onBack} className={BTN}>
            Volver a los quizzes
          </button>
        </div>
      </section>
    );

  return (
    <section aria-label={quiz.title} className="flex flex-col gap-4">
      <p aria-live="polite" className="cifra text-sm text-muted">
        Pregunta {Math.min(idx + 1, quiz.questions.length)} de {quiz.questions.length}
      </p>
      {failure && <Alert failure={failure} />}
      <fieldset role="radiogroup" aria-labelledby={`q-${idx}`} className="flex flex-col gap-2 rounded-sheet border border-line bg-sheet p-6 shadow-sheet">
        <legend id={`q-${idx}`} className="font-read text-xl">
          {q.prompt}
        </legend>
        {q.options.map((o, i) => (
          <label key={i} className="flex items-center gap-2 rounded-control px-2 py-1.5 hover:bg-soft has-checked:bg-accent-soft">

            <input type="radio" name={`q-${idx}`} checked={choice === i} onChange={() => setChoice(i)} />
            {o}
          </label>
        ))}
      </fieldset>
      <div className="flex gap-2">
        <button type="button" disabled={choice === null || busy} onClick={next} className={PRIMARY}>
          {last ? "Terminar" : "Siguiente"}
        </button>
        <button type="button" onClick={onBack} className={BTN}>
          Salir
        </button>
      </div>
    </section>
  );
}

function Quizzes({ subjectId }: { subjectId: Id }) {
  const [items, setItems] = useState<QuizSummary[] | null>(null);
  const [open, setOpen] = useState<Quiz | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  const [reload, setReload] = useState(0); // «Reintentar» y volver de un quiz (puntaje nuevo)

  useEffect(() => {
    let live = true;
    api.listQuizzes(subjectId || undefined).then(
      (r) => {
        if (!live) return;
        setItems(r.items);
        setFailure(null);
      },
      (e: Error) => live && setFailure({ message: e.message, retry: () => (setFailure(null), setReload((n) => n + 1)) }),
    );
    return () => {
      live = false;
    };
  }, [subjectId, reload]);

  function start(id: Id) {
    setFailure(null);
    api.getQuiz(id).then(setOpen, (e: Error) => setFailure({ message: e.message, retry: () => start(id) }));
  }

  const back = () => {
    setOpen(null);
    setReload((n) => n + 1);
  };
  if (open) return <QuizRun quiz={open} onBack={back} />;
  return (
    <div className="flex flex-col gap-3">
      <p aria-live="polite" className="text-sm text-muted">
        {!items ? (failure ? "" : "Cargando quizzes…") : items.length ? "" : "Todavía no hay quizzes. Créalos con /quiz en una página."}
      </p>
      {failure && <Alert failure={failure} />}
      <ul className="flex flex-col gap-2">
        {items?.map((q) => (
          <li key={q.id}>
            <button type="button" onClick={() => start(q.id)} className="flex w-full items-center gap-3 rounded-block border border-line bg-sheet px-4 py-2.5 text-left hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
              <span className="flex-1 font-medium">{q.title}</span>
              {q.last_attempt && (
                <span className="text-xs text-muted">
                  Último intento: {q.last_attempt.score} de {q.last_attempt.total}
                </span>
              )}{" "}
              <span className="w-20 text-right text-xs text-muted">
                {q.question_count} {q.question_count === 1 ? "pregunta" : "preguntas"}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function Repaso() {
  const [subjects, setSubjects] = useState<Subject[] | null>(null); // null: aún no llegan; [] si fallaron
  // ?subject_id= (desde «Empezar» en Hoy) abre ya filtrado. Activity repite el efecto al volver a mostrar la ruta,
  // así que «Empezar» aplica su materia aunque la URL sea la misma y antes se eligiera «Todas».
  const param = useSearchParams().get("subject_id") ?? "";
  const [picked, setPicked] = useState(param);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- debe repetirse al volver a mostrar la ruta (Activity)
    setPicked(param);
  }, [param]);
  // Un id inválido, ajeno o borrado cae a «Todas»: lo que muestra el selector es lo que se filtra.
  const want = picked.toLowerCase();
  const subjectId = UUID.test(want) && (!subjects || subjects.some((s) => s.id === want)) ? want : "";
  // La pestaña va en la URL (?tab=quizzes): se conserva al recargar y se puede compartir.
  const tabParam = useSearchParams().get("tab") === "quizzes" ? "quizzes" : "cards";
  const [tab, setTab] = useState<"cards" | "quizzes">(tabParam);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- como `picked`: se repite al volver a mostrar la ruta
    setTab(tabParam);
  }, [tabParam]);
  function chooseTab(k: "cards" | "quizzes") {
    setTab(k);
    const url = new URL(window.location.href);
    if (k === "quizzes") url.searchParams.set("tab", k);
    else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url);
  }

  useEffect(() => {
    api.listSubjects().then((r) => setSubjects(r.items), () => setSubjects([])); // sin materias se repasa todo
  }, []);

  return (
    <section aria-label="Repaso" className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-8 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="flex-1 font-display text-4xl font-medium">Repaso</h1>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Materia
          {subjectId && <CuadroMateria id={subjectId} />}
          <select value={subjectId} onChange={(e) => setPicked(e.target.value)} className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink">
            <option value="">Todas</option>
            {subjects?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div role="tablist" aria-label="Qué repasar" className="flex gap-1 border-b border-line">
        {(
          [
            ["cards", "Tarjetas"],
            ["quizzes", "Quizzes"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => chooseTab(k)}
            className={`-mb-px border-b-2 px-3 py-1.5 text-sm transition-colors duration-(--dur-1) ${tab === k ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={tab === "cards" ? "Tarjetas" : "Quizzes"}>
        {tab === "cards" ? <Cards key={subjectId} subjectId={subjectId} /> : <Quizzes key={subjectId} subjectId={subjectId} />}
      </div>
    </section>
  );
}
