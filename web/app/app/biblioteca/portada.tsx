"use client";

// La portada de un libro y su tarjeta (docs/plan-lectores.md, fase 3; de ../atril/src/library/Cover.tsx).
import Link from "next/link";
import type { Reading } from "@/lib/api-types";
import { ARRASTRE_LIBRO, avance, cambiarLibro, porcentaje, tonoDe } from "./datos";
import { MenuLibro } from "./menu-libro";

/** La imagen del libro o, si no tiene, una tipográfica. Decorativa: el título va siempre escrito al lado. */
export function Portada({ libro, className = "w-full", sinAutor }: { libro: Reading; className?: string; sinAutor?: boolean }) {
  return (
    <div aria-hidden="true" data-tono={tonoDe(libro.id)} className={`portada relative shrink-0 ${className}`}>
      {libro.cover_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- la API redirige a un enlace firmado que caduca: next/image no puede guardarlo
        <img src={libro.cover_url} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
      ) : (
        <div className="flex size-full flex-col justify-between bg-(--cara) pt-[12cqw] pr-[7cqw] pb-[10cqw] pl-[13cqw] text-(--tinta)">
          <div>
            <div className="mb-[4.5cqw] h-px bg-current opacity-50" />
            <div className="line-clamp-5 font-display text-[14.5cqw] leading-[1.15] font-semibold break-words">{libro.title}</div>
          </div>
          <div className="size-[8cqw] shrink-0 rounded-full bg-(--marca)" />
          {!sinAutor && <div className="line-clamp-2 text-[5.6cqw] leading-[1.3] font-semibold">{libro.author ?? ""}</div>}
        </div>
      )}
    </div>
  );
}

export function Avance({ valor, className = "" }: { valor: number | null; className?: string }) {
  return (
    <div aria-hidden="true" className={`h-1 overflow-hidden rounded-full bg-ink/12 ${className}`}>
      <div className="h-full bg-accent" style={{ width: `${Math.min(1, valor ?? 0) * 100}%` }} />
    </div>
  );
}

export const rutaDe = (l: Reading) => (l.document_id ? `/app/d/${l.document_id}` : null);

/** Lo que hace falta para arrastrar un libro a una Sala; con el teclado se hace desde su menú. */
export const arrastrable = (l: Reading) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(ARRASTRE_LIBRO, l.id);
    e.dataTransfer.effectAllowed = "copy";
  },
});

const FLOTANTE = "flex size-8 items-center justify-center rounded-full bg-sheet/90 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:opacity-100";

export function TarjetaLibro({ libro, onError }: { libro: Reading; onError: (m: string) => void }) {
  const ruta = rutaDe(libro);
  const valor = avance(libro);
  const cuerpo = (
    <>
      <Portada libro={libro} className="w-full transition-transform duration-(--dur-3) ease-out group-hover:-translate-y-1" />
      <span className="mt-3 line-clamp-2 font-display text-xl leading-[1.15] font-semibold break-words">{libro.title}</span>
      {libro.author && <span className="block truncate text-ink-2">{libro.author}</span>}
    </>
  );
  return (
    <article className="group relative min-w-0" {...arrastrable(libro)}>
      {ruta ? (
        <Link href={ruta} draggable={false} className="block rounded-control focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent">
          {cuerpo}
        </Link>
      ) : (
        cuerpo
      )}
      {libro.status === "done" ? (
        <p className="mt-1.5 text-muted">Terminado</p>
      ) : (
        libro.status === "reading" &&
        valor !== null && (
          <div className="mt-2 flex items-center gap-2.5">
            <Avance valor={valor} className="flex-1" />
            <span className="cifra text-xs text-muted">{porcentaje(valor)}</span>
          </div>
        )
      )}
      {/* Sobre la esquina de abajo de la portada: arriba taparían el título. La estrella, fija en la esquina. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex aspect-2/3 flex-row-reverse items-end gap-1.5 p-2 *:pointer-events-auto">
        <button
          type="button"
          aria-pressed={libro.favorite}
          aria-label={`Favorito: ${libro.title}`}
          title={libro.favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
          onClick={() => cambiarLibro(libro.id, { favorite: !libro.favorite }).catch((e: Error) => onError(e.message))}
          className={`${FLOTANTE} ${libro.favorite ? "text-accent" : "text-ink opacity-0 group-hover:opacity-100"}`}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill={libro.favorite ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
            <path d={ESTRELLA} />
          </svg>
        </button>
        <MenuLibro libro={libro} onError={onError} className={`${FLOTANTE} text-ink opacity-0 group-hover:opacity-100 aria-expanded:opacity-100`} />
      </div>
    </article>
  );
}

export const ESTRELLA = "m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z";

/** Cuadrícula de libros. */
export function Libros({ libros, onError }: { libros: Reading[]; onError: (m: string) => void }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-x-6 gap-y-8">
      {libros.map((l) => (
        <li key={l.id}>
          <TarjetaLibro libro={l} onError={onError} />
        </li>
      ))}
    </ul>
  );
}
