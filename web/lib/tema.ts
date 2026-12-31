// Tema de la app (docs/plan-lectores.md, fase 2): lo elige Perfil y se guarda en localStorage. Sin elegir, oscuro.
// <html data-theme> lleva siempre el tema que se ve, «light» o «dark»; «sistema» se resuelve aquí y en el script.
export type Tema = "sistema" | "light" | "dark";
export const TEMA_KEY = "estudio:tema:app";

/** Script en línea del <head> (app/layout.tsx): aplica el tema guardado antes de pintar, sin destello, y sigue al sistema solo si se guardó «sistema». */
export const temaScript = `(function(){var m=window.matchMedia&&matchMedia("(prefers-color-scheme: light)");function a(e){var t;try{t=localStorage.getItem("${TEMA_KEY}")}catch(x){}if(e&&t!=="sistema")return;document.documentElement.setAttribute("data-theme",t==="light"||(t==="sistema"&&m&&m.matches)?"light":"dark")}a();if(m)m.addEventListener("change",a)})()`;

export function leerTema(): Tema {
  try {
    const t = localStorage.getItem(TEMA_KEY);
    return t === "light" || t === "sistema" ? t : "dark";
  } catch {
    return "dark";
  }
}

export function aplicarTema(t: Tema) {
  try {
    localStorage.setItem(TEMA_KEY, t);
  } catch {
    // sin localStorage el tema vale solo para esta visita
  }
  const claro = t === "light" || (t === "sistema" && !!window.matchMedia?.("(prefers-color-scheme: light)").matches);
  const cambiar = () => {
    document.documentElement.dataset.theme = claro ? "light" : "dark";
    window.dispatchEvent(new Event(CAMBIO));
  };
  // Fundido de toda la pantalla donde el navegador lo soporta (y sin «reducir movimiento», ver app/globals.css).
  if (document.startViewTransition) document.startViewTransition(cambiar);
  else cambiar();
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

