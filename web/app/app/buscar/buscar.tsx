"use client";

// Buscar (fase 5b): páginas, notas, subrayados y texto de los PDFs, en español e inglés (GET /search). Es una ventana
// sobre la pantalla abierta, con el diseño del lienzo (MesaBuscar). Busca 300 ms después de la última tecla.
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { api } from "@/lib/api-client";
import type { EntityType, SearchResult, Subject } from "@/lib/api-types";
import { preguntarAlAsistente } from "../assistant";
import { CuadroMateria } from "../color-materia";
import { CHAT, Icono, LAPIZ, MARCADOR, PAGINA } from "../icono";
import { hrefFor } from "../references";
import { ABRIR, RESULTADO, urlDeBuscar } from "./abrir";

const DELAY_MS = 300;
const GROUPS: [EntityType, string, React.ReactNode][] = [
  ["document", "En tus PDF", "PDF"],
  ["page", "Páginas", <Icono key="p" d={PAGINA} />],
  ["note", "Notas", <Icono key="n" d={LAPIZ} />],
  ["highlight", "Subrayados", <Icono key="s" d={MARCADOR} />],
];
const PREGUNTAR = "buscar-preguntar";
const ICONO = "grid size-8 shrink-0 place-items-center rounded-[8px]";
const OPCION = "flex gap-3 rounded-block p-2.5 text-left";
const TECLA = "cifra rounded-[5px] border border-line px-1.5 text-[11px] text-muted";

const hrefOf = (r: SearchResult) => (r.type === "document" ? `/app/d/${r.document_id ?? r.id}?page=${r.page_number ?? 1}` : hrefFor(r.type, r.id));

/** El fragmento marca las coincidencias entre \u0001 y \u0002; se pinta como texto, nunca como HTML. */
function Snippet({ text }: { text: string }) {
  const [head, ...rest] = text.split("\u0001");
  return (
    <>
      {head.replaceAll("\u0002", "")}
      {rest.map((part, i) => {
        const [hit, after = ""] = part.split("\u0002");
        return (
          <Fragment key={i}>
            <mark className="bg-transparent font-semibold text-ink">{hit}</mark>
            {after}
          </Fragment>
        );
      })}
    </>
  );
}

export function Buscar() {
  const enUrl = useSearchParams().has("buscar");
  const [open, setOpen] = useState(enUrl);
  const [prev, setPrev] = useState(enUrl);
  if (enUrl !== prev) {
    setPrev(enUrl);
    setOpen(enUrl); // «atrás», un enlace o elegir un resultado
  }
  useEffect(() => {
    const abrir = () => flushSync(() => setOpen(true)); // ya: la siguiente tecla tiene que caer en el campo
    window.addEventListener(ABRIR, abrir);
    return () => window.removeEventListener(ABRIR, abrir);
  }, []);
  return open ? <Ventana onClose={() => (setOpen(false), urlDeBuscar(null))} /> : null;
}

function Ventana({ onClose }: { onClose: () => void }) {
  const params = useSearchParams();
  const [q, setQ] = useState(() => params.get("buscar") ?? "");
  const [subjectId, setSubjectId] = useState(() => params.get("materia") ?? "");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  // Con la búsqueda que los trajo: mientras llega la nueva no se muestran los de la anterior.
  const [found, setFound] = useState<{ key: string; items: SearchResult[] } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [moved, setMoved] = useState<{ key: string; i: number } | null>(null); // selección hecha en esta búsqueda

  // <dialog> modal: el navegador deja inactivo el resto, cierra con Esc y devuelve el foco a donde estaba.
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    input.current?.focus();
  }, []);

  useEffect(() => {
    api.listSubjects().then((r) => {
      setSubjects(r.items);
      // Una materia de la URL que ya no existe: el selector mostraría «Todas» pero se seguiría filtrando por ella.
      setSubjectId((id) => (id && !r.items.some((x) => x.id === id) ? "" : id));
    }, () => {}); // sin materias se busca en todas
  }, []);

  // «Atrás» o «adelante» hacia otra búsqueda con la ventana abierta. popstate solo llega del historial: lo que escribe
  // urlDeBuscar (replaceState) no lo dispara y no pisa lo que se está tecleando.
  useEffect(() => {
    const restaurar = () => {
      const url = new URLSearchParams(location.search);
      if (!url.has("buscar")) return; // la ventana se cierra
      setQ(url.get("buscar") ?? "");
      setSubjectId(url.get("materia") ?? "");
    };
    window.addEventListener("popstate", restaurar);
    return () => window.removeEventListener("popstate", restaurar);
  }, []);

  const text = q.trim();
  const key = `${text}|${subjectId}`;
  const results = found?.key === key ? found.items : null;
  useEffect(() => {
    if (!text) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- campo vacío: no hay búsqueda
      setFound(null);
      setError("");
      const t = setTimeout(() => urlDeBuscar({ q: "", materia: subjectId }), DELAY_MS);
      return () => clearTimeout(t);
    }
    let live = true; // solo la última búsqueda pinta: una respuesta vieja no pisa a la nueva
    const t = setTimeout(() => {
      urlDeBuscar({ q: text, materia: subjectId });
      api.search(text, subjectId ? { subject_id: subjectId } : {}).then(
        (r) => live && (setFound({ key: `${text}|${subjectId}`, items: r.items }), setError("")),
        (e: Error) => live && setError(e.message),
      );
    }, DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text, subjectId, retry]);

  const shown = !error && results ? GROUPS.map(([type, label, icon]) => ({ type, label, icon, items: results.filter((r) => r.type === type) })).filter((g) => g.items.length) : [];
  const idOf = (r: SearchResult) => `buscar-${r.type}-${r.id}-${r.page_number ?? ""}`;
  const options = text ? [...shown.flatMap((g) => g.items.map(idOf)), PREGUNTAR] : [];
  // Con resultados, el primero queda elegido. Mientras busca no hay ninguno: un Enter rápido no debe abrir el asistente.
  const index = moved?.key === key && moved.i < options.length ? moved.i : results && !error ? 0 : -1;
  const active = options[index];
  useEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const close = () => dialog.current?.close();
  function ask() {
    if (!text) return;
    close(); // antes: devuelve el foco, y el asistente lo toma después
    preguntarAlAsistente({ question: text, subjectId });
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setMoved({ key, i: index < 0 ? (step > 0 ? 0 : options.length - 1) : (index + step + options.length) % options.length });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) ask();
      else if (active) document.getElementById(active)?.click();
    }
  }
  const option = (id: string) => ({
    id,
    role: "option",
    "aria-selected": id === active,
    tabIndex: -1, // el foco se queda en el campo (aria-activedescendant)
    onMouseMove: () => id !== active && setMoved({ key, i: options.indexOf(id) }),
  });

  return (
    <dialog
      ref={dialog}
      aria-label="Buscar"
      // El evento llega tarde: si en desarrollo React volvió a montar la ventana, ya está abierta otra vez.
      onClose={() => !dialog.current?.open && onClose()}
      onPointerDown={(e) => e.target === dialog.current && close()} // el fondo
      onKeyDown={(e) => {
        e.stopPropagation(); // los atajos de la pantalla de atrás (lector, repaso, barra) no actúan
        if ((e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === "k") e.preventDefault(); // ni el buscador del navegador
      }}
      className="aparece-sube mx-auto mt-[min(110px,10dvh)] max-h-[80dvh] w-[calc(100%-2rem)] max-w-[640px] flex-col overflow-hidden rounded-[16px] border border-line bg-sheet text-ink shadow-sheet backdrop:bg-scrim open:flex"
    >
      <div className="flex items-center gap-2.5 border-b border-line px-4 py-3">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className="shrink-0">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Buscar"
          aria-expanded={options.length > 0}
          aria-controls="buscar-resultados"
          aria-activedescendant={active}
          aria-autocomplete="list"
          autoComplete="off"
          value={q}
          maxLength={200}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Páginas, notas, subrayados y PDF…"
          className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted"
        />
        {subjectId && <CuadroMateria id={subjectId} />}
        <select
          aria-label="Materia"
          value={subjectId}
          onChange={(e) => setSubjectId(e.target.value)}
          className="h-[30px] max-w-[35%] rounded-control border border-line bg-sheet px-2 text-sm text-ink-2"
        >
          <option value="">Todas</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <button type="button" aria-label="Cerrar" onClick={close} className={`${TECLA} hover:text-ink`}>
          Esc
        </button>
      </div>

      <div className="flex min-h-0 flex-col gap-0.5 overflow-y-auto p-2">
        <p aria-live="polite" className="px-2.5 py-1 text-xs text-muted empty:hidden">
          {!text
            ? "Escribe para buscar."
            : error
              ? ""
              : !results
                ? "Buscando…"
                : results.length
                  ? `${results.length} ${results.length === 1 ? "resultado" : "resultados"} para «${text}»`
                  : `Sin resultados para «${text}».`}
        </p>

        {error && text && (
          <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
            {error}{" "}
            <button type="button" onClick={() => (setError(""), setRetry((n) => n + 1))} className="underline">
              Reintentar
            </button>
          </p>
        )}

        <div id="buscar-resultados" role="listbox" aria-label="Resultados" className="flex flex-col gap-0.5">
          {shown.map(({ type, label, icon, items }) => (
            <div key={type} role="group" aria-label={label} className="flex flex-col gap-0.5">
              <p aria-hidden="true" className="px-2.5 pt-2 pb-1 text-xs text-muted">
                {label}
              </p>
              {items.map((r) => {
                const id = idOf(r);
                return (
                  <Link
                    key={id}
                    {...option(id)}
                    href={hrefOf(r)}
                    onClick={(e) => {
                      if (!e.ctrlKey && !e.metaKey && !e.shiftKey) window.dispatchEvent(new CustomEvent<string>(RESULTADO, { detail: hrefOf(r) }));
                    }}
                    className={`${OPCION} ${id === active ? "bg-accent-soft" : ""}`}
                  >
                    <span aria-hidden="true" className={`${ICONO} ${type === "document" ? "bg-soft text-[10px] font-bold text-ink-2" : "bg-soft text-ink-2"}`}>
                      {icon}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex justify-between gap-2">
                        <span className="min-w-0 font-medium break-words">{r.title}</span>
                        {type === "document" && r.page_number ? (
                          <span className={`cifra shrink-0 text-xs ${id === active ? "text-accent-ink" : "text-muted"}`}>pág. {r.page_number}</span>
                        ) : (
                          <span className="flex max-w-[40%] shrink-0 items-center gap-1 text-xs text-muted">
                            {r.subject_id && <CuadroMateria id={r.subject_id} />}
                            <span className="truncate">{subjects.find((s) => s.id === r.subject_id)?.name}</span>
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 line-clamp-2 font-read text-ink-2">
                        <Snippet text={r.snippet} />
                      </span>
                    </span>
                  </Link>
                );
              })}
            </div>
          ))}
          {text && (
            <div role="group" aria-label="Acciones" className="flex flex-col gap-0.5">
              <p aria-hidden="true" className="px-2.5 pt-2 pb-1 text-xs text-muted">
                Acciones
              </p>
              <button type="button" {...option(PREGUNTAR)} onClick={ask} className={`${OPCION} items-center ${active === PREGUNTAR ? "bg-accent-soft" : ""}`}>
                <span aria-hidden="true" className={`${ICONO} bg-soft text-accent`}>
                  <Icono d={CHAT} />
                </span>
                <span className="min-w-0 flex-1 truncate">Preguntar al asistente: «{text}»</span>
                <kbd aria-hidden="true" className={TECLA}>
                  Ctrl ↵
                </kbd>
              </button>
            </div>
          )}
        </div>
      </div>

      <p aria-hidden="true" className="flex flex-wrap gap-x-4 border-t border-line px-4 py-2 text-xs text-muted max-md:hidden">
        <span>↑↓ moverse</span>
        <span>↵ abrir</span>
        <span>
          <span className="cifra">Ctrl ↵</span> preguntar a la IA
        </span>
      </p>
    </dialog>
  );
}
