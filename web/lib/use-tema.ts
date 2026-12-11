// Tema efectivo de la app para componentes de cliente. Aparte de lib/tema.ts porque ese lo importa
// app/layout.tsx (componente de servidor), que no puede depender de hooks de React.
import { useSyncExternalStore } from "react";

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
