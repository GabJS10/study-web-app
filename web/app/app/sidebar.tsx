"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { v7 } from "uuid";
import { api, ApiRequestError, FLASHCARDS_CHANGED, notifyPagesChanged, PAGES_CHANGED } from "@/lib/api-client";
import type { Id, PageSummary, Subject } from "@/lib/api-types";
import { buildTree, dropTarget, isInside, positionAtEnd, type Drop, type TreeNode } from "@/lib/tree";
import { Logo } from "../logo";
import { SignOutButton } from "../sign-out-button";
import { abrirBuscar } from "./buscar/abrir";
import { publicarColores, SIN_COLOR } from "./color-materia";
import { confirmar } from "./confirmar";

const DRAG_TYPE = "application/x-estudio-page";
/** Clave de las páginas que no están en ninguna materia (se quedan sueltas al borrar la suya). */
const SUELTAS = "sueltas";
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
  const router = useRouter();
  const pathname = usePathname();
  const currentId = pathname.startsWith("/app/p/") ? pathname.slice("/app/p/".length) : null;
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [pages, setPages] = useState<Record<Id, PageSummary[]>>({});
  const [collapsed, setCollapsed] = useState<Record<Id, boolean>>({});
  const [editingSubject, setEditingSubject] = useState<Id | null>(null);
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
      // Si las páginas fallan, las materias que ya se ven quedan al día. Las nuevas esperan a sus páginas: crear una
      // página o mandar la materia a la papelera las necesita.
      setSubjects((antes) => antes.map((s) => items.find((x) => x.id === s.id) ?? s));
      const todas = (await api.listAllPages()).items;
      if (n !== loadSeq.current) return;
      setSubjects(items);
      setPages(Object.groupBy(todas, (p) => p.subject_id ?? p.reading_id ?? SUELTAS) as Record<Id, PageSummary[]>);
      setError("");
    } catch (e) {
      if (n === loadSeq.current) setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    // Carga inicial y recarga cuando otra parte de la app avisa de un cambio en las páginas.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    window.addEventListener(PAGES_CHANGED, load);
    return () => window.removeEventListener(PAGES_CHANGED, load);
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
  }, [alternar]);

  async function run(action: () => Promise<unknown>) {
    let fallo = "";
    try {
      await action();
    } catch (e) {
      fallo = e instanceof ApiRequestError || e instanceof Error ? e.message : "Algo falló.";
    }
    await load();
    if (fallo) setError(fallo); // después de recargar: load() limpia el aviso
  }

  const createSubject = (name: string) =>
    run(() => api.createSubject({ id: v7(), name, position: positionAtEnd(subjects) }));

  const createPage = (subjectId: Id | typeof SUELTAS, parentId: Id | null) =>
    run(async () => {
      const siblings = (pages[subjectId] ?? []).filter((p) => p.parent_page_id === parentId);
      const page = await api.createPage({ id: v7(), subject_id: subjectId === SUELTAS ? null : subjectId, parent_page_id: parentId, position: positionAtEnd(siblings) });
      router.push(`/app/p/${page.id}`);
    });

  const trashSubject = async (s: Subject) => {
    if (!(await confirmar(`¿Mandar «${s.name}» a la papelera? Sus PDF, páginas y tarjetas se conservan, sin materia.`, "Mandar a la papelera"))) return;
    run(() => api.deleteSubject(s.id));
  };

  const trashPage = async (p: PageSummary) => {
    if (!(await confirmar(`¿Mandar «${p.title || "Sin título"}» y sus subpáginas a la papelera?`, "Mandar a la papelera"))) return;
    const all = pages[p.subject_id ?? p.reading_id ?? SUELTAS] ?? [];
    run(() => api.deletePage(p.id));
    if (currentId && isInside(all, p.id, currentId)) router.push("/app");
  };

  /** Mueve `draggedId` respecto de `target` (o al final de la materia si no hay target). */
  const move = (draggedId: Id, subjectId: Id | typeof SUELTAS, target: Id | null, where: Drop) => {
    const all = pages[subjectId] ?? [];
    if (target && isInside(Object.values(pages).flat(), draggedId, target)) {
      setError("No puedes mover una página dentro de sí misma.");
      return;
    }
    const to = target
      ? dropTarget(all, draggedId, target, where)
      : { parent_page_id: null, position: positionAtEnd(all.filter((p) => p.parent_page_id === null && p.id !== draggedId)) };
    run(() => api.movePage(draggedId, { subject_id: subjectId === SUELTAS ? null : subjectId, ...to }).then(notifyPagesChanged));
  };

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
      {plegada && (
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
    <nav id="barra-lateral" hidden={!!plegada} data-anima={anima || undefined} aria-label="Materias y páginas" className="relative box-border flex w-64 shrink-0 flex-col gap-3 overflow-y-auto border-r border-line bg-sheet px-2.5 py-3.5 max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:border-r max-md:border-line max-md:shadow-lg">
      <div className="flex items-center gap-2.5 px-1.5">
        <Link href="/app">
          <Logo className="h-5 text-accent" />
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

      <Link
        href="/app"
        aria-current={pathname === "/app" ? "page" : undefined}
        className={`flex h-[30px] items-center gap-2.5 rounded-control px-2.5 transition-colors duration-(--dur-1) ${pathname === "/app" ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
        Hoy
      </Link>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={abrirBuscar}
        className="flex h-[30px] shrink-0 items-center gap-2.5 rounded-control px-2.5 text-ink-2 hover:bg-soft hover:text-ink"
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
      <Link
        href="/app/repaso"
        aria-current={pathname === "/app/repaso" ? "page" : undefined}
        className={`flex h-[30px] items-center gap-2.5 rounded-control px-2.5 transition-colors duration-(--dur-1) ${pathname === "/app/repaso" ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="6" width="14" height="14" rx="2" />
          <path d="M7 2h12a2 2 0 0 1 2 2v12" />
        </svg>
        Repaso
        {due > 0 && (
          <span className="cifra ml-auto rounded-[4px] bg-accent-soft px-1.5 text-[11px] text-accent-ink">
            {due}
            <span className="sr-only"> por repasar hoy</span>
          </span>
        )}
      </Link>
      <Link
        href="/app/agenda"
        aria-current={pathname === "/app/agenda" ? "page" : undefined}
        className={`flex h-[30px] items-center gap-2.5 rounded-control px-2.5 transition-colors duration-(--dur-1) ${pathname === "/app/agenda" ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="3" y="4" width="18" height="17" rx="2" />
          <path d="M3 9h18M8 2v4M16 2v4" />
        </svg>
        Agenda
      </Link>
      <Link
        href="/app/documentos"
        aria-current={pathname === "/app/documentos" ? "page" : undefined}
        className={`flex h-[30px] items-center gap-2.5 rounded-control px-2.5 transition-colors duration-(--dur-1) ${pathname === "/app/documentos" ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 19V5a2 2 0 0 1 2-2h12v18H6a2 2 0 0 1-2-2Z" />
          <path d="M8 7h6" />
        </svg>
        Documentos
      </Link>
      <Link
        href="/app/perfil"
        aria-current={pathname === "/app/perfil" ? "page" : undefined}
        className={`flex h-[30px] items-center gap-2.5 rounded-control px-2.5 transition-colors duration-(--dur-1) ${pathname === "/app/perfil" ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"}`}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
        Perfil de estudio
      </Link>

      <div className="flex items-center justify-between px-2.5 pt-1">
        <h2 className="etiqueta">Materias</h2>
      </div>

      {error && (
        <p role="alert" className="rounded-control bg-err-soft px-2.5 py-2 text-[13px] text-err">
          {error}
        </p>
      )}

      <ul className="flex flex-col gap-px">
        {[...subjects]
          .sort((a, b) => (a.position < b.position ? -1 : 1))
          .map((s) => {
            const open = !collapsed[s.id];
            return (
              <li key={s.id}>
                <div
                  className="group flex h-7 items-center gap-1.5 rounded-control px-1.5 transition-colors duration-(--dur-1) hover:bg-soft"
                  onDragOver={(e) => e.dataTransfer.types.includes(DRAG_TYPE) && e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    move(e.dataTransfer.getData(DRAG_TYPE), s.id, null, "after");
                  }}
                >
                  <button
                    aria-label={open ? `Contraer ${s.name}` : `Expandir ${s.name}`}
                    aria-expanded={open}
                    onClick={() => setCollapsed((c) => ({ ...c, [s.id]: open }))}
                    className="flex size-5 items-center justify-center text-muted"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
                      <path d={open ? "m6 9 6 6 6-6" : "m9 6 6 6-6 6"} />
                    </svg>
                  </button>
                  <ColorMateria
                    label={`Color de ${s.name}`}
                    color={s.color}
                    onElegir={(color, deshacer) =>
                      run(() =>
                        api.updateSubject(s.id, { color }).catch((e) => {
                          deshacer();
                          throw e;
                        }),
                      )
                    }
                  />
                  {editingSubject === s.id ? (
                    <InlineName
                      label="Nombre de la materia"
                      initial={s.name}
                      onDone={(name) => {
                        setEditingSubject(null);
                        if (name && name !== s.name) run(() => api.updateSubject(s.id, { name }));
                      }}
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate font-medium" title={s.name} onDoubleClick={() => setEditingSubject(s.id)}>
                      {s.name}
                    </span>
                  )}
                  <RowButtons>
                    <RowButton label={`Renombrar ${s.name}`} onClick={() => setEditingSubject(s.id)} icon="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />
                    <RowButton label={`Nueva página en ${s.name}`} onClick={() => createPage(s.id, null)} icon="M12 5v14M5 12h14" />
                    <RowButton label={`Mandar ${s.name} a la papelera`} onClick={() => trashSubject(s)} icon="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
                  </RowButtons>
                </div>
                {open && (
                  <PageList
                    nodes={buildTree(pages[s.id] ?? [])}
                    depth={1}
                    currentId={currentId}
                    onCreate={(parent) => createPage(s.id, parent)}
                    onTrash={trashPage}
                    onMove={(dragged, target, where) => move(dragged, s.id, target, where)}
                    collapsed={collapsed}
                    onToggle={(id, open) => setCollapsed((c) => ({ ...c, [id]: open }))}
                  />
                )}
              </li>
            );
          })}
      </ul>

      {!!pages[SUELTAS]?.length && (
        <section aria-label="Páginas sin materia" className="flex flex-col gap-px">
          <h2 className="etiqueta px-2.5 pt-1">Sin materia</h2>
          <PageList
            nodes={buildTree(pages[SUELTAS])}
            depth={1}
            currentId={currentId}
            onCreate={(parent) => createPage(SUELTAS, parent)}
            onTrash={trashPage}
            onMove={(dragged, target, where) => move(dragged, SUELTAS, target, where)}
            collapsed={collapsed}
            onToggle={(id, open) => setCollapsed((c) => ({ ...c, [id]: open }))}
          />
        </section>
      )}

      <NewSubject onCreate={createSubject} />

      <div className="mt-auto border-t border-line px-2.5 pt-2.5">
        <SignOutButton />
      </div>
    </nav>
    </>
  );
}

function PageList(props: {
  nodes: TreeNode[];
  depth: number;
  currentId: Id | null;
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
        const active = page.id === props.currentId;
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
              className={`group flex h-7 items-center gap-1.5 rounded-control pr-1.5 transition-colors duration-(--dur-1) ${
                active ? "bg-accent-soft font-medium text-accent-ink" : "text-ink-2 hover:bg-soft hover:text-ink"
              } ${mark === "before" ? "shadow-[inset_0_2px_0_var(--accent)]" : ""} ${mark === "after" ? "shadow-[inset_0_-2px_0_var(--accent)]" : ""} ${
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
                aria-current={active ? "page" : undefined}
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
                <RowButton label={`Nueva subpágina en ${page.title || "Sin título"}`} onClick={() => props.onCreate(page.id)} icon="M12 5v14M5 12h14" />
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

function InlineName({ label, initial, onDone }: { label: string; initial: string; onDone: (name: string) => void }) {
  return (
    <input
      aria-label={label}
      autoFocus
      defaultValue={initial}
      maxLength={120}
      onBlur={(e) => onDone(e.currentTarget.value.trim())}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") onDone(initial);
      }}
      className="min-w-0 flex-1 rounded-control border border-line bg-sheet px-1.5"
    />
  );
}

/** El cuadrito de la materia es el selector de color del navegador: él muestra el color mientras se elige. */
function ColorMateria({ label, color, onElegir }: { label: string; color: string | null; onElegir: (color: string, deshacer: () => void) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const valor = color ?? SIN_COLOR;
  const elegir = useEffectEvent((el: HTMLInputElement) => {
    const elegido = el.value;
    // defaultValue es el último color guardado. Si ya se eligió otro, ese se queda.
    onElegir(elegido, () => {
      if (el.value === elegido) el.value = el.defaultValue;
    });
  });
  useEffect(() => {
    ref.current!.defaultValue = ref.current!.value = valor;
  }, [valor]);
  useEffect(() => {
    // El `change` del navegador llega una vez, al terminar; el onChange de React, con cada movimiento dentro del selector.
    const el = ref.current!;
    const listener = () => elegir(el);
    el.addEventListener("change", listener);
    return () => el.removeEventListener("change", listener);
  }, []);
  return (
    <input
      ref={ref}
      type="color"
      defaultValue={valor}
      aria-label={label}
      title={label}
      className="-mx-1 size-5 shrink-0 cursor-pointer appearance-none rounded-[4px] border-0 bg-transparent p-[5px] [&::-moz-color-swatch]:rounded-[2px] [&::-moz-color-swatch]:border [&::-moz-color-swatch]:border-ink/25 [&::-webkit-color-swatch]:rounded-[2px] [&::-webkit-color-swatch]:border [&::-webkit-color-swatch]:border-ink/25 [&::-webkit-color-swatch-wrapper]:p-0"
    />
  );
}

function NewSubject({ onCreate }: { onCreate: (name: string) => void }) {
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const input = e.currentTarget.elements.namedItem("materia") as HTMLInputElement;
        const name = input.value.trim();
        if (name) onCreate(name);
        input.value = "";
      }}
      className="flex items-center gap-1.5 px-1.5"
    >
      <label htmlFor="nueva-materia" className="sr-only">
        Nueva materia
      </label>
      <input
        id="nueva-materia"
        name="materia"
        maxLength={120}
        placeholder="+ Nueva materia"
        className="h-[30px] min-w-0 flex-1 rounded-control border border-transparent bg-transparent px-2 placeholder:text-muted focus:border-line focus:bg-app"
      />
    </form>
  );
}
