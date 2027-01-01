"use client";

// Inicio: seguir leyendo, lo demás en curso, favoritos, Salas y lo añadido hace poco (docs/plan-lectores.md, fase 3).
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, LIBRARY_CHANGED } from "@/lib/api-client";
import type { Highlight, Reading, Subject, Today } from "@/lib/api-types";
import { COLOR_BG } from "@/lib/highlight-colors";
import { colorDe } from "../color-materia";
import { abrirAnadir } from "./abrir-anadir";
import { ARRASTRE_LIBRO, avance, cambiarSala, cuantos, metaDe, ORDENES, porcentaje, useBiblioteca } from "./datos";
import { Aviso, PAGINA, PRIMARIO } from "./estante";
import { MenuLibro, PaginaActual } from "./menu-libro";
import { arrastrable, Avance, Libros, Portada, rutaDe, TarjetaLibro } from "./portada";

const EN_CURSO = 6;
const RECIENTES = 8;

export function Inicio() {
  const { datos, error, setError, cargar } = useBiblioteca();
  const libros = datos?.libros ?? [];
  const [primero, ...otros] = libros.filter((l) => l.status === "reading").sort(ORDENES.reciente[1]);
  const favoritos = libros.filter((l) => l.favorite).sort(ORDENES.reciente[1]);
  return (
    <section aria-label="Inicio" className={`${PAGINA} gap-10`}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className="font-display text-4xl font-medium">Inicio</h1>
        <Racha />
      </header>
      <Aviso error={error} onReintentar={cargar} />
      {!datos && !error && <p className="text-muted">Cargando…</p>}
      {datos && !libros.length && (
        <div className="flex flex-col gap-3 rounded-sheet bg-sheet p-8">
          <p>Añade un PDF para leerlo, subrayarlo y preguntar sobre él, o un libro en papel para seguir su avance.</p>
          <button type="button" aria-haspopup="dialog" onClick={abrirAnadir} className={PRIMARIO}>
            Añadir un libro
          </button>
        </div>
      )}
      {primero && <SeguirLeyendo key={primero.id} libro={primero} onError={setError} />}
      {otros.length > 0 && (
        <Seccion titulo="También en curso" ver={otros.length > EN_CURSO ? ["/app/libros?estado=reading", "Ver todos"] : undefined}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-4">
            {otros.slice(0, EN_CURSO).map((l) => (
              <li key={l.id}>
                <Fila libro={l} />
              </li>
            ))}
          </ul>
        </Seccion>
      )}
      {favoritos.length > 0 && (
        <Seccion titulo="Favoritos" ver={["/app/favoritos", "Ver todos"]}>
          <ul className="flex gap-6 overflow-x-auto pt-1 pb-3 [scrollbar-width:thin]">
            {favoritos.slice(0, 12).map((l) => (
              <li key={l.id} className="w-35 shrink-0">
                <TarjetaLibro libro={l} onError={setError} />
              </li>
            ))}
          </ul>
        </Seccion>
      )}
      {!!datos?.salas.length && (
        <Seccion titulo="Salas">
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(340px,1fr))] gap-5 max-md:grid-cols-1">
            {datos.salas.map((s) => (
              <li key={s.id}>
                <TarjetaSala sala={s} libros={libros.filter((l) => l.subject_ids.includes(s.id)).sort(ORDENES.reciente[1])} onError={setError} />
              </li>
            ))}
          </ul>
        </Seccion>
      )}
      {libros.length > 0 && (
        <Seccion titulo="Añadidos hace poco" ver={["/app/libros?orden=anadido", "Todos los libros"]}>
          <Libros libros={[...libros].sort(ORDENES.anadido[1]).slice(0, RECIENTES)} onError={setError} />
        </Seccion>
      )}
    </section>
  );
}

function Seccion({ titulo, ver, children }: { titulo: string; ver?: [string, string]; children: React.ReactNode }) {
  return (
    <section aria-label={titulo} className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-display text-[28px] leading-none font-semibold">{titulo}</h2>
        {ver && (
          <Link href={ver[0]} className="text-ink-2 underline decoration-line underline-offset-4 hover:text-ink">
            {ver[1]}
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

/** Páginas de hoy y racha, en una línea. Sin nada que contar, o si falla, no sale. */
function Racha() {
  const [hoy, setHoy] = useState<Today | null>(null);
  useEffect(() => {
    let turno = 0; // solo vale la respuesta más nueva
    const pedir = () => {
      const n = ++turno;
      api.today(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC").then((h) => n === turno && setHoy(h), () => {});
    };
    pedir();
    window.addEventListener(LIBRARY_CHANGED, pedir);
    return () => {
      turno = -1;
      window.removeEventListener(LIBRARY_CHANGED, pedir);
    };
  }, []);
  if (!hoy) return null;
  const paginas = hoy.pages_today;
  const partes = [
    paginas > 0 && (paginas === 1 ? "1 página leída hoy" : `${paginas} páginas leídas hoy`),
    hoy.streak.days > 1 && `${hoy.streak.days} días seguidos`,
  ].filter((x) => !!x);
  return partes.length ? <p className="cifra text-ink-2">{partes.join(", ")}</p> : null;
}

/** El último libro abierto, con su último subrayado. */
function SeguirLeyendo({ libro, onError }: { libro: Reading; onError: (m: string) => void }) {
  const [ultimo, setUltimo] = useState<Highlight | null>(null);
  const doc = libro.document_id;
  useEffect(() => {
    if (!doc) return;
    let vivo = true;
    api.listHighlights(doc).then(
      ({ items }) => vivo && setUltimo(items.reduce<Highlight | null>((a, h) => (a && a.created_at >= h.created_at ? a : h), null)),
      () => {}, // sin subrayado la tarjeta sirve igual
    );
    return () => void (vivo = false);
  }, [doc]);
  const ruta = rutaDe(libro);
  const valor = avance(libro);
  const meta = metaDe(libro);
  return (
    <section
      aria-label="Seguir leyendo"
      style={{ "--tinte": libro.cover_color ?? "var(--accent)" } as React.CSSProperties}
      className="flex flex-wrap items-center gap-8 rounded-sheet bg-tinte p-8 max-md:gap-5 max-md:p-5"
    >
      <div {...arrastrable(libro)}>
        <Portada libro={libro} className="w-44 max-md:w-28" />
      </div>
      <div className="flex min-w-0 flex-1 basis-60 flex-col gap-3">
        <h2 className="line-clamp-3 font-display text-[44px] leading-[1.15] font-semibold break-words max-md:text-3xl">{libro.title}</h2>
        {libro.author && <p className="text-base text-ink-2">{libro.author}</p>}
        {valor !== null && (
          <div className="mt-2 flex max-w-md flex-col gap-2">
            <Avance valor={valor} />
            {doc && (
              <p className="cifra text-ink-2">
                Página {libro.pages_read} de {libro.total_pages}
              </p>
            )}
          </div>
        )}
        {meta && <p className="cifra text-ink-2">{meta}</p>}
        <div className="mt-2 flex items-center gap-2">
          {doc ? (
            <Link href={ruta} className={PRIMARIO}>
              Seguir leyendo
            </Link>
          ) : (
            <PaginaActual key={libro.pages_read} libro={libro} onError={onError} />
          )}
          <MenuLibro libro={libro} onError={onError} className="flex size-8 items-center justify-center rounded-control text-ink-2 hover:bg-(--velo) hover:text-ink focus-visible:outline-2 focus-visible:outline-accent" />
        </div>
      </div>
      {ultimo && (
        <Link href={`${ruta}?h=${ultimo.id}`} className="flex max-w-sm flex-1 basis-60 flex-col gap-3 rounded-block bg-(--velo) p-5 focus-visible:outline-2 focus-visible:outline-accent">
          <span className="flex items-center gap-2 text-ink-2">
            <span aria-hidden="true" className={`size-2.5 rounded-[3px] ${COLOR_BG[ultimo.color]}`} />
            Último subrayado, p. {ultimo.page_number}
          </span>
          <span className="line-clamp-5 font-read text-base leading-relaxed">{ultimo.text}</span>
        </Link>
      )}
    </section>
  );
}

function Fila({ libro }: { libro: Reading }) {
  const valor = avance(libro);
  const meta = metaDe(libro);
  return (
    <Link href={rutaDe(libro)} {...arrastrable(libro)} className="flex h-full items-center gap-4 rounded-block bg-sheet p-3.5 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent">
      <Portada libro={libro} sinAutor className="w-14" />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="line-clamp-2 font-display text-xl leading-[1.15] font-semibold break-words">{libro.title}</span>
        {libro.author && <span className="truncate text-ink-2">{libro.author}</span>}
        {valor !== null && (
          <span className="mt-1 flex items-center gap-2.5">
            <Avance valor={valor} className="flex-1" />
            <span className="cifra text-xs text-muted">{porcentaje(valor)}</span>
          </span>
        )}
        {meta && <span className="cifra text-xs text-ink-2">{meta}</span>}
      </span>
    </Link>
  );
}

const ABANICO = ["-rotate-9 left-0", "left-12 z-10 max-md:left-8", "left-24 rotate-9 max-md:left-16"];

function TarjetaSala({ sala, libros, onError }: { sala: Subject; libros: Reading[]; onError: (m: string) => void }) {
  const [encima, setEncima] = useState(false);
  const tres = libros.slice(0, 3);
  return (
    <Link
      href={`/app/s/${sala.id}`}
      style={{ "--tinte": colorDe(sala.id) } as React.CSSProperties}
      onDragOver={(e) => e.dataTransfer.types.includes(ARRASTRE_LIBRO) && (e.preventDefault(), setEncima(true))}
      onDragLeave={() => setEncima(false)}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(ARRASTRE_LIBRO);
        setEncima(false);
        if (!id) return;
        e.preventDefault();
        cambiarSala(id, sala.id, true).catch((x: Error) => onError(x.message));
      }}
      className={`flex min-h-44 items-center gap-4 overflow-hidden rounded-sheet bg-tinte p-6 focus-visible:outline-2 focus-visible:outline-accent ${encima ? "outline-2 outline-accent" : ""}`}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="line-clamp-3 font-display text-3xl leading-[1.15] font-semibold break-words hyphens-auto max-md:text-2xl">{sala.name}</span>
        <span className="text-ink-2">{cuantos(libros.length)}</span>
      </span>
      {tres.length > 0 && (
        <span aria-hidden="true" className="relative h-32 w-44 shrink-0 max-md:h-26 max-md:w-32">
          {tres.map((l, i) => (
            <span key={l.id} className={`absolute top-1 w-20 max-md:w-16 ${ABANICO[tres.length === 1 ? 1 : i]}`}>
              <Portada libro={l} sinAutor />
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}
