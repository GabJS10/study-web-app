// Por dónde va la lectura (docs/plan-lectores.md, «Posición»). Leer guarda el lugar tras 1 s quieto; un salto por una cita,
// un enlace o la búsqueda no lo cambia hasta que se sigue leyendo desde ahí, es decir, hasta pasar a una página posterior.
export type Lugar = { page: number; offset: number };

export const ESPERA_MS = 1000;

/** `guardar`: la petición (`urgente`: la página se cierra). `volver`: el lugar al que ofrecer la vuelta, o null. */
export function seguimiento(inicial: Lugar | null, guardar: (l: Lugar, urgente: boolean) => Promise<unknown>, volver: (l: Lugar | null) => void) {
  let leido = inicial; // el último lugar de lectura
  let desde: number | null = null; // tras un salto: la página más baja vista desde entonces
  let pendiente: Lugar | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cola: Promise<unknown> = Promise.resolve(); // de a una y en orden: una respuesta lenta no pisa a la siguiente

  const enviar = (urgente = false) => {
    clearTimeout(timer);
    const l = pendiente;
    if (!l) return;
    pendiente = null;
    const pedir = () => guardar(l, urgente).catch(() => (pendiente ??= l)); // si falla, va con el próximo movimiento
    if (urgente) void pedir();
    else cola = cola.then(pedir);
  };
  const leer = (l: Lugar) => {
    if (desde !== null) volver(null);
    desde = null;
    leido = pendiente = l;
    clearTimeout(timer);
    timer = setTimeout(enviar, ESPERA_MS);
  };

  return {
    /** El visor aplicó un salto que no es leer. */
    salta(l: Lugar) {
      if (leido?.page === l.page) return leer(l);
      desde = l.page;
      volver(leido);
    },
    /** El lector se movió: con el scroll, las flechas o los botones de página. */
    mueve(l: Lugar) {
      if (desde === null || l.page > desde) leer(l);
      else desde = l.page;
    },
    /** Vuelve al lugar de lectura. */
    vuelve() {
      desde = null;
      volver(null);
      return leido;
    },
    enviar,
  };
}
