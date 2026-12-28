"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

const PASO = 1.5; // botones y clic
const RUEDA = 1.1; // Ctrl/⌘ + rueda o pellizco

/** Tamaño natural del SVG de Mermaid (su viewBox). */
function medidas(svg: string): { w: number; h: number } | null {
  const m = /viewBox="[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(svg);
  return m && Number(m[1]) > 0 && Number(m[2]) > 0 ? { w: Number(m[1]), h: Number(m[2]) } : null;
}

/** Un diagrama ajustado al ancho; con un clic se abre en grande, con zoom (`Visor`). */
export function Diagrama({ svg, alto }: { svg: string; alto?: string }) {
  const [abierto, setAbierto] = useState(false);
  if (!svg) return null;
  return (
    <>
      <button
        type="button"
        aria-label="Ampliar diagrama"
        title="Ampliar"
        // El clic y Enter no llegan al bloque de la página.
        onClick={(e) => {
          e.stopPropagation();
          setAbierto(true);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()}
        className="block w-full cursor-zoom-in overflow-auto [&>svg]:mx-auto [&>svg]:block"
        style={{ maxHeight: alto }}
        // securityLevel "strict": Mermaid sanea el SVG (sin scripts ni HTML en las etiquetas).
        dangerouslySetInnerHTML={{ __html: svg }}
      />
      {abierto && <Visor svg={svg} onClose={() => setAbierto(false)} />}
    </>
  );
}

/** El diagrama a pantalla completa. Clic: acerca hacia ese punto; Alt o Mayús + clic: aleja; arrastrar: mueve;
 *  Ctrl/⌘ + rueda: zoom hacia el cursor. */
export function Visor({ svg, onClose }: { svg: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const nat = medidas(svg) ?? { w: 800, h: 600 };
  const [z, setZ] = useState(0); // escala sobre el tamaño natural; 0 hasta medir el panel
  const ajuste = useRef(1);
  const ancla = useRef<{ fx: number; fy: number; x: number; y: number } | null>(null);
  const arrastre = useRef<{ x: number; y: number; l: number; t: number; movido: boolean } | null>(null);

  // El SVG lleva ids propios (estilos, puntas de flecha): la copia del visor los cambia para no repetirlos en la página.
  const id = /<svg[^>]*\sid="([^"]+)"/.exec(svg)?.[1];
  const html = (id ? svg.replaceAll(id, `${id}-visor`) : svg).replace("<svg ", `<svg style="width:${nat.w * z}px;height:auto;max-width:none" `);

  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal(); // modal: Esc cierra y el foco vuelve a donde estaba
    const p = panel.current!;
    const cabe = Math.min((p.clientWidth - 32) / nat.w, (p.clientHeight - 32) / nat.h); // menos el p-4
    ajuste.current = cabe > 0 ? cabe : 1;
    setZ(ajuste.current);
  }, [nat.w, nat.h]);

  /** Cambia la escala dejando quieto el punto (x, y) de la pantalla. */
  const zoomEn = (nueva: number, x: number, y: number) => {
    const s = panel.current?.querySelector("svg")?.getBoundingClientRect();
    if (s?.width && s.height) ancla.current = { fx: (x - s.left) / s.width, fy: (y - s.top) / s.height, x, y };
    setZ(Math.min(Math.max(4, ajuste.current * 4), Math.max(ajuste.current / 2, nueva)));
  };
  const zoomCentro = (f: number) => {
    const r = panel.current!.getBoundingClientRect();
    zoomEn(z * f, r.left + r.width / 2, r.top + r.height / 2);
  };

  useLayoutEffect(() => {
    const a = ancla.current;
    const p = panel.current;
    const s = p?.querySelector("svg")?.getBoundingClientRect();
    if (!a || !p || !s) return;
    ancla.current = null;
    p.scrollLeft += s.left + a.fx * s.width - a.x;
    p.scrollTop += s.top + a.fy * s.height - a.y;
  }, [z]);

  const zoomEnRef = useRef(zoomEn);
  const zRef = useRef(z);
  useEffect(() => {
    zoomEnRef.current = zoomEn;
    zRef.current = z;
  });
  useEffect(() => {
    const p = panel.current!;
    // Ctrl + rueda (y el pellizco, que llega así) haría zoom a toda la página: aquí solo al diagrama.
    const rueda = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomEnRef.current(zRef.current * (e.deltaY < 0 ? RUEDA : 1 / RUEDA), e.clientX, e.clientY);
    };
    p.addEventListener("wheel", rueda, { passive: false });
    return () => p.removeEventListener("wheel", rueda);
  }, []);

  const boton = "flex h-7 min-w-7 items-center justify-center rounded-control border border-line bg-sheet px-1.5 text-[12px] text-ink-2 hover:bg-soft";
  return (
    <dialog
      ref={dialog}
      aria-label="Diagrama ampliado"
      // El evento llega tarde: si en desarrollo React volvió a montarlo, ya está abierto otra vez.
      onClose={() => !dialog.current?.open && onClose()}
      // Nada de lo que pasa aquí llega al bloque ni a los atajos de la pantalla de atrás.
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === dialog.current) dialog.current?.close(); // el fondo
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="m-auto h-[calc(100dvh-2rem)] max-h-none w-[calc(100vw-2rem)] max-w-none flex-col overflow-hidden rounded-[16px] border border-line bg-sheet text-ink shadow-sheet backdrop:bg-scrim open:flex"
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted">Clic para acercar, Alt+clic para alejar, arrastra para moverte</span>
        <button type="button" aria-label="Alejar diagrama" className={boton} onClick={() => zoomCentro(1 / PASO)}>
          −
        </button>
        <span className="cifra w-12 text-center text-[12px] text-muted">{z ? `${Math.round(z * 100)} %` : ""}</span>
        <button type="button" aria-label="Acercar diagrama" className={boton} onClick={() => zoomCentro(PASO)}>
          +
        </button>
        <button type="button" className={boton} onClick={() => setZ(ajuste.current)}>
          Ajustar
        </button>
        <button type="button" aria-label="Cerrar" className={boton} onClick={() => dialog.current?.close()}>
          ✕
        </button>
      </div>
      <div
        ref={panel}
        data-testid="visor-panel"
        // m-auto en un flex centra el diagrama pequeño sin recortar el grande.
        className="flex min-h-0 flex-1 cursor-zoom-in touch-none overflow-auto p-4 select-none active:cursor-grabbing [&>svg]:m-auto [&>svg]:shrink-0"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const p = e.currentTarget;
          arrastre.current = { x: e.clientX, y: e.clientY, l: p.scrollLeft, t: p.scrollTop, movido: false };
          p.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          const a = arrastre.current;
          if (!a) return;
          const dx = e.clientX - a.x;
          const dy = e.clientY - a.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) a.movido = true;
          if (!a.movido) return;
          e.currentTarget.scrollLeft = a.l - dx;
          e.currentTarget.scrollTop = a.t - dy;
        }}
        onPointerUp={(e) => {
          const a = arrastre.current;
          arrastre.current = null;
          if (a && !a.movido) zoomEn(z * (e.altKey || e.shiftKey ? 1 / PASO : PASO), e.clientX, e.clientY);
        }}
        onPointerCancel={() => (arrastre.current = null)}
        dangerouslySetInnerHTML={{ __html: z ? html : "" }}
      />
    </dialog>
  );
}
