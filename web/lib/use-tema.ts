// Tema efectivo de la app para componentes de cliente. Aparte de lib/tema.ts porque ese lo importa
// app/layout.tsx (componente de servidor), que no puede depender de hooks de React.
import { useSyncExternalStore } from "react";

function suscribirEfectivo(cb: () => void) {
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => obs.disconnect();
}

/** El que está puesto en <html data-theme> (lib/tema.ts); sin él, oscuro como en globals.css. */
export const useTemaEfectivo = (): "light" | "dark" =>
  useSyncExternalStore(suscribirEfectivo, () => (document.documentElement.dataset.theme === "light" ? "light" : "dark"), () => "dark");
