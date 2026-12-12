"use client";

// Fundido al cambiar de sección de la app (docs/plan-diseno.md, bloque D). Siempre el mismo: el <ViewTransition>
// de React animaba distinto según la sección estuviera en caché o cargando, y lanzaba una transición del navegador
// en cada transición del router (también en el lector), que a veces se abortaba con InvalidStateError.
import { usePathname } from "next/navigation";
import { useLayoutEffect, useRef } from "react";

const DURACION = 180; // --dur-2 (app/globals.css)

export function TransicionRuta({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const ref = useRef<HTMLDivElement>(null);
  const primera = useRef(true);
  useLayoutEffect(() => {
    if (primera.current) return void (primera.current = false); // al cargar no se anima
    // Web Animations no sigue la regla de «reducir movimiento» de globals.css: se mira aquí.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    ref.current?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: DURACION, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
  }, [pathname]);
  return (
    // min-h-0: en el lector la altura es la que queda de pantalla, y el PDF y su panel scrollean cada uno por su lado.
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      {children}
    </div>
  );
}
