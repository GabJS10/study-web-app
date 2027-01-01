"use client";

// Una Sala: su nombre y su color, que se cambian aquí, y sus libros con filtros.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, notifyLibraryChanged } from "@/lib/api-client";
import type { Id } from "@/lib/api-types";
import { colorDe, ColorMateria } from "../color-materia";
import { confirmar } from "../confirmar";
import { notifyPageOpen } from "../pomodoro";
import { cuantos, useBiblioteca } from "./datos";
import { Aviso, Estante, PAGINA } from "./estante";

const BOTON = "h-8 rounded-control px-3 text-ink-2 hover:bg-(--velo) hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";

export function Sala({ id }: { id: Id }) {
  const router = useRouter();
  const { datos, error, setError, cargar } = useBiblioteca();
  const [editando, setEditando] = useState(false);
  const sala = datos?.salas.find((s) => s.id === id);
  const existe = !!sala;
  // El asistente busca en esta Sala, y la sesión de lectura cuenta para ella.
  useEffect(() => {
    if (!existe) return;
    notifyPageOpen({ subject_id: id, page_id: null });
    return () => notifyPageOpen(null);
  }, [existe, id]);
  const libros = datos?.libros.filter((l) => l.subject_ids.includes(id)) ?? [];

  if (!sala)
    return (
      <section className={PAGINA}>
        <Aviso error={error} onReintentar={cargar} />
        {datos ? (
          <>
            <h1 className="font-display text-4xl font-medium">Esta Sala no existe</h1>
            <Link href="/app" className="text-accent-ink underline">
              Ir a Inicio
            </Link>
          </>
        ) : (
          !error && <p className="text-muted">Cargando…</p>
        )}
      </section>
    );

  return (
    <section aria-label={sala.name} className={PAGINA}>
      <header style={{ "--tinte": colorDe(id) } as React.CSSProperties} className="flex flex-col gap-3 rounded-sheet bg-tinte p-8 max-md:p-5">
        {editando ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              const name = String(new FormData(e.currentTarget).get("nombre")).trim();
              if (!name) return;
              try {
                if (name !== sala.name) await api.updateSubject(id, { name });
                setEditando(false);
                notifyLibraryChanged();
              } catch (x) {
                setError((x as Error).message); // el nombre escrito sigue ahí para reintentar
              }
            }}
          >
            <input name="nombre" aria-label="Nombre de la Sala" title="Escribe un nombre" required pattern=".*\S.*" autoFocus defaultValue={sala.name} maxLength={120} className="min-w-0 flex-1 basis-60 rounded-control border border-line bg-app px-3 font-display text-4xl font-semibold" />
            <button type="submit" className="h-8 rounded-control bg-accent px-3 font-medium text-on-accent">
              Guardar nombre
            </button>
            <button type="button" className={BOTON} onClick={() => setEditando(false)}>
              Cancelar
            </button>
          </form>
        ) : (
          <h1 className="font-display text-5xl leading-none font-semibold break-words max-md:text-4xl">{sala.name}</h1>
        )}
        <p className="text-ink-2">{cuantos(libros.length)}</p>
        <div className="mt-2 -ml-3 flex flex-wrap items-center gap-1">
          {!editando && (
            <button type="button" className={BOTON} onClick={() => setEditando(true)}>
              Cambiar nombre
            </button>
          )}
          <label className={`${BOTON} flex cursor-pointer items-center gap-2 has-focus-visible:outline-2 has-focus-visible:outline-accent`}>
            Color
            <ColorMateria
              label={`Color de ${sala.name}`}
              color={sala.color}
              onElegir={(color, deshacer) =>
                api.updateSubject(id, { color }).then(notifyLibraryChanged, (e: Error) => {
                  deshacer();
                  setError(e.message);
                })
              }
            />
          </label>
          <button
            type="button"
            className={BOTON}
            onClick={async () => {
              if (!(await confirmar(`¿Mandar «${sala.name}» a la papelera? Sus libros, cuadernos y tarjetas se conservan.`, "Mandar a la papelera"))) return;
              try {
                await api.deleteSubject(id);
                notifyLibraryChanged();
                router.push("/app");
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            Mandar a la papelera
          </button>
        </div>
      </header>
      <Aviso error={error} onReintentar={cargar} />
      {libros.length ? (
        <Estante libros={libros} onError={setError} />
      ) : (
        <p className="text-muted">
          Para traer libros, usa el menú de su portada o arrástralos hasta esta Sala en la barra lateral.{" "}
          <Link href="/app/libros" className="text-accent-ink underline">
            Ver todos los libros
          </Link>
        </p>
      )}
    </section>
  );
}
