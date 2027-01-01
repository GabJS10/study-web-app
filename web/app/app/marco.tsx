"use client";

// El marco de la app: barra lateral y fila superior. En el lector no hay marco: la misma fila pasa a ser una píldora
// flotante que se oculta al leer (docs/plan-lectores.md, fase 4). Es siempre el mismo elemento, así que el pomodoro y el
// asistente no se desmontan al entrar o salir: siguen el sonido y una respuesta a medias.
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Sidebar } from "./sidebar";
import { TransicionRuta } from "./transicion-ruta";

const LECTOR = "/app/d/";
export const OCULTAR_MS = 2000;
export const REVISAR_MS = 250;

const Hueco = createContext<HTMLElement | null>(null);

/** Dónde pinta sus controles el lector de este documento. Null si es otro el que está a la vista: Next deja montados los anteriores. */
export function useHueco(id: string) {
  const el = useContext(Hueco);
  return el?.dataset.documento === id ? el : null;
}

export function Marco({ herramientas, children }: { herramientas: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  const documento = pathname.startsWith(LECTOR) ? pathname.slice(LECTOR.length) : null;
  const [hueco, setHueco] = useState<HTMLElement | null>(null);
  const barra = useRef<HTMLDivElement>(null);
  const visible = useVisible(documento, barra);

  return (
    <>
      <Sidebar />
      <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div
          ref={barra}
          data-lector={documento ? "" : undefined}
          // Sin transform ni filtros: los paneles fijos de dentro se medirían contra la píldora y no contra la pantalla.
          // z-20: por debajo del menú de selección del visor (z-30), salvo con el asistente abierto.
          className={
            documento
              ? `group/barra fixed inset-x-0 bottom-4 z-20 mx-auto flex w-fit max-w-[calc(100%-1rem)] flex-wrap items-center justify-center gap-1 rounded-block border border-line bg-sheet p-1.5 shadow-sheet transition-opacity duration-(--dur-2) has-[aside]:z-40 lg:has-[[data-notas]]:right-80 lg:has-[aside]:right-96! ${visible ? "" : "pointer-events-none opacity-0"}`
              : "flex items-center justify-end gap-2 px-3.5 pt-2"
          }
        >
          {documento && <div key={documento} ref={setHueco} data-documento={documento} className="contents" />}
          {herramientas}
        </div>
        <Hueco value={hueco}>
          <TransicionRuta>{children}</TransicionRuta>
        </Hueco>
      </main>
    </>
  );
}

/** Oculta la píldora a los 2 s sin usarla (como Atril). Vuelve al mover el ratón, tocar la hoja o pulsar Tab. */
function useVisible(documento: string | null, barra: React.RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const el = barra.current;
    if (!documento || !el) return;
    let t: ReturnType<typeof setTimeout>;
    const armar = () => {
      clearTimeout(t);
      t = setTimeout(() => (enUso(barra.current) ? esperar() : setVisible(false)), OCULTAR_MS);
    };
    // En uso: los 2 s cuentan desde que se deja de usar.
    const esperar = () => {
      t = setTimeout(() => (enUso(barra.current) ? esperar() : armar()), REVISAR_MS);
    };
    const mostrar = () => (setVisible(true), armar());
    // Con el dedo, arrastrar la hoja es leer: solo la muestra un toque (click).
    const alMover = (e: PointerEvent) => e.pointerType !== "touch" && mostrar();
    const alTeclear = (e: KeyboardEvent) => e.key === "Tab" && mostrar();
    mostrar();
    window.addEventListener("pointermove", alMover);
    window.addEventListener("click", mostrar);
    window.addEventListener("keydown", alTeclear);
    el.addEventListener("focusin", mostrar); // el asistente abierto desde Buscar con Ctrl+Enter: sin clic ni Tab
    return () => {
      clearTimeout(t);
      window.removeEventListener("pointermove", alMover);
      window.removeEventListener("click", mostrar);
      window.removeEventListener("keydown", alTeclear);
      el.removeEventListener("focusin", mostrar);
    };
  }, [documento, barra]);
  return visible;
}

/** Foco de teclado (el de un clic no: se quedaría a la vista hasta pulsar en otro sitio), ratón encima o algo abierto en la píldora; texto seleccionado, un menú, un error o el PDF cargando en el lector. */
function enUso(barra: HTMLElement | null) {
  if (!barra) return false;
  if (barra.querySelector(':focus-visible, [aria-expanded="true"]')) return true;
  if (barra.matches(":hover") && window.matchMedia?.("(hover: hover)").matches) return true;
  if (getSelection()?.isCollapsed === false) return true;
  // Los lectores anteriores siguen montados, pero ocultos: los suyos no cuentan.
  return [...document.querySelectorAll("main [role=alert], main [role=toolbar], main [data-cargando]")].some((el) => el.checkVisibility?.() ?? true);
}
