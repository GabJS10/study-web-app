"use client";

// Página Hoy (fase 7): qué repasar, entregas y exámenes cercanos, temas débiles, dudas y racha.
// cacheComponents: al volver a /app el efecto se repite y Hoy se recalcula (el servidor no guarda caché).
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, FLASHCARDS_CHANGED, FOCUS_CHANGED } from "@/lib/api-client";
import type { Task, Today } from "@/lib/api-types";
import { AiPreview } from "./ai-preview";
import { hrefFor } from "./references";
import { Alert, BTN, type Failure } from "./repaso/repaso";

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const DAY = 86_400_000;
const inDays = (n: number) => (n <= 0 ? "hoy" : n === 1 ? "mañana" : `en ${n} días`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const CARD = "flex flex-col gap-3 rounded-sheet border border-line bg-sheet p-4";
const EMPTY = "text-sm text-muted";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  const id = `hoy-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className={CARD}>
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function TaskRow({ t, date, overdue }: { t: Task; date: string; overdue?: boolean }) {
  const days = t.due_date ? Math.round((Date.parse(t.due_date) - Date.parse(date)) / DAY) : 0;
  const kind = t.kind === "exam" ? "Examen" : "Tarea";
  return (
    <li className="flex items-baseline gap-2 text-sm">
      <span className="flex-1">{t.title}</span>
      <span className={overdue ? "font-medium text-focus-ink" : "text-muted"}>
        {overdue ? `Vencida · ${kind} del ${t.due_date}` : `${kind} · ${inDays(days)}`}
      </span>
    </li>
  );
}

export function Hoy() {
  const [today, setToday] = useState<Today | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [practice, setPractice] = useState<string | null>(null); // página con la vista previa del quiz abierta
  const [tick, setTick] = useState(0); // «Reintentar» vuelve a pedir

  useEffect(() => {
    let live = true; // solo la carga más nueva
    api.today(tz()).then(
      (r) => {
        if (!live) return;
        setToday(r);
        setFailure(null);
        // Si el tema ya no es débil, la vista previa no se reabre sola (y no gasta otra llamada) cuando vuelva a serlo.
        setPractice((p) => (r.weak_topics.some((w) => w.source.id === p) ? p : null));
      },
      (e: Error) => live && setFailure({ message: e.message, retry: () => (setFailure(null), setTick((n) => n + 1)) }),
    );
    return () => {
      live = false;
    };
  }, [tick]);

  // Con Hoy a la vista: un pomodoro terminado o un repaso cambian la racha y las tarjetas que tocan.
  useEffect(() => {
    const reload = () => setTick((n) => n + 1);
    window.addEventListener(FOCUS_CHANGED, reload);
    window.addEventListener(FLASHCARDS_CHANGED, reload);
    return () => {
      window.removeEventListener(FOCUS_CHANGED, reload);
      window.removeEventListener(FLASHCARDS_CHANGED, reload);
    };
  }, []);

  if (!today)
    return (
      <section aria-label="Hoy" className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
        <h1 className="text-2xl font-semibold tracking-tight">Hoy</h1>
        {failure ? <Alert failure={failure} /> : <p className={EMPTY}>Cargando…</p>}
      </section>
    );

  const { review, agenda, weak_topics, doubts, streak } = today;
  return (
    <section aria-label="Hoy" className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Hoy</h1>
      {failure && <Alert failure={failure} />}

      <Block title="Repaso">
        {review.due_total ? (
          <>
            <p className="text-sm">{plural(review.due_total, "tarjeta", "tarjetas")} por repasar hoy.</p>
            <ul className="flex flex-col gap-2">
              {review.by_subject.map((s) => (
                <li key={s.subject_id ?? ""} className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-medium">{s.name}</span>
                  <span className="text-muted">{plural(s.due, "tarjeta", "tarjetas")}</span>
                  {s.next_exam && (
                    <span className="text-focus-ink">
                      {s.next_exam.title} {inDays(s.next_exam.days_left)}
                    </span>
                  )}
                  <Link
                    href={s.subject_id ? `/app/repaso?subject_id=${s.subject_id}` : "/app/repaso"}
                    aria-label={`Empezar repaso de ${s.name}`}
                    className={`${BTN} ml-auto`}
                  >
                    Empezar
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={EMPTY}>No tienes tarjetas para hoy. Crea flashcards desde un subrayado o con /flashcards.</p>
        )}
      </Block>

      <Block title="Agenda">
        {agenda.overdue.length || agenda.upcoming.length ? (
          <ul className="flex flex-col gap-1.5">
            {agenda.overdue.map((t) => (
              <TaskRow key={t.id} t={t} date={today.date} overdue />
            ))}
            {agenda.upcoming.map((t) => (
              <TaskRow key={t.id} t={t} date={today.date} />
            ))}
          </ul>
        ) : (
          <p className={EMPTY}>Nada pendiente en los próximos días. Agrega tareas y exámenes en la Agenda.</p>
        )}
        <Link href="/app/agenda" className="self-start text-sm underline">
          Ir a la agenda
        </Link>
      </Block>

      <Block title="Temas débiles">
        {weak_topics.length ? (
          <ul className="flex flex-col gap-2">
            {weak_topics.map((w) => {
              const open = practice === w.source.id;
              return (
                <li key={`${w.source.type}:${w.source.id}`} className="flex flex-col gap-2 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 font-medium">{w.source.title}</span>
                    <span className="text-muted">
                      {w.correct} de {w.attempts} aciertos ({Math.round((w.correct / w.attempts) * 100)} %)
                    </span>
                    {w.source.type === "page" ? (
                      <button
                        type="button"
                        aria-expanded={open}
                        aria-label={`Practicar ${w.source.title}`}
                        onClick={() => setPractice(open ? null : w.source.id)}
                        className={BTN}
                      >
                        Practicar
                      </button>
                    ) : (
                      <Link href={hrefFor("document", w.source.id)} aria-label={`Abrir ${w.source.title}`} className={BTN}>
                        Abrir
                      </Link>
                    )}
                  </div>
                  {open && <AiPreview command="quiz" source={{ type: "page", id: w.source.id }} onClose={() => setPractice(null)} />}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className={EMPTY}>Sin temas débiles. Responde quizzes y repasa tarjetas para ver qué te cuesta.</p>
        )}
      </Block>

      <Block title="Dudas">
        {doubts.length ? (
          <ul className="flex flex-col gap-1.5 text-sm">
            {doubts.map((d) => (
              <li key={d.document_id}>
                <Link href={hrefFor("document", d.document_id)} className="underline">
                  {d.title}: {plural(d.count, "duda sin nota", "dudas sin nota")}
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={EMPTY}>Sin dudas pendientes. Subraya en rojo lo que no entiendas.</p>
        )}
      </Block>

      <Block title="Racha">
        {streak.days ? (
          <p className="text-sm">
            Llevas {plural(streak.days, "día seguido", "días seguidos")} · {streak.focus_minutes_today} min de pomodoro hoy
            {!streak.studied_today && <span className="text-muted"> (estudia hoy para no perderla)</span>}
          </p>
        ) : (
          <p className={EMPTY}>
            Todavía no tienes racha. Haz un pomodoro, repasa tarjetas o responde un quiz. {streak.focus_minutes_today} min de pomodoro hoy.
          </p>
        )}
      </Block>
    </section>
  );
}
