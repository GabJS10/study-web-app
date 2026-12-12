// La ventana de Buscar vive en la URL de la pantalla abierta (?buscar=…&materia=…): con el parámetro está abierta, sin
// él está cerrada. Así «atrás» desde un resultado la recupera (docs/plan-mejoras-2.md, bloque B).

/** Cambia solo los parámetros de la búsqueda, sin navegar; null cierra la ventana. Next lo refleja en useSearchParams. */
export function urlDeBuscar(buscar: { q: string; materia: string } | null) {
  const params = new URLSearchParams(location.search);
  params.delete("buscar");
  params.delete("materia");
  if (buscar) {
    params.set("buscar", buscar.q);
    if (buscar.materia) params.set("materia", buscar.materia);
  }
  const url = location.pathname + (params.size ? `?${params}` : "");
  if (location.pathname + location.search !== url) window.history.replaceState(null, "", url);
}

/** Next tarda en reflejar la URL (60–230 ms medidos en desarrollo) y lo que se teclea entretanto se perdería: el evento
 * abre la ventana en el acto. */
export const ABRIR = "estudio:buscar";
export function abrirBuscar() {
  window.dispatchEvent(new Event(ABRIR));
  urlDeBuscar({ q: "", materia: "" });
}

/** Se eligió un resultado: el lector salta aunque la URL no cambie (el mismo resultado, después de haber pasado páginas). */
export const RESULTADO = "estudio:resultado";
