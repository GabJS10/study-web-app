"use client";

// Una lista de libros con sus filtros, que van en la URL: «Todos los libros», «Favoritos» y cada Sala.
import { useSearchParams } from "next/navigation";
import type { Reading, ReadingStatus } from "@/lib/api-types";
import { abrirAnadir } from "./abrir-anadir";
import { ORDENES, type Orden, useBiblioteca } from "./datos";
import { Libros } from "./portada";

const ESTADOS: [ReadingStatus | "", string][] = [
  ["", "Todos"],
  ["to_read", "Sin empezar"],
  ["reading", "Leyendo"],
  ["done", "Terminados"],
];
export const PAGINA = "mx-auto flex w-full max-w-6xl flex-col gap-6 px-8 py-6 max-md:px-4";
export const PRIMARIO = "flex h-8 w-fit items-center rounded-control bg-accent px-3 text-sm font-medium text-on-accent hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const poner = (clave: string, valor: string) => {
  const q = new URLSearchParams(location.search);
  if (valor) q.set(clave, valor);
  else q.delete(clave);
  window.history.replaceState(null, "", `${location.pathname}${q.size ? `?${q}` : ""}`);
};

export function Aviso({ error, onReintentar }: { error: string; onReintentar: () => void }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
      {error}{" "}
      <button type="button" onClick={onReintentar} className="underline">
        Reintentar
      </button>
    </p>
  );
}

export function Estante({ libros, onError }: { libros: Reading[]; onError: (m: string) => void }) {
  const q = useSearchParams();
  const estado = ESTADOS.find(([k]) => k === q.get("estado"))?.[0] ?? "";
  const orden: Orden = Object.hasOwn(ORDENES, q.get("orden") ?? "") ? (q.get("orden") as Orden) : "reciente";
  const vistos = libros.filter((l) => !estado || l.status === estado).sort(ORDENES[orden][1]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Estado" className="flex flex-wrap gap-1.5">
          {ESTADOS.map(([k, texto]) => (
            <button
              key={k}
              type="button"
              aria-pressed={estado === k}
              onClick={() => poner("estado", k)}
              className={`h-8 rounded-full px-3 focus-visible:outline-2 focus-visible:outline-accent ${estado === k ? "bg-accent-soft text-accent-ink" : "bg-sheet text-ink-2 hover:bg-soft hover:text-ink"}`}
            >
              {texto}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-ink-2">
          Orden
          <select value={orden} onChange={(e) => poner("orden", e.target.value)} className="h-8 rounded-control border border-line bg-sheet px-2 text-ink">
            {Object.entries(ORDENES).map(([k, [texto]]) => (
              <option key={k} value={k}>
                {texto}
              </option>
            ))}
          </select>
        </label>
      </div>
      {vistos.length ? <Libros libros={vistos} onError={onError} /> : <p className="text-muted">Ningún libro con ese estado.</p>}
    </>
  );
}

export function TodosLosLibros({ favoritos = false }: { favoritos?: boolean }) {
  const { datos, error, setError, cargar } = useBiblioteca();
  const titulo = favoritos ? "Favoritos" : "Todos los libros";
  const libros = datos?.libros.filter((l) => !favoritos || l.favorite);
  return (
    <section aria-label={titulo} className={PAGINA}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl font-medium">{titulo}</h1>
        {!favoritos && (
          <button type="button" aria-haspopup="dialog" onClick={abrirAnadir} className={PRIMARIO}>
            Añadir un libro
          </button>
        )}
      </header>
      <Aviso error={error} onReintentar={cargar} />
      {!libros && !error && <p className="text-muted">Cargando…</p>}
      {libros?.length === 0 && <p className="text-muted">{favoritos ? "Marca un libro con la estrella de su portada y lo tendrás aquí." : "Añade un PDF para leerlo, subrayarlo y preguntar sobre él, o un libro en papel para seguir su avance."}</p>}
      {!!libros?.length && <Estante libros={libros} onError={setError} />}
    </section>
  );
}
