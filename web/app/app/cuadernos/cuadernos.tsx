"use client";

// Cuadernos: el árbol de páginas de cada Sala, de cada libro y sueltas, con arrastre (antes, en la barra lateral).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { v7 } from "uuid";
import { allPages } from "@/lib/all-pages";
import { api, LIBRARY_CHANGED, notifyPagesChanged, PAGES_CHANGED } from "@/lib/api-client";
import type { Id, PageSummary } from "@/lib/api-types";
import { buildTree, dropTarget, isInside, positionAtEnd, type Drop, type TreeNode } from "@/lib/tree";
import { porPosicion } from "../biblioteca/datos";
import { Aviso, PAGINA, PRIMARIO } from "../biblioteca/estante";
import { CuadroMateria } from "../color-materia";
import { confirmar } from "../confirmar";

const DRAG_TYPE = "application/x-estudio-page";
/** De quién son las páginas de un grupo: de una Sala, de un libro o de nadie. */
type Lugar = { subject_id: Id | null; reading_id: Id | null };
type Grupo = Lugar & { clave: string; nombre: string };
const SUELTOS: Grupo = { clave: "sueltos", nombre: "Sueltos", subject_id: null, reading_id: null };
const claveDe = (p: PageSummary) => p.subject_id ?? p.reading_id ?? SUELTOS.clave;

export function Cuadernos() {
  const router = useRouter();
  const [datos, setDatos] = useState<{ grupos: Grupo[]; paginas: Record<string, PageSummary[]> } | null>(null);
  const [collapsed, setCollapsed] = useState<Record<Id, boolean>>({});
  const [error, setError] = useState("");

  const turno = useRef(0); // solo vale la recarga más nueva
  const load = useCallback(async () => {
    const n = ++turno.current;
    try {
      const [salas, todas] = await Promise.all([api.listSubjects(), api.listAllPages()]);
      const paginas = Object.groupBy(todas.items, claveDe) as Record<string, PageSummary[]>;
      // Los títulos de los libros solo hacen falta si alguno tiene cuadernos.
      const libros = todas.items.some((p) => p.reading_id) ? await allPages(api.listReadings) : [];
      if (n !== turno.current) return;
      setDatos({
        paginas,
        grupos: [
          SUELTOS,
          ...libros.filter((l) => paginas[l.id]).map((l) => ({ clave: l.id, nombre: l.title, subject_id: null, reading_id: l.id })),
          ...porPosicion(salas.items).map((s) => ({ clave: s.id, nombre: s.name, subject_id: s.id, reading_id: null })),
        ],
      });
      setError("");
    } catch (e) {
      if (n === turno.current) setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
    load();
    window.addEventListener(PAGES_CHANGED, load);
    window.addEventListener(LIBRARY_CHANGED, load);
    return () => (window.removeEventListener(PAGES_CHANGED, load), window.removeEventListener(LIBRARY_CHANGED, load));
  }, [load]);

  async function run(action: () => Promise<unknown>) {
    let fallo = "";
    try {
      await action();
    } catch (e) {
      fallo = (e as Error).message;
    }
    await load();
    if (fallo) setError(fallo); // después de recargar: load() limpia el aviso
  }

  const paginasDe = (g: Grupo) => datos?.paginas[g.clave] ?? [];
  const lugar = (g: Grupo): Lugar => ({ subject_id: g.subject_id, reading_id: g.reading_id });

  const createPage = (g: Grupo, parentId: Id | null) =>
    run(async () => {
      const page = await api.createPage({ id: v7(), ...lugar(g), parent_page_id: parentId, position: positionAtEnd(paginasDe(g).filter((p) => p.parent_page_id === parentId)) });
      router.push(`/app/p/${page.id}`);
    });

  const trashPage = async (p: PageSummary) => {
    if (await confirmar(`¿Mandar «${p.title || "Sin título"}» y las páginas que tiene dentro a la papelera?`, "Mandar a la papelera")) run(() => api.deletePage(p.id).then(notifyPagesChanged));
  };

  /** Mueve `draggedId` respecto de `target` (o al final del grupo si no hay target). */
  const move = (draggedId: Id, g: Grupo, target: Id | null, where: Drop) => {
    const all = paginasDe(g);
    if (target && isInside(Object.values(datos?.paginas ?? {}).flat(), draggedId, target)) {
      setError("No puedes mover una página dentro de sí misma.");
      return;
    }
    const to = target
      ? dropTarget(all, draggedId, target, where)
      : { parent_page_id: null, position: positionAtEnd(all.filter((p) => p.parent_page_id === null && p.id !== draggedId)) };
    run(() => api.movePage(draggedId, { ...lugar(g), ...to }).then(notifyPagesChanged));
  };

  return (
    <section aria-label="Cuadernos" className={PAGINA}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl font-medium">Cuadernos</h1>
        <button type="button" onClick={() => createPage(SUELTOS, null)} className={PRIMARIO}>
          Nuevo cuaderno
        </button>
      </header>
      <Aviso error={error} onReintentar={load} />
      {!datos && !error && <p className="text-muted">Cargando…</p>}
      <div className="flex max-w-3xl flex-col gap-5">
        {datos?.grupos.map((g) => (
          <section key={g.clave} aria-label={g.nombre}>
            <div
              className="group flex min-h-8 items-center gap-2 rounded-control px-2"
              onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData(DRAG_TYPE);
                if (id) move(id, g, null, "after");
              }}
            >
              {g.subject_id && <CuadroMateria id={g.subject_id} />}
              <h2 className="min-w-0 truncate font-display text-2xl leading-tight font-semibold">{g.nombre}</h2>
              <RowButton label={g === SUELTOS ? "Nuevo cuaderno suelto" : `Nuevo cuaderno en ${g.nombre}`} onClick={() => createPage(g, null)} icon="M12 5v14M5 12h14" />
            </div>
            <PageList
              nodes={buildTree(paginasDe(g))}
              depth={1}
              onCreate={(parent) => createPage(g, parent)}
              onTrash={trashPage}
              onMove={(dragged, target, where) => move(dragged, g, target, where)}
              collapsed={collapsed}
              onToggle={(id, open) => setCollapsed((c) => ({ ...c, [id]: open }))}
            />
          </section>
        ))}
      </div>
    </section>
  );
}

function PageList(props: {
  nodes: TreeNode[];
  depth: number;
  onCreate: (parent: Id) => void;
  onTrash: (p: PageSummary) => void;
  onMove: (dragged: Id, target: Id, where: Drop) => void;
  collapsed: Record<Id, boolean>;
  onToggle: (id: Id, open: boolean) => void;
}) {
  const [hover, setHover] = useState<{ id: Id; where: Drop } | null>(null);
  if (props.nodes.length === 0) return null;
  return (
    <ul className="flex flex-col gap-px">
      {props.nodes.map(({ page, children }, i) => {
        const mark = hover?.id === page.id ? hover.where : null;
        const name = page.title || "Sin título";
        const open = !props.collapsed[page.id];
        return (
          <li key={page.id}>
            <div
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_TYPE, page.id);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                e.stopPropagation();
                const r = e.currentTarget.getBoundingClientRect();
                const y = (e.clientY - r.top) / r.height;
                setHover({ id: page.id, where: y < 0.25 ? "before" : y > 0.75 ? "after" : "inside" });
              }}
              onDragLeave={() => setHover(null)}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setHover(null);
                const dragged = e.dataTransfer.getData(DRAG_TYPE);
                if (dragged && dragged !== page.id && mark) props.onMove(dragged, page.id, mark);
              }}
              style={{ paddingLeft: props.depth * 16 - 6 }}
              className={`group flex h-8 items-center gap-1.5 rounded-control pr-1.5 transition-colors duration-(--dur-1) text-ink-2 hover:bg-soft hover:text-ink ${mark === "before" ? "shadow-[inset_0_2px_0_var(--accent)]" : ""} ${mark === "after" ? "shadow-[inset_0_-2px_0_var(--accent)]" : ""} ${
                mark === "inside" ? "outline outline-2 outline-accent" : ""
              }`}
            >
              {children.length > 0 ? (
                <button
                  aria-label={open ? `Contraer ${name}` : `Expandir ${name}`}
                  aria-expanded={open}
                  onClick={() => props.onToggle(page.id, open)}
                  className="flex size-5 shrink-0 items-center justify-center text-muted"
                >
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                    <path d={open ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"} />
                  </svg>
                </button>
              ) : (
                <span className="size-5 shrink-0" />
              )}
              <Link
                href={`/app/p/${page.id}`}
                className="min-w-0 flex-1 truncate"
                title={`${name}\nAlt+↑ o Alt+↓ para reordenar`}
                onKeyDown={(e) => {
                  // Alternativa de teclado al arrastre: Alt+↑ / Alt+↓ cambia el orden entre hermanas.
                  if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                  e.preventDefault();
                  const sib = props.nodes[e.key === "ArrowUp" ? i - 1 : i + 1];
                  if (sib) props.onMove(page.id, sib.page.id, e.key === "ArrowUp" ? "before" : "after");
                }}
              >
                {page.icon ? `${page.icon} ` : ""}
                {page.title || <span className="text-muted">Sin título</span>}
              </Link>
              <RowButtons>
                <RowButton label={`Nueva página en ${page.title || "Sin título"}`} onClick={() => props.onCreate(page.id)} icon="M12 5v14M5 12h14" />
                <RowButton label={`Mandar ${page.title || "Sin título"} a la papelera`} onClick={() => props.onTrash(page)} icon="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
              </RowButtons>
            </div>
            {open && <PageList {...props} nodes={children} depth={props.depth + 1} />}
          </li>
        );
      })}
    </ul>
  );
}

/** Acciones de la fila: sin el ratón ni el foco no ocupan ancho, para no cortar el nombre. Siguen en el orden de Tab. */
function RowButtons({ children }: { children: React.ReactNode }) {
  return (
    <span className="flex w-0 shrink-0 overflow-hidden opacity-0 transition-opacity duration-(--dur-1) group-hover:w-auto group-hover:overflow-visible group-hover:opacity-100 focus-within:w-auto focus-within:overflow-visible focus-within:opacity-100">
      {children}
    </span>
  );
}

function RowButton({ label, onClick, icon }: { label: string; onClick: () => void; icon: string }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-6 shrink-0 items-center justify-center rounded-control text-muted hover:text-ink"
    >
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d={icon} />
      </svg>
    </button>
  );
}
