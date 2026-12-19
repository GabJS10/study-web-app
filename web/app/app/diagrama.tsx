"use client";

import { useEffect, useRef, useState } from "react";

const PASO = 1.25;
const MIN = 0.25;
const MAX = 4;

/** Ancho natural del SVG de Mermaid (su viewBox). */
function anchoNatural(svg: string): number {
  const m = /viewBox="[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/.exec(svg);
  return m ? Number(m[1]) : 0;
}

/** Muestra el SVG de un diagrama con zoom propio: botones, y Ctrl/⌘ + rueda o pellizco en el panel táctil.
 *  Sin zoom se ve como siempre (ajustado al ancho); con zoom, el panel se desplaza. */
export function Diagrama({ svg, alto }: { svg: string; alto?: string }) {
  const [zoom, setZoom] = useState<number | null>(null); // null: ajustado al ancho
  const caja = useRef<HTMLDivElement>(null);
  const natural = anchoNatural(svg);

  // Escala con la que se ve ahora (ajustado = ancho dibujado / ancho natural).
  const actual = () => zoom ?? ((caja.current?.querySelector("svg")?.getBoundingClientRect().width || natural) / natural || 1);
  const cambiar = (f: number) => setZoom(Math.min(MAX, Math.max(MIN, actual() * f)));

  const cambiarRef = useRef(cambiar);
  useEffect(() => {
    cambiarRef.current = cambiar;
  });
  const hay = svg !== "";
  useEffect(() => {
    const el = caja.current; // no existe hasta que llega el SVG

    if (!el) return;
    // Ctrl + rueda (y el pellizco, que llega así) haría zoom a toda la página: aquí solo al diagrama.
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      cambiarRef.current(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    el.addEventListener("wheel", rueda, { passive: false });
    return () => el.removeEventListener("wheel", rueda);
  }, [hay]);

  if (!svg) return null;
  const boton = "flex h-6 min-w-6 items-center justify-center rounded-control border border-line bg-sheet px-1 text-[12px] text-ink-2 hover:bg-soft";
  // Con zoom, el primer style gana al de Mermaid (que limita el ancho con max-width).
  return (
    <div className="relative">
      {natural > 0 && (
        // Los clics y Enter en los controles no llegan al bloque, que se pone a editar con ellos; Escape sí sube (cierra la vista previa).
        <div className="absolute top-1 right-1 z-10 flex gap-1" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()}>
          <button type="button" aria-label="Alejar diagrama" className={boton} onClick={() => cambiar(1 / PASO)}>
            −
          </button>
          <button type="button" aria-label="Acercar diagrama" className={boton} onClick={() => cambiar(PASO)}>
            +
          </button>
          <button type="button" aria-label="Ajustar diagrama al ancho" className={boton} disabled={zoom === null} onClick={() => setZoom(null)}>
            {zoom === null ? "Ajustado" : `${Math.round(zoom * 100)} %`}
          </button>
        </div>
      )}
      <div
        ref={caja}
        className="overflow-auto pt-8 [&>svg]:mx-auto [&>svg]:block"
        style={{ maxHeight: alto }}
        // securityLevel "strict": Mermaid sanea el SVG (sin scripts ni HTML en las etiquetas).
        dangerouslySetInnerHTML={{ __html: zoom !== null ? svg.replace("<svg ", `<svg style="width:${natural * zoom}px;height:auto" `) : svg }}
      />
    </div>
  );
}
