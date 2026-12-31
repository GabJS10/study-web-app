"use client";

// Opciones de un libro: en qué Salas está, su estado, la página actual si es en papel, y la papelera.
import Link from "next/link";
import { useId, useState } from "react";
import { api, notifyLibraryChanged } from "@/lib/api-client";
import type { Reading, Subject } from "@/lib/api-types";
import { confirmar } from "../confirmar";
import { cambiarLibro, cambiarSala, porPosicion } from "./datos";

/** Pregunta y lo manda; false si se cancela. */
export async function aLaPapelera(libro: Reading) {
  const que = libro.document_id ? "Van con él su PDF, sus subrayados y sus notas. Sus cuadernos se conservan." : "Sus cuadernos se conservan.";
  if (!(await confirmar(`¿Mandar «${libro.title}» a la papelera? ${que}`, "Mandar a la papelera"))) return false;
  await api.deleteReading(libro.id);
  notifyLibraryChanged();
  return true;
}

const FILA = "flex min-h-[30px] w-full items-center gap-2 rounded-control px-2.5 text-left hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent";

export function MenuLibro({ libro, className, onError }: { libro: Reading; className: string; onError: (m: string) => void }) {
  const id = useId();
  const [abierto, setAbierto] = useState(false);
  const [salas, setSalas] = useState<Subject[] | null>(null);
  const hacer = (p: Promise<unknown>) => p.catch((e: Error) => onError(e.message));
  const cerrar = () => document.getElementById(id)?.hidePopover();

  return (
    <>
      <button type="button" popoverTarget={id} aria-expanded={abierto} aria-label={`Opciones de ${libro.title}`} title="Opciones" className={className}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <div
        id={id}
        popover="auto"
        role="group"
        aria-label={`Opciones de ${libro.title}`}
        onToggle={(e) => {
          const si = e.newState === "open";
          setAbierto(si);
          if (si) hacer(api.listSubjects().then((r) => setSalas(porPosicion(r.items))));
        }}
        className="aparece menu-boton max-h-80 w-60 overflow-y-auto rounded-block border border-line bg-sheet p-1.5 text-sm text-ink shadow-sheet"
      >
        {/* El contenido solo con el menú abierto: una biblioteca grande tiene cientos de menús. */}
        {abierto && (
          <>
            {!libro.document_id && (
              <div className="mb-1 border-b border-line px-2.5 pt-1 pb-2">
                <PaginaActual libro={libro} onError={onError} />
              </div>
            )}
            {!!salas?.length && (
              <fieldset className="mb-1 border-b border-line pb-1">
                <legend className="px-2.5 py-1 text-xs text-muted">Salas</legend>
                {salas.map((s) => (
                  <label key={s.id} className={`${FILA} cursor-pointer`}>
                    <input
                      type="checkbox"
                      defaultChecked={libro.subject_ids.includes(s.id)}
                      onChange={({ target }) => {
                        const dentro = target.checked;
                        cambiarSala(libro.id, s.id, dentro).catch((e: Error) => {
                          target.checked = !dentro;
                          onError(e.message);
                        });
                      }}
                      className="accent-(--accent)"
                    />
                    <span className="min-w-0 truncate">{s.name}</span>
                  </label>
                ))}
              </fieldset>
            )}
            <Link href={`/app/l/${libro.id}`} className={FILA} onClick={cerrar}>
              Ver ficha
            </Link>
            <button type="button" className={FILA} onClick={() => (cerrar(), hacer(cambiarLibro(libro.id, { status: libro.status === "done" ? "reading" : "done" })))}>
              {libro.status === "done" ? "Marcar como leyendo" : "Marcar como terminado"}
            </button>
            <button
              type="button"
              className={FILA}
              onClick={() => (cerrar(), hacer(aLaPapelera(libro)))}
            >
              Mandar a la papelera
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** En papel, la página por la que va se escribe a mano. */
export function PaginaActual({ libro, onError }: { libro: Reading; onError: (m: string) => void }) {
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(new FormData(e.currentTarget).get("pagina"));
        cambiarLibro(libro.id, { pages_read: n, ...(libro.status === "to_read" && n > 0 && { status: "reading" as const }) }).catch((x: Error) => onError(x.message));
      }}
    >
      <label className="flex items-center gap-2">
        Página
        <input name="pagina" type="number" required min={0} max={libro.total_pages ?? undefined} defaultValue={libro.pages_read} className="cifra w-16 rounded-control border border-line bg-app px-1.5 py-0.5" />
      </label>
      {libro.total_pages && <span className="cifra text-ink-2">de {libro.total_pages}</span>}
      <button type="submit" className="ml-auto rounded-control border border-line px-2 py-0.5 hover:bg-soft">
        Guardar
      </button>
    </form>
  );
}
