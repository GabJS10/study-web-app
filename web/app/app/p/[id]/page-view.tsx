"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, ApiRequestError, notifyPagesChanged } from "@/lib/api-client";
import type { Page, PageContent, UpdatePage } from "@/lib/api-types";
import { AiPreview } from "../../ai-preview";
import { notifyPageOpen } from "../../pomodoro";
import { References } from "../../references";
import { type AnyEditor, insertResult } from "./ai-insert";
import type { AiCommand } from "./editor";

// BlockNote solo corre en el navegador.
const Editor = dynamic(() => import("./editor"), { ssr: false, loading: () => <p className="text-muted">Cargando editor…</p> });

type Status = "saved" | "saving" | "offline" | "conflict" | "error";
type Changes = Omit<UpdatePage, "base_version">;

const SAVE_DELAY_MS = 1000;

/** El título crece con su texto. Con `field-sizing: content` lo hace el CSS; esto cubre a los navegadores sin él. */
function crecer(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/** Ref del título: lo mide al montar y otra vez cada vez que cambia su ancho (ventana, barra lateral). */
function medirTitulo(el: HTMLTextAreaElement | null) {
  if (!el) return;
  crecer(el);
  if (typeof ResizeObserver === "undefined") return;
  let ancho = el.clientWidth;
  const ro = new ResizeObserver(() => {
    if (el.clientWidth === ancho) return; // el cambio de alto que hace crecer() no vuelve a medir
    ancho = el.clientWidth;
    crecer(el);
  });
  ro.observe(el);
  return () => ro.disconnect();
}

export function PageView({ id }: { id: string }) {
  const [page, setPage] = useState<Page | null>(null);
  const [loadError, setLoadError] = useState("");
  const [editorKey, setEditorKey] = useState(0);
  const [status, setStatus] = useState<Status>("saved");
  const [message, setMessage] = useState("");
  const version = useRef(0);
  const pending = useRef<Changes>({});
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const conflictVersion = useRef<number | null>(null);
  // Comando con IA abierto: vive aquí y no en el editor, que se monta de nuevo al recargar (al volver a la ruta).
  const [cmd, setCmd] = useState<(AiCommand & { key: string }) | null>(null);
  const editorRef = useRef<AnyEditor | null>(null);
  const onReady = useCallback((e: AnyEditor) => void (editorRef.current = e), []);
  // Destinos de sus menciones que están en la papelera: el editor tacha esos chips.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const brokenSeq = useRef(0);
  const refreshBroken = useCallback(
    () => {
      const n = ++brokenSeq.current; // solo la respuesta más nueva: una vieja no pisa a otra posterior
      api.listLinks("page", id).then((r) => n === brokenSeq.current && setBroken(new Set(r.items.filter((l) => l.broken).map((l) => l.target_id))), () => {});
    },
    [id],
  );

  const load = useCallback(async () => {
    try {
      const p = await api.getPage(id);
      version.current = p.version;
      pending.current = {};
      setPage(p);
      setEditorKey((k) => k + 1);
      setStatus("saved");
      setLoadError("");
      refreshBroken();
    } catch (e) {
      setLoadError(e instanceof ApiRequestError && e.code === "not_found" ? "Esta página no existe o está en la papelera." : (e as Error).message);
    }
  }, [id, refreshBroken]);

  // Guardado en curso (o el último): al volver de la caché de Next (Activity) se recarga cuando termina, y nunca encima
  // de lo que quedó sin guardar. «Recargar la versión nueva» del conflicto sí descarta, a propósito.
  const saving = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => {
    saving.current.then(() => {
      if (!Object.keys(pending.current).length) load();
    });
  }, [load]);

  // El pomodoro liga cada sesión a la página y materia abiertas.
  const subjectId = page?.subject_id;
  useEffect(() => {
    if (!subjectId) return;
    notifyPageOpen({ subject_id: subjectId, page_id: id });
    return () => notifyPageOpen(null);
  }, [subjectId, id]);

  function flush(baseVersion?: number): Promise<void> {
    clearTimeout(timer.current);
    if (inFlight.current || Object.keys(pending.current).length === 0) return saving.current;
    return (saving.current = save(baseVersion));
  }

  async function save(baseVersion?: number) {
    const sent = pending.current;
    pending.current = {};
    inFlight.current = true;
    setStatus("saving");
    try {
      const res = await api.updatePage(id, { base_version: baseVersion ?? version.current, ...sent });
      version.current = res.version;
      conflictVersion.current = null;
      if (sent.title !== undefined || sent.icon !== undefined) notifyPagesChanged();
      if (sent.content !== undefined) refreshBroken(); // los enlaces se rehicieron con este contenido
      setStatus(Object.keys(pending.current).length ? "saving" : "saved");
    } catch (e) {
      // No se pierde nada: lo no guardado vuelve a la cola (lo más nuevo gana).
      pending.current = { ...sent, ...pending.current };
      const err = e as ApiRequestError;
      if (err.code === "offline") setStatus("offline");
      else if (err.code === "version_conflict") {
        conflictVersion.current = Number(err.details?.current_version);
        setStatus("conflict");
      } else {
        setMessage(err.code === "too_large" ? "La página es demasiado grande para guardarla." : err.message);
        setStatus("error");
      }
      return;
    } finally {
      inFlight.current = false;
    }
    // Cambios hechos mientras se guardaba: se guardan a continuación.
    if (Object.keys(pending.current).length) await flush();
  }
  // Los listeners de ventana usan siempre la versión actual de flush.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });

  // El servidor lee lo guardado: si no se pudo guardar, el comando no corre sobre una versión vieja.
  const beforeCommand = async () => {
    await flushRef.current();
    if (Object.keys(pending.current).length) throw new Error("La página no está guardada.");
  };

  const change = (c: Changes) => {
    pending.current = { ...pending.current, ...c };
    if (status === "conflict") return; // se espera la decisión del usuario
    setStatus("saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(), SAVE_DELAY_MS);
  };

  useEffect(() => {
    const retry = () => flushRef.current();
    const warn = (e: BeforeUnloadEvent) => {
      if (Object.keys(pending.current).length) e.preventDefault();
    };
    window.addEventListener("online", retry);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("beforeunload", warn);
      // Al salir (navegación del cliente, o la página queda oculta en la caché de Next) se guarda ya lo pendiente:
      // sin esto, el temporizador se cancelaba y se perdía lo último escrito.
      flushRef.current();
    };
  }, []);

  if (loadError) return <p className="p-6 text-ink-2">{loadError}</p>;
  if (!page) return <p className="p-6 text-muted">Cargando…</p>;

  return (
    <>
      <header className="flex min-h-[54px] flex-wrap items-center justify-between gap-2.5 py-1 pr-3.5 pl-2">
        <span className="truncate text-[13px] text-muted">{page.title || "Sin título"}</span>
        <SaveStatus status={status} message={message} />
      </header>

      {status === "conflict" && (
        <div role="alert" className="mr-3 mb-2 flex flex-wrap items-center gap-3 rounded-block border border-focus-line bg-focus-bg px-4 py-3 text-focus-ink">
          <span className="flex-1">Esta página cambió en otra pestaña o dispositivo desde que la abriste.</span>
          <button onClick={load} className="rounded-control border border-focus-line bg-sheet px-3 py-1.5 text-ink">
            Recargar la versión nueva
          </button>
          <button onClick={() => flush(conflictVersion.current ?? undefined)} className="rounded-control bg-focus-solid px-3 py-1.5 font-medium text-on-accent">
            Guardar la mía encima
          </button>
        </div>
      )}

      <div className="flex flex-1 pr-3 pb-3">
        <div className="min-w-0 flex-1 rounded-sheet border border-line bg-sheet shadow-[0_1px_2px_rgba(24,24,27,0.04)]">
          <article className="mx-auto box-border flex w-full max-w-[760px] flex-col gap-4 px-8 pt-14 pb-16">
            <label className="sr-only" htmlFor="icono">
              Icono de la página
            </label>
            <input
              id="icono"
              key={`icon-${editorKey}`}
              defaultValue={page.icon ?? ""}
              placeholder="Icono"
              maxLength={8}
              onChange={(e) => change({ icon: e.currentTarget.value || null })}
              className="w-20 rounded-control border border-transparent bg-transparent px-1 text-3xl placeholder:text-base placeholder:text-muted hover:border-line focus:border-line"
            />
            <label className="sr-only" htmlFor="titulo">
              Título
            </label>
            {/* Textarea y no input: un título largo se ve entero, en varias líneas. Sigue siendo una sola línea de texto. */}
            <textarea
              id="titulo"
              key={`title-${editorKey}`}
              ref={medirTitulo}
              rows={1}
              defaultValue={page.title}
              placeholder="Sin título"
              maxLength={300}
              onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
              onChange={(e) => {
                const el = e.currentTarget;
                if (/[\r\n]/.test(el.value)) el.value = el.value.replace(/\s*[\r\n]+\s*/g, " "); // saltos pegados
                crecer(el);
                change({ title: el.value });
              }}
              className="field-sizing-content w-full resize-none overflow-hidden bg-transparent text-[40px] leading-tight font-semibold tracking-[-0.025em] placeholder:text-muted focus:outline-none"
            />
            <Editor key={editorKey} pageId={page.id} initialContent={page.content} broken={broken} onChange={(content: PageContent) => change({ content })}
              onCommand={(c: AiCommand) => setCmd({ ...c, key: v7() })}
              onReady={onReady}
            />
            {cmd && (
              <div className="sticky bottom-3 z-10">
                <AiPreview
                  key={cmd.key}
                  command={cmd.command}
                  source={cmd.source}
                  prepare={beforeCommand}
                  onInsert={(r) => editorRef.current && insertResult(editorRef.current, cmd.anchor, r)}
                  onClose={() => setCmd(null)}
                />
              </div>
            )}
            <section aria-labelledby="referencias" className="mt-8 border-t border-line pt-4">
              <h2 id="referencias" className="mb-2 font-mono text-xs text-muted">
                Referencias
              </h2>
              <References targets={[{ type: "page", id: page.id }]} empty="Todavía nada enlaza a esta página." />
            </section>
          </article>
        </div>
      </div>
    </>
  );
}

function SaveStatus({ status, message }: { status: Status; message: string }) {
  const label = { saved: "Guardado", saving: "Guardando…", offline: "Sin conexión · se guardará al volver", conflict: "Conflicto de versiones", error: message || "No se pudo guardar" }[status];
  const dot = status === "saved" ? "bg-[#10b981]" : status === "saving" ? "bg-muted" : "bg-focus-solid";
  return (
    <span role="status" className="flex items-center gap-1.5 font-mono text-[11px] text-muted">
      <span className={`size-1.5 rounded-full ${dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}
