"use client";

// Notas al margen del lector (diseño C: https://claude.ai/artifact/WKzdPFsaMXVwMfHfNDMUKn): la tarjeta de cada subrayado,
// que el visor coloca a la altura de su línea, y el mapa del libro para saltar de uno a otro sin recorrer una lista.
import { useEffect, useRef, useState } from "react";
import type { Highlight, Note } from "@/lib/api-types";
import { COLOR_BG } from "@/lib/highlight-colors";
import { agrupar } from "./colocar";

const foco = "focus-visible:outline-2 focus-visible:outline-accent";

export function Tarjeta(p: {
  h: Highlight;
  notas: Note[];
  significado: string;
  abierta: boolean;
  onAbrir: () => void;
  acciones: { label: string; run: (h: Highlight) => void }[];
  /** Lo abierto desde el subrayado (sus notas, enlazar o la IA): ocupa el lugar de las notas y las acciones. */
  children?: React.ReactNode;
}) {
  const abierta = p.abierta || !!p.children;
  return (
    <article
      aria-label={`Subrayado de la página ${p.h.page_number}`}
      className={`flex flex-col gap-2 rounded-block border bg-sheet px-2.5 py-2 ${abierta ? "border-accent shadow-sheet" : "border-line"}`}
    >
      <button type="button" aria-expanded={abierta} onClick={p.onAbrir} className={`flex w-full items-start gap-2 rounded-control text-left text-sm ${foco}`}>
        <span aria-hidden className={`mt-1 size-3 shrink-0 rounded-[3px] border border-black/20 ${COLOR_BG[p.h.color]}`} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-1 font-read text-muted">
            <span className="sr-only">{p.significado}: </span>
            {p.h.text}
          </span>
          {!p.children &&
            p.notas.map((n) => (
              <span key={n.id} className={`mt-0.5 break-words whitespace-pre-line text-ink ${abierta ? "block" : "line-clamp-3"}`}>
                <span className="sr-only">Nota: </span>
                {n.body}
              </span>
            ))}
        </span>
      </button>
      {p.children}
      {abierta && !p.children && (
        <div className="flex flex-wrap gap-1.5">
          {p.acciones.map((a) => (
            <button key={a.label} type="button" onClick={() => a.run(p.h)} className={`rounded-control border border-line px-2 py-1 text-xs text-ink-2 hover:bg-soft ${foco}`}>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}

const FILA = 26; // px por fila del mapa
const MARCAS = 4; // las que caben en una fila

/** Mapa del libro: una fila por página con subrayados (o por tramo, si son muchas) y botones al anterior y al siguiente. */
export function Mapa({ orden, page, sel, onIr }: { orden: Highlight[]; page: number; sel: string | null; onIr: (h: Highlight) => void }) {
  const caja = useRef<HTMLDivElement>(null);
  const [filas, setFilas] = useState(20);
  useEffect(() => {
    const el = caja.current!;
    const ro = new ResizeObserver(() => setFilas(Math.max(1, Math.floor(el.clientHeight / FILA))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Desde el elegido si se sigue en su página; si no, desde la página que se está leyendo.
  const i = orden.findIndex((h) => h.id === sel && h.page_number === page);
  const antes = i >= 0 ? orden[i - 1] : orden.findLast((h) => h.page_number < page);
  const despues = i >= 0 ? orden[i + 1] : orden.find((h) => h.page_number >= page);
  const flecha = `grid size-8 shrink-0 place-items-center rounded-control border border-line text-ink-2 hover:bg-soft disabled:opacity-40 ${foco}`;
  return (
    <nav aria-label="Mapa de subrayados" className="flex w-14 shrink-0 flex-col items-center gap-1.5 border-l border-line bg-sheet px-1.5 py-2">
      <button type="button" aria-label="Subrayado anterior" disabled={!antes} onClick={() => antes && onIr(antes)} className={flecha}>
        <span aria-hidden>↑</span>
      </button>
      <button type="button" aria-label="Subrayado siguiente" disabled={!despues} onClick={() => despues && onIr(despues)} className={flecha}>
        <span aria-hidden>↓</span>
      </button>
      <div ref={caja} className="flex min-h-0 w-full flex-1 flex-col justify-evenly overflow-hidden">
        {agrupar(orden, filas).map((g) => {
          const aqui = page >= g.desde && page <= g.hasta;
          const donde = g.desde === g.hasta ? `Página ${g.desde}` : `Páginas ${g.desde} a ${g.hasta}`;
          const nombre = `${donde}: ${g.hs.length} ${g.hs.length === 1 ? "subrayado" : "subrayados"}`;
          return (
            <button
              key={g.desde}
              type="button"
              aria-label={nombre}
              title={nombre}
              aria-current={aqui || undefined}
              onClick={() => onIr(g.hs[0])}
              style={{ height: FILA }}
              className={`flex w-full shrink-0 items-center gap-1 rounded-control px-1 focus-visible:-outline-offset-2 ${foco} ${aqui ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft"}`}
            >
              <span className="cifra min-w-5 text-left text-[11px]">{g.desde}</span>
              <span aria-hidden className="flex flex-1 flex-col gap-0.5">
                {g.hs.slice(0, MARCAS).map((h) => (
                  <span key={h.id} className={`h-[3px] rounded-[1px] ring-[0.5px] ring-black/30 ${COLOR_BG[h.color]}`} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
