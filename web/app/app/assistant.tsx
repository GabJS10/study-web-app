"use client";

// Panel del asistente (fases 3 y 4): pregunta a un libro, un cuaderno, una Sala o toda la biblioteca y responde en vivo con citas.
// Diseño aprobado: lienzo, pantalla 2 (panel a la derecha, citas como etiquetas mono, cupo semanal abajo).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { startTransition, useCallback, useEffect, useRef, useState, ViewTransition } from "react";
import { v7 } from "uuid";
import { api, ApiRequestError, askStream, LIBRARY_CHANGED } from "@/lib/api-client";
import type { AskScope, Citation, Id, Quota, Subject } from "@/lib/api-types";
import { CuadroMateria } from "./color-materia";
import { CHAT, Icono } from "./icono";
import { confirmar } from "./confirmar";
import { openPageContext, PAGE_OPEN } from "./pomodoro";

type Turn = { id: Id; question: string; answer: string; found: boolean | null; citations: Citation[]; stage?: string };

const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** «Preguntar» desde un subrayado (fase 6): abre el asistente sobre ese documento con el subrayado adjunto. */
type AskAbout = { document_id: Id; highlight: { id: Id; text: string; ids?: Id[] } };
const ASK_ABOUT = "estudio:ask-about";
export const askAbout = (d: AskAbout) => window.dispatchEvent(new CustomEvent<AskAbout>(ASK_ABOUT, { detail: d }));
/** «Preguntar al asistente» desde Buscar: abre el panel con la pregunta escrita. No la envía: cuesta dinero. */
type Pregunta = { question: string; subjectId: Id | "" };
const PREGUNTA = "estudio:preguntar";
export const preguntarAlAsistente = (p: Pregunta) => window.dispatchEvent(new CustomEvent<Pregunta>(PREGUNTA, { detail: p }));
/** Valores de «Buscar en»: lo abierto, toda la biblioteca, o una Sala por su id. */
const AQUI = "aqui";
const BIBLIOTECA = "biblioteca";
const SALA = "sala:";
const STAGE = { searching: "Buscando en tus apuntes…", answering: "Escribiendo la respuesta…" } as const;

/** Aviso en palabras para los errores que el estudiante puede entender (429, 503, sin conexión). */
export function notice(e: unknown) {
  if (!(e instanceof ApiRequestError)) return "No se pudo preguntar al asistente.";
  if (e.code === "rate_limited") {
    const d = e.details as { retry_after_seconds?: number; weekly_used?: number; weekly_limit?: number; resets_at?: string } | undefined;
    if (d?.weekly_limit && d.weekly_used !== undefined && d.weekly_used >= d.weekly_limit && d.resets_at)
      return `Usaste tus ${d.weekly_limit} preguntas de esta semana. Se reinician el ${new Date(d.resets_at).toLocaleString("es", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}.`;
    return `Vas muy rápido: espera ${Math.max(1, Math.ceil(d?.retry_after_seconds ?? 60))} s y vuelve a preguntar.`;
  }
  if (e.code === "ai_unavailable") return "El asistente no está disponible en este momento. Tus apuntes siguen funcionando; inténtalo más tarde.";
  if (e.code === "offline") return "Sin conexión con el servidor.";
  return e.message;
}
/** Falta la clave de OpenRouter o no sirve: el aviso lleva a Perfil, donde se pone. */
export const esDeClave = (e: unknown) => e instanceof ApiRequestError && (e.code === "ai_key_missing" || e.code === "ai_key_rejected");
export const IrAClave = ({ onClick }: { onClick?: () => void }) => (
  <Link href="/app/perfil#clave" onClick={onClick} className="font-medium underline">
    Ir a mi clave
  </Link>
);

export function Assistant() {
  const [open, setOpen] = useState(false);
  const cerrar = () => startTransition(() => setOpen(false));
  const [page, setPage] = useState(openPageContext);
  const [subjects, setSubjects] = useState<Subject[] | null>(null); // null: aún no llegan
  const [elegido, setElegido] = useState<string | null>(null); // «Buscar en»; null: lo propio de la pantalla
  const cita = useRef<Id | null>(null); // el documento de la cita que se acaba de abrir
  const [titles, setTitles] = useState<Map<Id, string>>(new Map());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [escrita, setEscrita] = useState(0);
  const campo = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState<Pick<Quota, "weekly_used" | "weekly_limit"> | null>(null);
  const [alert, setAlert] = useState<{ text: string; clave: boolean } | null>(null);
  const avisar = (e: unknown) => setAlert({ text: notice(e), clave: esDeClave(e) });
  const [about, setAbout] = useState<AskAbout | null>(null);

  // Con una respuesta a medias no se cambia de conversación: lo que piden Buscar o un subrayado espera a que termine.
  const ocupado = useRef(false);
  const luego = useRef<string | null | undefined>(undefined); // undefined: nada espera
  const buscarEn = (v: string | null) => (ocupado.current ? void (luego.current = v) : setElegido(v));
  function ocupar(v: boolean) {
    ocupado.current = v;
    setBusy(v);
    if (v || luego.current === undefined) return;
    setElegido(luego.current);
    luego.current = undefined;
  }
  // En otra pantalla «Buscar en» vuelve a lo suyo, salvo al abrir una cita: la conversación de donde salió sigue a la vista.
  const ruta = usePathname();
  useEffect(() => {
    const c = cita.current;
    cita.current = null;
    luego.current = undefined;
    if (!c || ruta !== `/app/d/${c}`) setElegido(null);
  }, [ruta]);
  useEffect(() => {
    // Al cambiar de pantalla se suelta el subrayado adjunto: era de ese documento.
    const sync = () => (setPage({ ...openPageContext() }), setAbout(null));
    window.addEventListener(PAGE_OPEN, sync);
    const ask = (e: Event) => (setAbout((e as CustomEvent<AskAbout>).detail), buscarEn(null), setOpen(true));
    window.addEventListener(ASK_ABOUT, ask);
    return () => (window.removeEventListener(PAGE_OPEN, sync), window.removeEventListener(ASK_ABOUT, ask));
  }, []);
  useEffect(() => {
    const escribir = async (e: Event) => {
      const p = (e as CustomEvent<Pregunta>).detail;
      setOpen(true);
      setEscrita((n) => n + 1);
      // Lo que estaba a medias no se pierde sin permiso.
      const pendiente = about || (question.trim() && question !== p.question);
      if (pendiente) {
        const cambiar = await confirmar("Tienes una pregunta sin enviar en el asistente. ¿Cambiarla por la de la búsqueda?", "Cambiar");
        campo.current?.focus(); // la ventana lo devolvió a donde estaba antes de abrirse el panel
        if (!cambiar) return;
      }
      setAbout(null);
      buscarEn(p.subjectId ? SALA + p.subjectId : BIBLIOTECA);
      setQuestion(p.question);
    };
    window.addEventListener(PREGUNTA, escribir);
    return () => window.removeEventListener(PREGUNTA, escribir);
  }, [question, about]);
  // La pregunta que llega de Buscar deja el foco en su campo: solo falta Enter.
  useEffect(() => {
    if (escrita) campo.current?.focus();
  }, [escrita]);
  // Lo abierto: un libro en el lector (esté o no en una Sala) o un cuaderno. Una Sala es una opción más de la lista.
  const libro = about?.document_id ?? page.document_id;
  const aqui: AskScope | null = libro ? { type: "document", id: libro } : page.page_id ? { type: "page", id: page.page_id } : null;
  const pedido = elegido ?? (aqui ? AQUI : page.subject_id ? SALA + page.subject_id : BIBLIOTECA);
  const perdida = pedido.startsWith(SALA) && pedido !== SALA + page.subject_id && subjects && !subjects.some((s) => SALA + s.id === pedido); // borrada mientras tanto; la de la pantalla existe
  const valor = perdida ? BIBLIOTECA : pedido;
  const subjectId = valor.startsWith(SALA) ? valor.slice(SALA.length) : null;
  const scope: AskScope = subjectId ? { type: "subject", id: subjectId } : valor === AQUI && aqui ? aqui : { type: "library" };
  const scopeKey = scope.type === "library" ? "library" : `${scope.type}:${scope.id}`;

  useEffect(() => {
    if (!open) return;
    const cargar = () => api.listSubjects().then((r) => setSubjects(r.items), () => {});
    cargar();
    window.addEventListener(LIBRARY_CHANGED, cargar);
    api.getQuota(tz()).then(setQuota, () => {});
    return () => window.removeEventListener(LIBRARY_CHANGED, cargar);
  }, [open]);

  const sent = useRef(new Set<Id>()); // preguntas enviadas en este alcance
  const alcance = useRef(scopeKey); // el alcance a la vista: un borrado que termina después de cambiarlo no toca el nuevo
  useEffect(() => void (alcance.current = scopeKey), [scopeKey]);
  const soltarCarga = useRef(() => {}); // descarta el historial que todavía no llegó (al borrar el chat)
  const aLaVista = useRef(""); // alcance de la conversación a la vista: al cambiarlo se vacía, sin esperar al historial nuevo
  const [cargado, setCargado] = useState(""); // alcance cuyo historial está a la vista: solo ese se puede borrar
  useEffect(() => {
    if (!open) return;
    sent.current = new Set();
    let live = true; // el historial de un alcance anterior que llega tarde no pisa al actual
    soltarCarga.current = () => void (live = false);
    const key = scopeKey;
    if (aLaVista.current !== key) {
      aLaVista.current = key;
      setTurns([]);
    }
    api
      .listAssistantMessages(scope)
      .then((r) => {
        if (!live) return;
        const old: Turn[] = r.items.toReversed().map((m) => ({ id: m.id, question: m.question, answer: m.answer ?? "", found: m.found, citations: m.citations }));
        // Si el historial llega tarde, las preguntas ya enviadas (en vivo) se quedan al final.
        setTurns((ts) => [...old, ...ts.filter((t) => sent.current.has(t.id) && !old.some((o) => o.id === t.id))]);
        setCargado(key);
      })
      .catch(() => {});
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scopeKey resume el alcance
  }, [open, scopeKey]);

  useEffect(() => {
    if (!open) return;
    api.listDocuments().then((r) => setTitles(new Map(r.items.map((d) => [d.id, d.title]))), () => {});
  }, [open]);

  const update = useCallback((id: Id, patch: (t: Turn) => Partial<Turn>) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch(t) } : t))), []);

  // Borra de la base la conversación del alcance actual: no se puede deshacer, así que se confirma.
  async function borrar() {
    if (busy || !(await confirmar("¿Borrar esta conversación? No se puede deshacer.", "Borrar"))) return;
    const key = scopeKey;
    if (alcance.current !== key) return; // con la pregunta abierta se cambió de pantalla («atrás» del navegador)
    soltarCarga.current(); // un historial que llegue después del borrado traería lo borrado
    ocupar(true); // ni enviar ni otro borrado mientras tanto
    try {
      await api.clearAssistantMessages(scope);
      if (alcance.current !== key) return;
      soltarCarga.current(); // también una carga que empezó durante el borrado (al cerrar y abrir el panel)
      sent.current = new Set();
      setTurns([]);
    } catch (err) {
      avisar(err);
    } finally {
      ocupar(false);
    }
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || busy) return;
    const id = v7();
    ocupar(true);
    setAlert(null);
    setQuestion("");
    const highlightId = about?.highlight.id;
    const highlightIds = about?.highlight.ids; // una selección de varias páginas: todos sus subrayados
    sent.current.add(id);
    setTurns((ts) => [...ts, { id, question: q, answer: "", found: null, citations: [] }]);
    // La pregunta no se pierde, ni pisa la que se escribió después. Si alcanzó a llegar parte de la respuesta, se queda.
    const devolver = () => {
      setTurns((ts) => ts.filter((t) => t.id !== id || t.answer));
      setQuestion((actual) => (actual.trim() ? actual : q));
    };
    try {
      await askStream({ id, scope, question: q, tz: tz(), ...(highlightIds ? { highlight_ids: highlightIds } : highlightId && { highlight_id: highlightId }) }, (ev) => {
        if (ev.event === "status") update(id, () => ({ stage: STAGE[ev.data.stage] }));
        else if (ev.event === "token") update(id, (t) => ({ answer: t.answer + ev.data.text, stage: undefined }));
        else if (ev.event === "citations") update(id, () => ({ citations: ev.data.items }));
        else if (ev.event === "done") {
          update(id, () => ({ found: ev.data.found, stage: undefined }));
          setQuota(ev.data.quota);
        } else if (ev.event === "error") {
          update(id, () => ({ stage: undefined }));
          const err = new ApiRequestError(500, ev.data.code, ev.data.message);
          avisar(err);
          if (esDeClave(err)) devolver(); // se arregla en Perfil y se vuelve a enviar
        }
      });
    } catch (err) {
      devolver();
      avisar(err);
    } finally {
      ocupar(false);
    }
  }

  return (
    <>
      <button
        onClick={() => (open ? cerrar() : setOpen(true))}
        aria-expanded={open}
        className="flex h-[30px] items-center gap-2 rounded-control border border-line bg-sheet px-3 text-sm font-medium text-ink hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent group-data-lector/barra:h-8 group-data-lector/barra:border-transparent group-data-lector/barra:max-sm:px-2"
      >
        <Icono d={CHAT} size={14} />
        <span className="group-data-lector/barra:max-sm:sr-only">Asistente</span>
      </button>
      {open && (
        // Entra con .entra-derecha; al cerrar sale igual (ViewTransition exit, dentro de una transición).
        <ViewTransition exit="sale-derecha" default="none">
        <aside
          aria-label="Panel del asistente"
          className="entra-derecha fixed inset-y-0 right-0 z-30 flex w-full max-w-sm flex-col gap-3 border-l border-line bg-sheet p-4 shadow-sheet"
        >
          <div className="-mx-4 -mt-4 flex items-center gap-2 border-b border-line px-4 py-3">
            <h2 className="font-display text-2xl font-medium">Asistente</h2>
            <button
              onClick={borrar}
              disabled={busy || !turns.length || cargado !== scopeKey}
              className="ml-auto rounded-control px-2 py-1 text-xs text-muted hover:bg-soft hover:text-ink disabled:opacity-40"
            >
              Borrar el chat
            </button>
            <button onClick={cerrar} aria-label="Cerrar el asistente" className="rounded-control px-2 py-1 text-muted hover:bg-soft hover:text-ink">
              ✕
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm text-ink-2">
            <span className="shrink-0">Buscar en</span>
            {subjectId && <CuadroMateria id={subjectId} />}
            {/* Con un subrayado adjunto se pregunta a su libro; con una respuesta a medias, no se cambia de conversación. */}
            <select value={valor} disabled={busy || !!about} onChange={(e) => setElegido(e.target.value)} className="h-[30px] min-w-0 flex-1 rounded-control border border-line bg-sheet px-2 text-ink disabled:opacity-60">
              {aqui && <option value={AQUI}>{libro ? "Este libro" : "Este cuaderno"}</option>}
              <option value={BIBLIOTECA}>Toda la biblioteca</option>
              {subjectId && !subjects?.some((s) => s.id === subjectId) && <option value={valor}>Cargando…</option>}
              {!!subjects?.length && (
                <optgroup label="Salas">
                  {subjects.map((s) => (
                    <option key={s.id} value={SALA + s.id}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>

          <div role="log" aria-live="polite" aria-label="Conversación" className="flex flex-1 flex-col gap-4 overflow-y-auto">
            {turns.length === 0 && <p className="text-sm text-muted">Pregunta algo sobre tus PDF: la respuesta cita la página.</p>}
            {turns.map((t) => (
              <div key={t.id} className="flex flex-col gap-2">
                <p className="max-w-[88%] self-end rounded-block rounded-br-sm bg-soft px-3 py-2 text-sm text-ink">{t.question}</p>
                {t.stage && <p className="cifra text-xs text-muted">{t.stage}</p>}
                {t.found === false && (
                  <span className="self-start rounded-full bg-warn-soft px-2 py-0.5 text-xs text-warn">
                    Sin respuesta en tus documentos
                  </span>
                )}
                {t.answer && <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-2">{t.answer}</p>}
                {t.citations.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {t.citations.map((c) => (
                      <li key={`${c.n}-${c.chunk_id}`}>
                        <Link
                          href={`/app/d/${c.document_id}?page=${c.page_number}`}
                          title={c.quote}
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey || e.shiftKey || valor === AQUI) return; // en otra pestaña, o del propio libro
                            cita.current = c.document_id;
                            setElegido(valor); // lo propio de esta pantalla pasa a ser una elección: en el libro sería otro
                          }}
                          className="cifra rounded-control border border-line px-2 py-0.5 text-xs text-accent-ink no-underline hover:bg-accent-soft"
                        >
                          [{c.n}] {titles.get(c.document_id) ?? "Documento"}, pág. {c.page_number}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          {alert && (
            <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
              {alert.text}
              {/* Cierra el panel, que taparía el formulario; la pregunta sigue escrita al volver a abrirlo. */}
              {alert.clave && <> <IrAClave onClick={cerrar} /></>}
            </p>
          )}
          <form onSubmit={send} className="flex flex-col gap-2">
            {about && (
              <figure className="flex items-start gap-2 rounded-control bg-accent-soft px-3 py-2">
                <blockquote aria-label="Subrayado adjunto" className="line-clamp-4 flex-1 font-read text-xs text-accent-ink">
                  {about.highlight.text}
                </blockquote>
                <button type="button" onClick={() => setAbout(null)} aria-label="Quitar el subrayado" className="text-xs text-muted hover:text-ink">
                  Quitar
                </button>
              </figure>
            )}
            <label htmlFor="pregunta-asistente" className="sr-only">
              Pregunta a tus apuntes
            </label>
            <textarea
              ref={campo}
              id="pregunta-asistente"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return; // no mientras se compone un acento (IME)
                e.preventDefault();
                if (!e.repeat) send(e); // el Enter que sigue pulsado desde Buscar no envía
              }}
              rows={3}
              maxLength={4000}
              placeholder="Pregunta a tus apuntes…"
              className="rounded-block border border-line bg-app px-3 py-2 text-sm text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="cifra text-xs text-muted">{quota ? `${quota.weekly_used} de ${quota.weekly_limit} preguntas esta semana` : ""}</span>
              <button type="submit" disabled={busy || !question.trim()} className="rounded-control bg-accent px-3 py-1 text-sm font-medium text-on-accent hover:opacity-90 disabled:opacity-50">
                Enviar
              </button>
            </div>
          </form>
        </aside>
        </ViewTransition>
      )}
    </>
  );
}
