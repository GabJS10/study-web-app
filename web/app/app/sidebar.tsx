"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, FLASHCARDS_CHANGED, LIBRARY_CHANGED, notifyLibraryChanged } from "@/lib/api-client";
import type { Id, Subject } from "@/lib/api-types";
import { positionAtEnd } from "@/lib/tree";
import { Logo } from "../logo";
import { SignOutButton } from "../sign-out-button";
import { abrirAnadir } from "./biblioteca/abrir-anadir";
import { ARRASTRE_LIBRO, cambiarSala, porPosicion } from "./biblioteca/datos";
import { ESTRELLA } from "./biblioteca/portada";
import { abrirBuscar } from "./buscar/abrir";
import { CuadroMateria, publicarColores } from "./color-materia";

const PLEGADA_KEY = "estudio:barra:plegada";

/** Lo guardado; sin nada guardado, plegada en pantallas estrechas. */
function leerPlegada(): boolean {
  try {
    const v = JSON.parse(localStorage.getItem(PLEGADA_KEY) ?? "null");
    if (typeof v === "boolean") return v;
  } catch {
    // Sin almacenamiento o valor roto: se decide por el ancho.
  }
  return window.matchMedia?.("(max-width: 767px)").matches ?? false;
}

export function Sidebar() {
  const pathname = usePathname();
  const enLector = pathname.startsWith("/app/d/"); // ahí no se ve, pero sigue montada: suyo es Ctrl+K
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [encima, setEncima] = useState<Id | null>(null); // la Sala sobre la que se arrastra un libro
  const [error, setError] = useState("");
  // null hasta leer localStorage (en el servidor no existe): mientras tanto se ve desplegada.
  const [plegada, setPlegada] = useState<boolean | null>(null);
  const mostrar = useRef<HTMLButtonElement>(null);
  const ocultar = useRef<HTMLButtonElement>(null);
  const porUsuario = useRef(false); // el foco solo se mueve si el usuario plegó o desplegó, no al cargar
  const [anima, setAnima] = useState(false); // el ancho se anima solo desde que el usuario la pliega o despliega

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage solo existe en el cliente
    setPlegada(leerPlegada());
  }, []);
  useEffect(() => {
    if (plegada === null) return;
    try {
      localStorage.setItem(PLEGADA_KEY, JSON.stringify(plegada));
    } catch {
      // Sin almacenamiento: solo no se recuerda.
    }
    // El botón pulsado desaparece: el foco pasa al que lo reemplaza.
    if (porUsuario.current) (plegada ? mostrar : ocultar).current?.focus();
    porUsuario.current = false;
  }, [plegada]);
  // En pantallas estrechas la barra va encima del contenido: al navegar se pliega para dejar ver la página elegida.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reacciona a la navegación
    if (window.matchMedia?.("(max-width: 767px)").matches) setPlegada(true);
  }, [pathname]);
  const alternar = useCallback(() => {
    porUsuario.current = true;
    setAnima(true);
    setPlegada((p) => !p);
  }, []);

  const loadSeq = useRef(0); // solo vale la recarga más nueva: una vieja que termina tarde traería datos de antes
  const load = useCallback(async () => {
    const n = ++loadSeq.current;
    try {
      const { items } = await api.listSubjects();
      if (n !== loadSeq.current) return;
      publicarColores(items);
      setSubjects(porPosicion(items));
      setError("");
    } catch (e) {
      if (n === loadSeq.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    // Carga inicial y recarga cuando otra parte de la app avisa de un cambio en la biblioteca.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    window.addEventListener(LIBRARY_CHANGED, load);
    return () => window.removeEventListener(LIBRARY_CHANGED, load);
  }, [load]);

  // Tarjetas que vencen hoy; se vuelve a contar al cambiar de pantalla y al guardar o repasar tarjetas. Si falla, sin
  // número. Solo vale la respuesta más nueva.
  const [due, setDue] = useState(0);
  const dueSeq = useRef(0);
  useEffect(() => {
    const count = () => {
      const n = ++dueSeq.current;
      Promise.resolve()
        .then(() => api.dueCount(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"))
        .then(
          (r) => n === dueSeq.current && setDue(r.count),
          () => n === dueSeq.current && setDue(0),
        );
    };
    count();
    window.addEventListener(FLASHCARDS_CHANGED, count);
    return () => window.removeEventListener(FLASHCARDS_CHANGED, count);
  }, [pathname]);

  // Ctrl+K / ⌘K abre la búsqueda y Ctrl+\ / ⌘\ pliega la barra, desde cualquier pantalla, salvo escribiendo en un
  // campo o en el editor.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey) return;
      if ((e.target as Element | null)?.closest?.('input:not([type="color"]), textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      // `code`: en teclados donde «\» sale con AltGr, la tecla física sigue siendo Backslash.
      if (e.key === "\\" || e.code === "Backslash") {
        if (enLector) return; // no hay barra que plegar: se guardaría un cambio que no se ve
        e.preventDefault();
        alternar();
        return;
      }
      // `key` falta en el keydown del autocompletado de Chrome.
      if (e.key?.toLowerCase() !== "k" || e.altKey) return;
      e.preventDefault();
      abrirBuscar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [alternar, enLector]);

  const createSubject = (name: string) =>
    api.createSubject({ id: v7(), name, position: positionAtEnd(subjects) }).then(notifyLibraryChanged, (e: Error) => setError(e.message));

  const btnBarra = "flex size-7 shrink-0 items-center justify-center rounded-control text-muted transition-colors duration-(--dur-1) hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";
  const iconoBarra = (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </svg>
  );

  return (
    <>
      {/* Plegada: queda un riel con el botón para desplegarla. La barra se oculta, no se desmonta (conserva su estado). */}
      {plegada && !enLector && (
        <div className="flex shrink-0 flex-col items-center px-1.5 py-3.5">
          <button
            ref={mostrar}
            type="button"
            aria-label="Mostrar barra lateral"
            title="Mostrar barra lateral (Ctrl+\)"
            aria-expanded={false}
            aria-controls="barra-lateral"
            aria-keyshortcuts="Control+Backslash Meta+Backslash"
            onClick={alternar}
            className={btnBarra}
          >
            {iconoBarra}
          </button>
        </div>
      )}
    <nav id="barra-lateral" hidden={!!plegada || enLector} data-anima={(anima && !enLector) || undefined} aria-label="Biblioteca" className="relative box-border flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line bg-sheet px-2.5 py-3.5 max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:border-r max-md:border-line max-md:shadow-lg">
      <div className="flex items-center gap-2.5 px-1.5">
        <Link href="/app">
          <Logo className="h-6" />
        </Link>
        <button
          ref={ocultar}
          type="button"
          aria-label="Ocultar barra lateral"
          title="Ocultar barra lateral (Ctrl+\)"
          aria-expanded={!plegada}
          aria-controls="barra-lateral"
          aria-keyshortcuts="Control+Backslash Meta+Backslash"
          onClick={alternar}
          className={`ml-auto ${btnBarra}`}
        >
          {iconoBarra}
        </button>
      </div>

      <div className="flex flex-col gap-0.5">
        <Enlace href="/app" activo={pathname === "/app"} icono={<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />}>
          Inicio
        </Enlace>
        <button
          type="button"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+K Meta+K"
          onClick={abrirBuscar}
          className="flex h-8 shrink-0 items-center gap-2.5 rounded-control px-2.5 text-ink-2 hover:bg-soft hover:text-ink"
        >
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          Buscar
          <kbd aria-hidden="true" className="cifra ml-auto rounded-[4px] border border-line px-1 text-[11px] text-muted">
            Ctrl K
          </kbd>
        </button>
        <Enlace href="/app/libros" activo={pathname === "/app/libros"} icono={<path d="M5 4h4v16H5zM9 4h4v16H9zM14 5l4-1 3 15-4 1z" />}>
          Todos los libros
        </Enlace>
        <Enlace href="/app/favoritos" activo={pathname === "/app/favoritos"} icono={<path d={ESTRELLA} />}>
          Favoritos
        </Enlace>
        <Enlace href="/app/cuadernos" activo={pathname === "/app/cuadernos" || pathname.startsWith("/app/p/")} icono={<path d="M6 3h13v18H6zM3 7h5M3 12h5M3 17h5M11 8h5" />}>
          Cuadernos
        </Enlace>
        <Enlace
          href="/app/recordar"
          activo={pathname === "/app/recordar"}
          icono={
            <>
              <rect x="3" y="6" width="14" height="14" rx="2" />
              <path d="M7 2h12a2 2 0 0 1 2 2v12" />
            </>
          }
        >
          Recordar
          {due > 0 && (
            <span className="cifra ml-auto rounded-[4px] bg-accent-soft px-1.5 text-[11px] text-accent-ink">
              {due}
              <span className="sr-only"> por repasar hoy</span>
            </span>
          )}
        </Enlace>
      </div>

      <section aria-labelledby="barra-salas" className="flex flex-col gap-0.5">
        <h2 id="barra-salas" className="px-2.5 py-1 text-xs text-muted">
          Salas
        </h2>
        {error && (
          <p role="alert" className="rounded-control bg-err-soft px-2.5 py-2 text-[13px] text-err">
            {error}
          </p>
        )}
        <ul className="flex flex-col gap-0.5">
          {subjects.map((s) => (
            <li
              key={s.id}
              onDragOver={(e) => e.dataTransfer.types.includes(ARRASTRE_LIBRO) && (e.preventDefault(), setEncima(s.id))}
              onDragLeave={() => setEncima(null)}
              onDrop={(e) => {
                const libro = e.dataTransfer.getData(ARRASTRE_LIBRO);
                setEncima(null);
                if (!libro) return;
                e.preventDefault();
                cambiarSala(libro, s.id, true).catch((x: Error) => setError(x.message));
              }}
              className={`rounded-control ${encima === s.id ? "outline-2 outline-accent" : ""}`}
            >
              <Enlace href={`/app/s/${s.id}`} activo={pathname === `/app/s/${s.id}`} cuadro={<CuadroMateria id={s.id} />}>
                <span className="truncate" title={s.name}>
                  {s.name}
                </span>
              </Enlace>
            </li>
          ))}
        </ul>
        <NewSubject onCreate={createSubject} />
      </section>

      <div className="mt-auto flex flex-col gap-2 border-t border-line pt-2.5">
        <button type="button" aria-haspopup="dialog" onClick={abrirAnadir} className="flex h-8 shrink-0 items-center gap-2.5 rounded-control px-2.5 text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-accent">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M12 5v14M5 12h14" />
          </svg>
          Añadir un libro
        </button>
        <Enlace
          href="/app/perfil"
          activo={pathname === "/app/perfil"}
          icono={
            <>
              <path d="M4 7h9M19 7h1M4 17h1M11 17h9" />
              <circle cx="16" cy="7" r="2.5" />
              <circle cx="8" cy="17" r="2.5" />
            </>
          }
        >
          Ajustes
        </Enlace>
        <div className="px-2.5">
          <SignOutButton />
        </div>
      </div>
    </nav>
    </>
  );
}

function Enlace({ href, activo, icono, cuadro, children }: { href: string; activo: boolean; icono?: React.ReactNode; cuadro?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={activo ? "page" : undefined}
      className={`flex h-8 items-center gap-2.5 rounded-control px-2.5 transition-colors duration-(--dur-1) focus-visible:outline-2 focus-visible:outline-accent ${activo ? "bg-accent-soft text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
    >
      {icono && (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
          {icono}
        </svg>
      )}
      {cuadro && <span className="flex w-[15px] shrink-0 justify-center">{cuadro}</span>}
      {children}
    </Link>
  );
}

function NewSubject({ onCreate }: { onCreate: (name: string) => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const input = e.currentTarget.elements.namedItem("sala") as HTMLInputElement;
        const name = input.value.trim();
        if (name) onCreate(name);
        input.value = "";
      }}
      className="flex items-center gap-1.5 px-1.5"
    >
      <label htmlFor="nueva-sala" className="sr-only">
        Nueva Sala
      </label>
      <input
        id="nueva-sala"
        name="sala"
        maxLength={120}
        placeholder="+ Nueva Sala"
        className="h-8 min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2 placeholder:text-muted focus:border-line focus:bg-app"
      />
    </form>
  );
}
