"use client";

// Preguntas de confirmación con el diseño de la app, en lugar de confirm(). <Confirmacion /> va una vez, en el layout.
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const CONFIRMAR = "estudio:confirmar";
let ultima = 0;
type Peticion = { id: number; mensaje: string; accion: string; responder: (si: boolean) => void };

/** Abre la pregunta y espera la respuesta: true solo si se pulsa `accion`; cancelar, Esc o el fondo dan false. */
export const confirmar = (mensaje: string, accion: string) =>
  new Promise<boolean>((responder) => window.dispatchEvent(new CustomEvent<Peticion>(CONFIRMAR, { detail: { id: ++ultima, mensaje, accion, responder } })));

export function Confirmacion() {
  const [cola, setCola] = useState<Peticion[]>([]);
  useEffect(() => {
    const abrir = (e: Event) => setCola((c) => [...c, (e as CustomEvent<Peticion>).detail]);
    window.addEventListener(CONFIRMAR, abrir);
    return () => window.removeEventListener(CONFIRMAR, abrir);
  }, []);
  const p = cola[0];
  return p ? <Pregunta key={p.id} {...p} responder={(si) => (setCola((c) => c.slice(1)), p.responder(si))} /> : null;
}

function Pregunta({ mensaje, accion, responder }: Omit<Peticion, "id">) {
  const dialog = useRef<HTMLDialogElement>(null);
  const si = useRef(false);
  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal(); // modal: Esc cierra y el foco vuelve a donde estaba
  }, []);
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-labelledby="confirmar-mensaje"
      // El evento llega tarde: si en desarrollo React volvió a montarlo, ya está abierto otra vez.
      onClose={() => !dialog.current?.open && responder(si.current)}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()} // el fondo
      onKeyDown={(e) => e.stopPropagation()} // los atajos de la pantalla de atrás no actúan
      className="aparece-sube m-auto w-[calc(100%-2rem)] max-w-[420px] rounded-[16px] border border-line bg-sheet text-ink shadow-sheet backdrop:bg-scrim"
    >
      <div className="flex flex-col gap-4 p-4">
        <p id="confirmar-mensaje" className="text-sm break-words">
          {mensaje}
        </p>
        <div className="flex justify-end gap-2">
          {/* Va primero para recibir el foco al abrir: un Enter de más no borra nada. */}
          <button type="button" className="rounded-control border border-line px-3 py-1.5 text-sm text-ink-2 hover:bg-soft" onClick={() => dialog.current?.close()}>
            Cancelar
          </button>
          <button type="button" className="rounded-control bg-accent px-3 py-1.5 text-sm font-medium text-on-accent" onClick={() => ((si.current = true), dialog.current?.close())}>
            {accion}
          </button>
        </div>
      </div>
    </dialog>
  );
}
