"use client";

// Lector de PDF (fase 5): controles en la píldora del marco (página, zoom, notas), visor con subrayado y notas al margen, mapa de subrayados y un panel
// lateral para las referencias, los cuadernos del libro o la leyenda de colores editable. `?page=N` y `?h=<id>` abren en ese lugar.
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { v7 } from "uuid";
import { api, notifyLibraryChanged } from "@/lib/api-client";
import type { Document, Highlight, HighlightColor, HighlightLabels, HighlightPosition, Id, Note } from "@/lib/api-types";
import { COLOR_BG, COLOR_NAMES, COLORS, DEFAULT_LABELS } from "@/lib/highlight-colors";
import { AiPreview } from "../../ai-preview";
import { Cuadernos } from "../../biblioteca/cuadernos";
import { completarLibro } from "../../biblioteca/portada-pdf";
import { askAbout } from "../../assistant";
import { RESULTADO } from "../../buscar/abrir";
import { Icono, MARCADOR } from "../../icono";
import { useHueco } from "../../marco";
import { notifyPageOpen } from "../../pomodoro";
import { References } from "../../references";
import Link from "next/link";
import { useTemaEfectivo } from "@/lib/use-tema";
import { Mapa, Tarjeta } from "./margen";
import type { Jump, Theme } from "./pdf-view";
import { type Lugar, seguimiento } from "./posicion";
import { LinkPanel, type LinkSource, NotePanel } from "./side";

const PdfView = dynamic(() => import("./pdf-view"), { ssr: false, loading: () => <p className="p-6 text-muted">Cargando PDF…</p> });

const ZOOM_STEP = 1.25;
const THEME_KEY = "estudio:lector:tema";
// «Auto» sigue al tema de la app: hoja oscura con la app oscura. Sustituye al antiguo «Oscuro» (docs/plan-diseno.md).
type SheetTheme = "light" | "sepia" | "auto";
const THEMES: [SheetTheme, string][] = [
  ["light", "Claro"],
  ["sepia", "Sepia"],
  ["auto", "Auto"],
];
type Panel = "margen" | "refs" | "cuadernos" | "colores";
const PANELES: [Panel, string][] = [
  ["margen", "Subrayados"],
  ["refs", "Referencias"],
  ["cuadernos", "Cuadernos"],
  ["colores", "Colores"],
];
const ATRAS = "M19 12H5M12 19l-7-7 7-7";
const ASPECTO = "M12 3a9 9 0 1 0 0 18zM12 3a9 9 0 0 1 0 18";
/** En el celular las notas taparían la hoja: se abren solo con su botón. */
const cabenLasNotas = () => window.innerWidth >= 768;
const btn = "flex h-8 min-w-8 shrink-0 items-center justify-center gap-2 rounded-control px-2 text-sm text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40";
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

function readTheme(): SheetTheme {
  try {
    const v = JSON.parse(localStorage.getItem(THEME_KEY) ?? "null");
    if (v === "dark") return "auto"; // lo guardado antes de «Auto»
    return THEMES.some(([k]) => k === v) ? v : "light";
  } catch {
    return "light";
  }
}

export function Reader({ id }: { id: Id }) {
  const search = useSearchParams();
  const [doc, setDoc] = useState<Document | null>(null);
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [labels, setLabels] = useState<HighlightLabels>(DEFAULT_LABELS);
  const [error, setError] = useState("");
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState("page-width");
  const [theme, setTheme] = useState<SheetTheme>("light");
  const app = useTemaEfectivo();
  const sheet: Theme = theme === "auto" ? app : theme;
  const [pageDraft, setPageDraft] = useState<string | null>(null); // lo escrito en «Página», hasta Enter
  // Lo que se ve al lado del PDF. Empieza cerrado, salvo que se llegue a un subrayado.
  const [notas, setNotas] = useState(() => !!search.get("h"));
  const [cual, setCual] = useState<Panel>("margen");
  const panel = notas ? cual : null;
  const [aspecto, setAspecto] = useState(false);
  const botonAspecto = useRef<HTMLButtonElement>(null);
  const hueco = useHueco(id);
  const [sel, setSel] = useState<Id | null>(() => search.get("h")); // subrayado elegido
  // null mientras cargan: hasta entonces no se crean ni editan notas (la carga pisaría esos cambios).
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [notesError, setNotesError] = useState("");
  // Lo abierto en la tarjeta de un subrayado: sus notas, «Enlazar a página» o la IA.
  const [side, setSide] = useState<
    { kind: "note"; h: Highlight } | { kind: "link"; h: Highlight; source: LinkSource } | { kind: "ai"; command: "explain" | "flashcards"; h: Highlight; key: string; ids?: Id[] } | null
  >(null);
  const [jump, setJump] = useState<Jump>(() => ({
    page: Number(search.get("page")) || undefined,
    highlightId: search.get("h") ?? undefined,
    desvio: true,
    n: 0,
  }));
  const sinPortada = useRef(false); // se saca del PDF al abrirlo
  const posicion = useRef<ReturnType<typeof seguimiento> | null>(null);
  const [vuelta, setVuelta] = useState<Lugar | null>(null); // tras un salto: dónde se estaba leyendo

  const go = useCallback((j: Omit<Jump, "n">) => {
    if (j.highlightId) {
      setSel(j.highlightId);
      if (cabenLasNotas()) {
        setNotas(true);
        setCual("margen");
      }
    }
    setJump((x) => ({ ...j, n: x.n + 1 }));
  }, []);

  const reloadNotes = useCallback(() => {
    setNotesError("");
    loadNotes(id).then(setNotes, (e: Error) => setNotesError(e.message));
  }, [id]);

  // Una vez por documento: al volver de la caché de Next (Activity) los efectos se repiten, y una carga tardía
  // pisaría los subrayados y notas creados mientras tanto.
  const loaded = useRef<Id | null>(null);
  useEffect(() => {
    if (loaded.current === id) return;
    loaded.current = id;
    reloadNotes();
    const conLibro = api.getDocument(id).then(async (d) => [d, await api.getReading(d.reading_id)] as const);
    Promise.all([conLibro, api.listHighlights(id)]).then(
      ([[d, libro], hs]) => {
        const lugar = libro.pages_read ? { page: libro.pages_read, offset: libro.page_offset } : null;
        posicion.current = seguimiento(lugar, (l, urgente) => api.savePosition(d.reading_id, l).then(() => urgente && notifyLibraryChanged()), setVuelta);
        sinPortada.current = !libro.cover_url;
        setDoc(d);
        setHighlights(hs.items);
        setError("");
        // Sin un lugar en la URL se sigue donde se dejó. ?h=: el salto espera a que los subrayados estén cargados.
        setJump((j) => (j.page || j.highlightId ? { ...j, n: j.n + 1 } : { page: 1, ...lugar, n: j.n + 1 }));
      },
      (e: Error) => {
        loaded.current = null; // sin el documento no hay nada que pisar: al volver de la caché se reintenta
        setError(e.message);
      },
    );
    api.getHighlightLabels().then(setLabels, () => {}); // sin significados guardados se ven los de por defecto
  }, [id, reloadNotes]);

  // Al esconder o cerrar la pestaña, y al salir del lector, se guarda sin esperar.
  useEffect(() => {
    const yaMismo = () => posicion.current?.enviar(true);
    const alEsconder = () => document.visibilityState === "hidden" && yaMismo();
    document.addEventListener("visibilitychange", alEsconder);
    window.addEventListener("pagehide", yaMismo);
    return () => (document.removeEventListener("visibilitychange", alEsconder), window.removeEventListener("pagehide", yaMismo), yaMismo());
  }, []);

  // ?page= y ?h= también con el lector ya abierto (una cita o un chip del mismo documento solo cambian la URL).
  // Solo si cambió el lugar: el salto inicial ya está en el estado, al volver de la caché no se repite, y Buscar guarda en
  // la misma URL lo que se escribe, que no debe mover el PDF. `t` lo pone /app/go en cada clic: el mismo lugar vuelve a saltar.
  const searchKey = new URLSearchParams([...search].filter(([k]) => k === "page" || k === "h" || k === "t")).toString();
  const lastKey = useRef(searchKey);
  useEffect(() => {
    if (searchKey === lastKey.current) return;
    lastKey.current = searchKey;
    const q = new URLSearchParams(searchKey);
    go({ page: Number(q.get("page")) || undefined, highlightId: q.get("h") ?? undefined, desvio: true });
  }, [searchKey, go]);

  // Un resultado de Buscar con el mismo lugar de la URL: si se pasaron páginas desde entonces, igual vuelve a él.
  useEffect(() => {
    const onResult = (e: Event) => {
      const url = new URL((e as CustomEvent<string>).detail, location.origin);
      if (url.pathname === `/app/d/${id}`) return go({ page: Number(url.searchParams.get("page")) || undefined, desvio: true });
      // Subrayados y notas pasan por /app/go, que vuelve al mismo ?h=.
      const [, tipo, destino] = /^\/app\/go\/(highlight|note)\/(.+)$/.exec(url.pathname) ?? [];
      const highlightId = tipo === "note" ? notes?.find((n) => n.id === destino)?.highlight_id : destino;
      if (highlightId && highlights.some((h) => h.id === highlightId)) go({ highlightId, desvio: true });
    };
    window.addEventListener(RESULTADO, onResult);
    return () => window.removeEventListener(RESULTADO, onResult);
  }, [id, highlights, notes, go]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage solo existe en el cliente
    setTheme(readTheme());
    if (!cabenLasNotas()) setNotas(false);
  }, []);
  const chooseTheme = (t: SheetTheme) => {
    setTheme(t);
    try {
      localStorage.setItem(THEME_KEY, JSON.stringify(t));
    } catch {
      // Sin almacenamiento: solo no se recuerda.
    }
  };

  // ← y → cambian de página, salvo escribiendo en un campo o con un menú del visor abierto (tiene el foco).
  useEffect(() => {
    if (!pages) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== "ArrowLeft" && e.key !== "ArrowRight") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((e.target as Element | null)?.closest?.(`${EDITABLE}, [role=toolbar]`)) return;
      e.preventDefault();
      setJump((x) => ({ page: Math.min(pages, Math.max(1, page + (e.key === "ArrowRight" ? 1 : -1))), n: x.n + 1 }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [page, pages]);

  // El asistente pregunta a este libro, y la sesión de lectura se liga a él y a su Sala.
  const cargado = !!doc;
  const subjectId = doc?.subject_ids[0] ?? null;
  const readingId = doc?.reading_id;
  useEffect(() => {
    if (!cargado) return;
    notifyPageOpen({ subject_id: subjectId, page_id: null, reading_id: readingId, document_id: id });
    return () => notifyPageOpen(null);
  }, [cargado, subjectId, readingId, id]);

  const notesOf = useMemo(() => {
    const m = new Map<Id, Note[]>();
    for (const n of notes ?? []) if (n.highlight_id) m.set(n.highlight_id, [...(m.get(n.highlight_id) ?? []), n]);
    return m;
  }, [notes]);
  const abrir = (s: NonNullable<typeof side>) => (setNotas(true), setCual("margen"), setSel(s.h.id), setSide(s));
  const onNote = (h: Highlight) => abrir({ kind: "note", h });
  const onLink = (h: Highlight) => abrir({ kind: "link", h, source: { type: "highlight", id: h.id, label: h.text } });
  // `hs`: una selección que cruzó páginas (un subrayado por página); la IA recibe todos.
  const ai = (command: "explain" | "flashcards") => (h: Highlight, hs?: Highlight[]) =>
    abrir({ kind: "ai", command, h, key: v7(), ...(hs && hs.length > 1 && { ids: hs.map((x) => x.id) }) });
  const aiActions = [
    { label: "Explicar", run: ai("explain") },
    { label: "Flashcard", run: ai("flashcards") },
    // El subrayado viaja aparte (highlight_id) y el servidor lo cita como dato: nunca como pregunta.
    {
      label: "Preguntar",
      run: (h: Highlight, hs: Highlight[] = [h]) =>
        askAbout({ document_id: id, highlight: { id: h.id, text: hs.map((x) => x.text).join(" "), ...(hs.length > 1 && { ids: hs.map((x) => x.id) }) } }),
    },
  ];

  const orden = useMemo(
    () => [...highlights].sort((a, b) => a.page_number - b.page_number || a.position.boundingRect.y1 - b.position.boundingRect.y1),
    [highlights],
  );

  async function run<T>(f: () => Promise<T>): Promise<T | null> {
    setError("");
    try {
      return await f();
    } catch (e) {
      setError((e as Error).message);
      return null;
    }
  }

  const onCreate = (position: HighlightPosition, text: string, color: HighlightColor) =>
    run(async () => {
      const h = await api.createHighlight({ id: v7(), document_id: id, page_number: position.pageNumber, color, text, position });
      setHighlights((hs) => [...hs, h]);
      setSel(h.id);
      return h;
    });
  const onColor = (h: Highlight, color: HighlightColor) =>
    run(async () => {
      const n = await api.updateHighlight(h.id, { color });
      setHighlights((hs) => hs.map((x) => (x.id === h.id ? n : x)));
    });
  const onDelete = (h: Highlight) =>
    run(async () => {
      await api.deleteHighlight(h.id);
      setHighlights((hs) => hs.filter((x) => x.id !== h.id));
      // Sus notas van a la papelera con él (servidor): se quitan, y se cierra el panel que lo tenía abierto.
      setNotes((ns) => ns && ns.filter((n) => n.highlight_id !== h.id));
      setSide((s) => (s?.h.id === h.id ? null : s));
    });
  const zoom = (f: number) => setScale((s) => String(Math.min(4, Math.max(0.5, (Number(s) || 1) * f))));
  const goPage = (n: number, desvio = false) => go({ page: Math.min(pages, Math.max(1, Math.round(n) || 1)), desvio });

  // Si pdf.js no puede abrirlo, el PDF todavía se puede probar en el visor del navegador, o volver a subirlo.
  const fallback = (
    <>
      <a href={`/api/v1/documents/${id}/file`} target="_blank" rel="noreferrer" className="text-accent-ink underline">
        Abrir el PDF en el navegador
      </a>
      <Link href="/app/libros" className="text-accent-ink underline">
        Ir a Todos los libros
      </Link>
    </>
  );
  // Sin el documento: si fue la red, el archivo quizá se abre igual en el navegador; si no existe, a Documentos.
  const volver = (
    <Link href="/app/libros" aria-label="Volver a la biblioteca" title="Volver a la biblioteca" className={`${btn} px-2`}>
      <Icono d={ATRAS} size={16} />
    </Link>
  );
  if (error && !doc)
    return (
      <div className="flex flex-col gap-2 p-6">
        {hueco && createPortal(volver, hueco)}
        <p role="alert" className="text-err">{error}</p>
        {fallback}
      </div>
    );
  if (!doc)
    return (
      <p className="p-6 text-muted">
        {hueco && createPortal(volver, hueco)}
        Cargando…
      </p>
    );

  const abierto = (h: Highlight) => {
    if (side?.h.id !== h.id) return null;
    const onClose = () => setSide(null);
    if (side.kind === "link") return <LinkPanel key={side.source.id} source={side.source} onClose={onClose} run={run} />;
    if (side.kind === "ai")
      return (
        <AiPreview
          key={side.key}
          command={side.command}
          source={{ type: "highlight", id: h.id, ...(side.ids && { highlight_ids: side.ids }) }}
          onSaveNote={(body, noteId) => api.createNote({ id: noteId, body, highlight_id: h.id }).then((n) => setNotes((ns) => ns && [...ns, n]))}
          onClose={onClose}
        />
      );
    if (!notes) return notesError ? null : <p className="text-xs text-muted">Cargando notas…</p>;
    return (
      <NotePanel
        highlight={h}
        notes={notesOf.get(h.id) ?? []}
        onCreated={(n) => setNotes((ns) => ns && [...ns, n])}
        // Una edición nunca da de alta: si la nota ya se borró, su respuesta tardía se descarta.
        onSaved={(n) => setNotes((ns) => ns && ns.map((x) => (x.id === n.id ? n : x)))}
        onDeleted={(nid) => setNotes((ns) => ns && ns.filter((x) => x.id !== nid))}
        onLink={(source) => setSide({ kind: "link", h, source })}
        onClose={onClose}
        run={run}
      />
    );
  };
  const tarjetas = orden.map((h) => {
    const notas = notesOf.get(h.id) ?? [];
    return {
      h,
      node: (
        <Tarjeta
          h={h}
          notas={notas}
          significado={labels[h.color]}
          abierta={sel === h.id}
          onAbrir={() => setSel((s) => (s === h.id ? null : h.id))}
          acciones={[{ label: notas.length ? "Editar nota" : "Nota", run: onNote }, { label: "Enlazar", run: onLink }, aiActions[0]]}
        >
          {abierto(h)}
        </Tarjeta>
      ),
    };
  });

  const escapeCierraAspecto = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape" || !aspecto) return;
    setAspecto(false);
    botonAspecto.current?.focus();
  };
  const controles = (
    <>
      <div className="flex min-w-0 items-center max-sm:basis-full">
        {volver}
        <h1 className="min-w-0 font-display text-lg font-medium">
          <Link href={`/app/l/${doc.reading_id}`} title={`Ver la ficha de «${doc.title}»`} className="block truncate rounded-control px-1 hover:underline hover:decoration-line hover:underline-offset-4 focus-visible:outline-2 focus-visible:outline-accent sm:max-w-32 xl:max-w-56">
            {doc.title}
          </Link>
        </h1>
        {vuelta && (
          <button
            type="button"
            className={`${btn} max-sm:ml-auto text-accent-ink!`}
            onClick={() => {
              const l = posicion.current?.vuelve();
              if (l) go(l);
            }}
          >
            Volver a la p. {vuelta.page}
          </button>
        )}
      </div>
      {pages > 0 && (
        <>
          <div className="flex items-center">
            <button type="button" className={btn} aria-label="Página anterior" aria-keyshortcuts="ArrowLeft" disabled={page <= 1} onClick={() => goPage(page - 1)}>
              ‹
            </button>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              <span className="max-sm:sr-only">Página</span>
              <input
                type="number"
                min={1}
                max={pages}
                value={pageDraft ?? page}
                onChange={(e) => setPageDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && pageDraft !== null && pageDraft.trim()) {
                    goPage(Number(pageDraft), true);
                    setPageDraft(null);
                  } else if (e.key === "Escape") setPageDraft(null);
                }}
                onBlur={() => setPageDraft(null)}
                className="cifra h-8 w-12 rounded-control border border-line bg-app px-1 py-0.5 text-center text-ink"
              />
              <span aria-hidden className="cifra">/ {pages}</span>
              <span className="sr-only">de {pages}</span>
            </label>
            <button type="button" className={btn} aria-label="Página siguiente" aria-keyshortcuts="ArrowRight" disabled={page >= pages} onClick={() => goPage(page + 1)}>
              ›
            </button>
          </div>
          <button
            ref={botonAspecto}
            type="button"
            className={`${btn} ${aspecto ? "bg-accent-soft text-accent-ink!" : ""}`}
            aria-expanded={aspecto}
            onClick={() => setAspecto((x) => !x)}
            onKeyDown={escapeCierraAspecto}
          >
            <Icono d={ASPECTO} />
            <span className="max-xl:sr-only">Aspecto</span>
          </button>
        </>
      )}
      <button
        type="button"
        data-notas={notas || undefined}
        className={`${btn} ${notas ? "bg-accent-soft text-accent-ink!" : ""}`}
        aria-expanded={notas}
        onClick={() => (setAspecto(false), setNotas((x) => !x))}
      >
        <Icono d={MARCADOR} />
        <span className="max-xl:sr-only">Notas</span>
      </button>
      {(aspecto || notas) && (
        // Lo abierto desde un botón, encima de la píldora.
        <div
          onKeyDown={escapeCierraAspecto}
          className="aparece-sube absolute inset-x-0 bottom-[calc(100%+0.5rem)] mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-block border border-line bg-sheet p-1.5 shadow-sheet"
        >
          {aspecto ? (
            <>
              <button type="button" className={btn} aria-label="Alejar" onClick={() => zoom(1 / ZOOM_STEP)}>
                −
              </button>
              <button type="button" className={btn} onClick={() => setScale("page-width")}>
                Ajustar al ancho
              </button>
              <button type="button" className={btn} aria-label="Acercar" onClick={() => zoom(ZOOM_STEP)}>
                +
              </button>
              <label className="ml-2 flex items-center gap-1.5 text-sm text-ink-2">
                Hoja
                <select aria-label="Tema del lector" value={theme} onChange={(e) => chooseTheme(e.target.value as SheetTheme)} className="h-8 rounded-control border border-line bg-sheet px-1.5 text-sm">
                  {THEMES.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </>
          ) : (
            PANELES.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`${btn} ${cual === k ? "bg-accent-soft text-accent-ink!" : ""}`}
                aria-pressed={cual === k}
                aria-controls={k === "margen" ? "lector-margen" : "lector-panel"}
                onClick={() => setCual(k)}
              >
                {label}
              </button>
            ))
          )}
        </div>
      )}
    </>
  );
  return (
    <section aria-label={`Lector: ${doc.title}`} data-cargando={(doc.status === "ready" && !pages) || undefined} className="flex min-h-0 flex-1 flex-col">
      {hueco && createPortal(controles, hueco)}
      {error && (
        <p role="alert" className="mx-4 mt-2 rounded-control bg-err-soft px-3 py-2 text-sm text-err">
          {error}
        </p>
      )}
      {notesError && (
        <p role="alert" className="mx-4 mt-2 rounded-control bg-err-soft px-3 py-2 text-sm text-err">
          No se pudieron cargar las notas: {notesError}{" "}
          <button type="button" onClick={reloadNotes} className="underline">
            Reintentar
          </button>
        </p>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 bg-app">
          {doc.status === "ready" ? (
            <PdfView
              url={`/api/v1/documents/${id}/file`}
              highlights={highlights}
              labels={labels}
              scale={scale}
              theme={sheet}
              jump={jump}
              onReady={setPages}
              onPdf={(pdf) => {
                if (!sinPortada.current) return;
                // Si falla, se repite la próxima vez que se cargue el PDF.
                completarLibro(pdf, doc.reading_id).then(() => (sinPortada.current = false), () => {});
              }}
              onPage={setPage}
              onLugar={(l, desvio) => (desvio ? posicion.current?.salta(l) : posicion.current?.mueve(l))}
              onCreate={onCreate}
              onColor={onColor}
              onDelete={onDelete}
              onNote={onNote}
              onLink={onLink}
              onAviso={setError}
              aiActions={aiActions}
              selected={sel}
              onSelect={setSel}
              margen={{ abierto: panel === "margen", tarjetas }}
              fallback={fallback}
            />
          ) : (
            <p className="p-6 text-muted">
              Este PDF todavía no está listo para leer.{" "}
              <Link href={`/app/l/${doc.reading_id}`} className="text-accent-ink underline">
                Ver su ficha
              </Link>
            </p>
          )}
        </div>
        {panel === "margen" && orden.length > 0 && <Mapa orden={orden} page={page} sel={sel} onIr={(h) => go({ highlightId: h.id, desvio: true })} />}
        <aside
          id="lector-panel"
          hidden={!panel || panel === "margen"}
          aria-label="Panel del lector"
          className="entra-derecha relative flex w-80 shrink-0 flex-col gap-3 overflow-y-auto border-l border-line bg-sheet p-3 max-lg:pb-36"
        >
          {/* Oculta, no desmontada: lo escrito en la leyenda sin guardar no se pierde al mirar otro panel. */}
          <div hidden={panel !== "colores"}>
            <Legend labels={labels} onSave={(l) => run(async () => (setLabels(await api.putHighlightLabels(l)), true))} />
          </div>
          {panel === "cuadernos" && <Cuadernos libro={doc.reading_id} />}
          {panel === "refs" && (
            <References
              targets={[{ type: "document", id }, ...highlights.map((h) => ({ type: "highlight" as const, id: h.id }))]}
              empty="Todavía nada enlaza a este documento ni a sus subrayados."
            />
          )}
        </aside>
      </div>
    </section>
  );
}

/** Leyenda de colores: el significado de cada uno, editable (PUT /highlight-labels). */
function Legend({ labels, onSave }: { labels: HighlightLabels; onSave: (l: HighlightLabels) => Promise<boolean | null> }) {
  const [draft, setDraft] = useState<HighlightLabels | null>(null);
  if (!draft)
    return (
      <section aria-label="Colores" className="flex flex-col gap-1">
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-2">
          {COLORS.map((c) => (
            <li key={c} className="flex items-center gap-1">
              <span aria-hidden className={`size-3 rounded-full ${COLOR_BG[c]}`} />
              {labels[c]}
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setDraft(labels)} className="w-fit text-xs text-accent-ink underline focus-visible:outline-2 focus-visible:outline-accent">
          Editar colores
        </button>
      </section>
    );
  const valid = COLORS.every((c) => draft[c].trim().length >= 1 && draft[c].trim().length <= 40);
  return (
    <form
      aria-label="Editar colores"
      className="flex flex-col gap-1.5"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        // Si falla, el borrador queda para reintentar (run ya muestra el error).
        if (await onSave(Object.fromEntries(COLORS.map((c) => [c, draft[c].trim()])) as HighlightLabels)) setDraft(null);
      }}
    >
      {COLORS.map((c) => (
        <label key={c} className="flex items-center gap-2 text-xs text-ink-2">
          <span aria-hidden className={`size-3 shrink-0 rounded-full ${COLOR_BG[c]}`} />
          <span className="sr-only">Significado del color {COLOR_NAMES[c]}</span>
          <input
            value={draft[c]}
            maxLength={40}
            onChange={(e) => setDraft({ ...draft, [c]: e.target.value })}
            className="min-w-0 flex-1 rounded-control border border-line bg-sheet px-2 py-1 text-ink"
          />
        </label>
      ))}
      <div className="flex gap-2">
        <button type="submit" disabled={!valid} className="rounded-control bg-accent px-2 py-1 text-xs font-medium text-on-accent disabled:opacity-50">
          Guardar
        </button>
        <button type="button" onClick={() => setDraft(null)} className="rounded-control border border-line px-2 py-1 text-xs text-ink-2">
          Cancelar
        </button>
      </div>
    </form>
  );
}

/** Notas de los subrayados del documento (todas las páginas de la lista); el lector las agrupa por subrayado. */
async function loadNotes(documentId: Id) {
  const out: Note[] = [];
  let cursor: string | undefined;
  do {
    const r = await api.listNotes({ document_id: documentId }, cursor);
    out.push(...r.items);
    cursor = r.next_cursor ?? undefined;
  } while (cursor);
  return out;
}
