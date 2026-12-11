// Tema de la app (docs/plan-diseno.md, bloque A): lo elige Perfil y se guarda en localStorage.
// «Sistema» no guarda nada: manda prefers-color-scheme (ver app/globals.css).
import { useSyncExternalStore } from "react";

export type Tema = "sistema" | "light" | "dark";
export const TEMA_KEY = "estudio:tema:app";

/** Script en línea del <head> (app/layout.tsx): aplica el tema guardado antes de pintar, sin destello. */
export const temaScript = `(function(){try{var t=localStorage.getItem("${TEMA_KEY}");if(t==="light"||t==="dark")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;

export function leerTema(): Tema {
  try {
    const t = localStorage.getItem(TEMA_KEY);
    return t === "light" || t === "dark" ? t : "sistema";
  } catch {
    return "sistema";
  }
}

export function aplicarTema(t: Tema) {
  const html = document.documentElement;
  try {
    if (t === "sistema") localStorage.removeItem(TEMA_KEY);
    else localStorage.setItem(TEMA_KEY, t);
  } catch {
    // sin localStorage el tema vale solo para esta visita
  }
  if (t === "sistema") delete html.dataset.theme;
  else html.dataset.theme = t;
  window.dispatchEvent(new Event(CAMBIO));
}

const CAMBIO = "estudio:tema";
/** Para useSyncExternalStore: avisa cuando cambia el tema, aquí o en otra pestaña. */
export function suscribirTema(cb: () => void) {
  window.addEventListener(CAMBIO, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CAMBIO, cb);
    window.removeEventListener("storage", cb);
  };
}

function suscribirEfectivo(cb: () => void) {
  const mq = window.matchMedia?.("(prefers-color-scheme: dark)"); // jsdom no lo tiene
  mq?.addEventListener("change", cb);
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    mq?.removeEventListener("change", cb);
    obs.disconnect();
  };
}

/** Tema efectivo de la app: el que fija <html data-theme>, o el del sistema. */
export function useTemaEfectivo(): "light" | "dark" {
  return useSyncExternalStore(
    suscribirEfectivo,
    () => {
      const t = document.documentElement.dataset.theme;
      return t === "dark" || t === "light" ? t : window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    },
    () => "light",
  );
}
