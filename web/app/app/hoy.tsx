"use client";

// Página Hoy (fase 7): qué repasar, entregas y exámenes cercanos, lecturas, temas débiles, dudas y racha.
// cacheComponents: al volver a /app el efecto se repite y Hoy se recalcula (el servidor no guarda caché).
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, FLASHCARDS_CHANGED, FOCUS_CHANGED } from "@/lib/api-client";
import type { Id, Task, Today } from "@/lib/api-types";
import { AiPreview } from "./ai-preview";
import { Progress } from "./agenda/agenda";
import { CuadroMateria } from "./color-materia";
import { hrefFor } from "./references";
import { Alert, BTN, type Failure } from "./repaso/repaso";

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const DAY = 86_400_000;
const inDays = (n: number) => (n <= 0 ? "hoy" : n === 1 ? "mañana" : `en ${n} días`);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const CARD = "flex flex-col gap-3 rounded-sheet border border-line bg-sheet p-4";
/** «2026-12-11» → «Jueves, 11 de diciembre» (a mediodía, para que ningún huso cambie el día). */
const fecha = (d: string) => {
  const s = new Date(`${d}T12:00:00`).toLocaleDateString("es", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const EMPTY = "text-sm text-muted";

function Block({ title, wide, children }: { title: string; wide?: boolean; children: React.ReactNode }) {
  const id = `hoy-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className={`${CARD} ${wide ? "lg:col-span-2" : ""}`}>
      <h2 id={id} className="etiqueta">
        {title}
      </h2>
      {children}
    </section>
  );
}

function TaskRow({ t, date, materia, overdue }: { t: Task; date: string; materia?: string; overdue?: boolean }) {
  const days = t.due_date ? Math.round((Date.parse(t.due_date) - Date.parse(date)) / DAY) : 0;
  const kind = t.kind === "exam" ? "Examen" : "Tarea";
  const when = overdue ? `Vencida · ${kind} del ${t.due_date}` : t.due_date ? `${kind} · ${inDays(days)}` : `${kind} · en curso`;
  return (
    <li className="flex items-baseline gap-2 py-1.5 text-sm">
      {t.subject_id && <CuadroMateria id={t.subject_id} />}
      <span className="flex-1">
        {t.title}
        {materia && <span className="text-muted"> · {materia}</span>}
      </span>
      <span className={overdue ? "font-medium text-focus-ink" : "text-muted"}>
        {when}
      </span>
    </li>
  );
}

export function Hoy() {
  const [today, setToday] = useState<Today | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [practice, setPractice] = useState<string | null>(null); // página con la vista previa del quiz abierta
  const [tick, setTick] = useState(0); // «Reintentar» vuelve a pedir
  const [materias, setMaterias] = useState<Record<Id, string>>({}); // nombres para la agenda

  useEffect(() => {
    let live = true; // solo la carga más nueva
    api.listSubjects().then(
      (r) => live && setMaterias(Object.fromEntries(r.items.map((s) => [s.id, s.name]))),
      () => {}, // sin nombres, la agenda se ve igual
    );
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
      <section aria-label="Hoy" className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-8 py-6">
        <h1 className="font-display text-3xl font-medium">Hoy</h1>
        {failure ? <Alert failure={failure} /> : <p className={EMPTY}>Cargando…</p>}
      </section>
    );

  const { review, agenda, readings, weak_topics, doubts, streak } = today;
  const pagesToday = readings.reduce((n, r) => n + r.pages_today, 0);
  return (
    <section aria-label="Hoy" className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-8 py-6">
      <header>
        <p className="etiqueta">Hoy</p>
        <h1 className="mt-1 font-display text-3xl font-medium">{fecha(today.date)}</h1>
      </header>
      {failure && <Alert failure={failure} />}
      <div className="grid gap-4 lg:grid-cols-2">

      <Block title="Repaso" wide>
        {review.due_total ? (
          <>
            <p className="text-sm">
              <span className="cifra mr-1 font-display text-2xl text-ink">{review.due_total}</span>
              {plural(review.due_total, "tarjeta", "tarjetas")} por repasar hoy.
            </p>
            <ul className="flex flex-col divide-y divide-line">
              {review.by_subject.map((s) => (
                <li key={s.subject_id ?? ""} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                  <span className="flex items-center gap-1.5 font-medium">
                    {s.subject_id && <CuadroMateria id={s.subject_id} />}
                    {s.name}
                  </span>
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
        {agenda.overdue.length || agenda.upcoming.length || agenda.doing.length ? (
          <ul className="flex flex-col divide-y divide-line">
            {agenda.overdue.map((t) => (
              <TaskRow key={t.id} t={t} date={today.date} materia={t.subject_id ? materias[t.subject_id] : undefined} overdue />
            ))}
            {agenda.upcoming.map((t) => (
              <TaskRow key={t.id} t={t} date={today.date} materia={t.subject_id ? materias[t.subject_id] : undefined} />
            ))}
            {agenda.doing.map((t) => (
              <TaskRow key={t.id} t={t} date={today.date} materia={t.subject_id ? materias[t.subject_id] : undefined} />
            ))}
          </ul>
        ) : (
          <p className={EMPTY}>Nada pendiente en los próximos días. Agrega tareas y exámenes en la Agenda.</p>
        )}
        <Link href="/app/agenda" className="self-start text-sm text-accent-ink underline underline-offset-2">
          Ir a la agenda
        </Link>
      </Block>

      <Block title="Lecturas">
        {readings.length ? (
          <>
            {pagesToday > 0 && (
              <p className="text-sm">
                <span className="cifra mr-1 font-display text-2xl text-ink">{pagesToday}</span>
                {pagesToday === 1 ? "página leída" : "páginas leídas"} hoy.
              </p>
            )}
            <ul className="flex flex-col divide-y divide-line">
              {readings.map((r) => {
                const days = r.target_date ? Math.round((Date.parse(r.target_date) - Date.parse(today.date)) / DAY) : null;
                return (
                  <li key={r.id} className="flex flex-col gap-1 py-2 text-sm">
                    <span className="flex items-baseline gap-2">
                      {r.subject_id && <CuadroMateria id={r.subject_id} />}
                      {r.document_id && r.document_available ? (
                        <Link href={hrefFor("document", r.document_id)} className="flex-1 font-medium underline underline-offset-2">
                          {r.title}
                        </Link>
                      ) : (
                        <span className="flex-1 font-medium">{r.title}</span>
                      )}
                      {days !== null && (
                        <span className={days < 0 ? "font-medium text-focus-ink" : "text-muted"}>
                          {days < 0 ? `Meta vencida · ${r.target_date}` : `Meta ${inDays(days)}`}
                        </span>
                      )}
                    </span>
                    <span className="flex flex-wrap items-center gap-3">
                      <Progress r={r} />
                      {r.pages_today > 0 && <span className="text-ok">+{plural(r.pages_today, "pág.", "págs.")} hoy</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <p className={EMPTY}>No tienes lecturas en curso. Agrégalas en la Agenda.</p>
        )}
      </Block>

      <Block title="Temas débiles">
        {weak_topics.length ? (
          <ul className="flex flex-col divide-y divide-line">
            {weak_topics.map((w) => {
              const open = practice === w.source.id;
              return (
                <li key={`${w.source.type}:${w.source.id}`} className="flex flex-col gap-2 py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="flex-1 font-medium">{w.source.title}</span>
                    <span className="cifra text-muted">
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
      </div>
    </section>
  );
}
