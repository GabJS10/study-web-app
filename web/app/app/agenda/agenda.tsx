"use client";

// Agenda (fase 2): tareas, exámenes y lecturas en tabla, calendario mensual y tablero, con un panel de edición.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { v7 } from "uuid";
import { api } from "@/lib/api-client";
import type { Id, LocalDate, Reading, ReadingStatus, Subject, Task, TaskStatus, UpdateReading, UpdateTask } from "@/lib/api-types";
import { addMonths, byPosition, dropInColumn, fechaCorta, groupByDay, localDay, monthGrid, moveInColumn } from "@/lib/agenda";
import { positionAtEnd } from "@/lib/tree";
import { CuadroMateria } from "../color-materia";
import { confirmar } from "../confirmar";
import { PRIMARY } from "../repaso/repaso";

type View = "table" | "calendar" | "board";
type Kind = "task" | "exam" | "reading";
type Ref = { kind: "task" | "reading"; id: Id };

const VIEW_KEY = "estudio:agenda:vista";

/** Todas las páginas de un listado (la API devuelve de 50 en 50 con next_cursor). */
async function allPages<T>(list: (cursor?: string) => Promise<{ items: T[]; next_cursor?: string | null }>) {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const r = await list(cursor);
    out.push(...r.items);
    cursor = r.next_cursor ?? undefined;
  } while (cursor);
  return out;
}
const DRAG = "application/x-estudio-agenda";
const VIEWS: [View, string][] = [
  ["table", "Tabla"],
  ["calendar", "Calendario"],
  ["board", "Tablero"],
];
const TASK_COLS: [TaskStatus, string][] = [
  ["todo", "Por hacer"],
  ["doing", "En curso"],
  ["done", "Hecha"],
];
const READING_COLS: [ReadingStatus, string][] = [
  ["to_read", "Por leer"],
  ["reading", "Leyendo"],
  ["done", "Leída"],
];
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const WEEKDAYS = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const KIND_LABEL: Record<Kind, string> = { task: "Tarea", exam: "Examen", reading: "Lectura" };
// Estado común para filtrar y ordenar tareas y lecturas juntas.
const STAGE: Record<TaskStatus | ReadingStatus, [number, string]> = {
  todo: [0, "Pendiente"],
  to_read: [0, "Pendiente"],
  doing: [1, "En curso"],
  reading: [1, "En curso"],
  done: [2, "Hecha"],
};

const dayLabel = (d: LocalDate) => `${Number(d.slice(8))} de ${MONTHS[Number(d.slice(5, 7)) - 1]} de ${d.slice(0, 4)}`;
/** La materia que se muestra: de un libro, la primera de sus Salas. */
const materiaDe = (x: Task | Reading) => ("kind" in x ? x.subject_id : (x.subject_ids[0] ?? null));
const kindOf = (x: Task | Reading): Kind => ("kind" in x ? x.kind : "reading");
const dayOf = (x: Task | Reading) => ("kind" in x ? x.due_date : x.target_date);
const ref = (x: Task | Reading): Ref => ({ kind: "kind" in x ? "task" : "reading", id: x.id });

function readView(): View {
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null");
    return VIEWS.some(([k]) => k === v) ? v : "calendar";
  } catch {
    return "calendar";
  }
}

export function Agenda() {
  const [view, setView] = useState<View>("calendar");
  const [tasks, setTasks] = useState<Task[]>([]);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectFilter, setSubjectFilter] = useState<Id | "">("");
  const [today] = useState(() => localDay(new Date()));
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [editing, setEditing] = useState<Ref | null>(null);
  const [error, setError] = useState("");
  const [cargada, setCargada] = useState(false);

  // Recarga desde el servidor. No borra el aviso de error: si se recarga tras un fallo, el aviso tiene que seguir visible.
  const load = useCallback(async () => {
    try {
      const [t, r, s] = await Promise.all([allPages(api.listTasks), allPages(api.listReadings), api.listSubjects()]);
      setTasks(t);
      setReadings(r);
      setSubjects(s.items);
      setCargada(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setView(readView());
    load();
  }, [load]);

  const chooseView = (v: View) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify(v));
    } catch {
      // Sin almacenamiento: solo no se recuerda la vista.
    }
  };

  // Cambio optimista: se ve al instante; al responder, manda lo que guardó el servidor (que puede completar campos).
  // Si la API falla, se muestra el error y se recarga lo que hay en el servidor.
  const patchTask = useCallback(
    (id: Id, b: UpdateTask) => {
      setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, ...b } as Task : t)));
      api.updateTask(id, b).then(
        (saved) => {
          setTasks((ts) => ts.map((t) => (t.id === id ? saved : t)));
          setError("");
        },
        (e: Error) => {
          setError(e.message);
          load();
        },
      );
    },
    [load],
  );
  const patchReading = useCallback(
    (id: Id, b: UpdateReading) => {
      setReadings((rs) => rs.map((r) => (r.id === id ? { ...r, ...b } as Reading : r)));
      api.updateReading(id, b).then(
        (saved) => {
          setReadings((rs) => rs.map((r) => (r.id === id ? saved : r)));
          setError("");
        },
        (e: Error) => {
          setError(e.message);
          load();
        },
      );
    },
    [load],
  );

  async function create(kind: Kind) {
    try {
      const subject_id = subjectFilter || null;
      if (kind === "reading") {
        const r = await api.createReading({
          id: v7(),
          title: "Nueva lectura",
          subject_ids: subject_id ? [subject_id] : [],
          position: positionAtEnd(readings.filter((x) => x.status === "to_read")),
        });
        setReadings((rs) => [...rs, r]);
        setEditing({ kind: "reading", id: r.id });
      } else {
        const t = await api.createTask({
          id: v7(),
          kind,
          title: kind === "exam" ? "Nuevo examen" : "Nueva tarea",
          subject_id,
          position: positionAtEnd(tasks.filter((x) => x.status === "todo")),
        });
        setTasks((ts) => [...ts, t]);
        setEditing({ kind: "task", id: t.id });
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(r: Ref) {
    try {
      if (r.kind === "task") {
        await api.deleteTask(r.id);
        setTasks((ts) => ts.filter((t) => t.id !== r.id));
      } else {
        await api.deleteReading(r.id);
        setReadings((rs) => rs.filter((x) => x.id !== r.id));
      }
      setEditing(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const visible = <T extends Task | Reading>(xs: T[]) => (subjectFilter ? xs.filter((x) => ("kind" in x ? x.subject_id === subjectFilter : x.subject_ids.includes(subjectFilter))) : xs);
  const shownTasks = visible(tasks);
  const shownReadings = visible(readings);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  /** Mover a otro día desde el calendario. */
  const moveToDay = (r: Ref, day: LocalDate) =>
    r.kind === "task" ? patchTask(r.id, { due_date: day }) : patchReading(r.id, { target_date: day });

  const vacio = (texto: string) => (cargada ? texto : error ? "No se pudo cargar." : ""); // mientras carga lo dice el encabezado, en las tres vistas
  const editingItem = editing && (editing.kind === "task" ? tasks.find((t) => t.id === editing.id) : readings.find((x) => x.id === editing.id));

  return (
    <div className="flex min-w-0 flex-1 flex-wrap gap-3 px-3 pb-3">
      <section aria-label="Agenda" className="min-w-0 flex-[999_1_560px] rounded-sheet border border-line bg-sheet p-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="font-display text-3xl font-medium">Agenda</h1>
            {!cargada && !error && <span role="status" className="text-sm text-muted">Cargando…</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-ink-2">
              Materia
              {subjectFilter && <CuadroMateria id={subjectFilter} />}
              <select
                value={subjectFilter}
                onChange={(e) => setSubjectFilter(e.target.value)}
                className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink"
              >
                <option value="">Todas</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" popoverTarget="agenda-nuevo" className={PRIMARY}>
              Nuevo
            </button>
            <div id="agenda-nuevo" popover="auto" className="aparece menu-boton rounded-block border border-line bg-sheet p-1 text-sm text-ink shadow-sheet">
              {(["task", "exam", "reading"] as Kind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  popoverTarget="agenda-nuevo"
                  popoverTargetAction="hide"
                  onClick={() => create(k)}
                  className="flex h-[30px] w-full items-center rounded-control px-2.5 hover:bg-soft focus-visible:outline-2 focus-visible:outline-accent"
                >
                  {KIND_LABEL[k]}
                </button>
              ))}
            </div>
          </div>
        </header>

        <div role="tablist" aria-label="Vista" className="mt-4 flex gap-1 border-b border-line">
          {VIEWS.map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={view === k}
              onClick={() => chooseView(k)}
              className={`-mb-px border-b-2 px-3 py-2 text-sm ${view === k ? "border-accent font-medium text-ink" : "border-transparent text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>

        {error && (
          <p role="alert" className="mt-3 rounded-control bg-err-soft px-3 py-2 text-sm text-err">
            {error}
          </p>
        )}

        <div className="mt-4">
          {view === "calendar" && (
            <Calendar
              month={month}
              today={today}
              items={[...shownTasks, ...shownReadings]}
              subjectById={subjectById}
              onMonth={(n) => setMonth((m) => addMonths(m, n))}
              onToday={() => setMonth(today.slice(0, 7))}
              onOpen={(x) => setEditing(ref(x))}
              onMoveToDay={moveToDay}
              vacio={vacio("Nada con fecha este mes.")}
            />
          )}
          {view === "board" && (
            <div className="flex flex-col gap-6">
              <Board
                title="Tareas y exámenes"
                cols={TASK_COLS}
                items={shownTasks}
                subjectById={subjectById}
                onOpen={(x) => setEditing(ref(x))}
                onMove={(id, b) => patchTask(id, b as UpdateTask)}
              />
              <Board
                title="Lecturas"
                cols={READING_COLS}
                items={shownReadings}
                subjectById={subjectById}
                onOpen={(x) => setEditing(ref(x))}
                onMove={(id, b) => patchReading(id, b as UpdateReading)}
              />
            </div>
          )}
          {view === "table" && <Table items={[...shownTasks, ...shownReadings]} subjectById={subjectById} onOpen={(x) => setEditing(ref(x))} vacio={vacio("Nada por aquí todavía.")} />}
        </div>
      </section>

      {editingItem && (
        <Panel
          key={editingItem.id}
          item={editingItem}
          subjects={subjects}
          onClose={() => setEditing(null)}
          onDelete={() => remove(ref(editingItem))}
          onSave={(b) => ("kind" in editingItem ? patchTask(editingItem.id, b as UpdateTask) : patchReading(editingItem.id, b as UpdateReading))}
        />
      )}
    </div>
  );
}

// ---- Piezas comunes ----

function chipClass(x: Task | Reading) {
  const k = kindOf(x);
  if (k === "exam") return "border border-focus-line bg-focus-bg text-focus-ink";
  if (k === "task") return "border border-transparent bg-accent-soft text-accent-ink";
  return "border bg-sheet text-ink";
}

/** En la casilla del mes no cabe la materia: va oculta para lectores de pantalla y en `title`. En la lista (`lista`) se ve. */
function Chip({ x, materia, lista, onOpen }: { x: Task | Reading; materia?: string; lista?: boolean; onOpen: () => void }) {
  const r = ref(x);
  return (
    <button
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, JSON.stringify(r));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={onOpen}
      title={`${KIND_LABEL[kindOf(x)]}: ${x.title}${materia ? ` (${materia})` : ""}`}
      className={`relative flex w-full items-center gap-1 rounded-control px-1.5 py-0.5 text-left text-xs ${chipClass(x)}`}
    >
      {materiaDe(x) && <CuadroMateria id={materiaDe(x)!} />}
      <span className="truncate">{x.title}</span>
      {materia && <span className={lista ? "ml-auto max-w-[40%] shrink-0 truncate" : "sr-only"}><span className="sr-only"> · </span>{materia}</span>}
    </button>
  );
}

function readDrag(e: React.DragEvent): Ref | null {
  try {
    const r = JSON.parse(e.dataTransfer.getData(DRAG)) as Ref;
    return r && (r.kind === "task" || r.kind === "reading") && typeof r.id === "string" ? r : null;
  } catch {
    return null;
  }
}
const allowDrop = (e: React.DragEvent) => {
  if (e.dataTransfer.types.includes(DRAG)) e.preventDefault();
};

export function Progress({ r }: { r: Reading }) {
  if (!r.total_pages) return <span className="font-mono text-xs text-muted">{r.pages_read} págs.</span>;
  return (
    <span className="flex items-center gap-2 font-mono text-xs text-muted">
      <progress value={r.pages_read} max={r.total_pages} aria-label={`Progreso de ${r.title}`} className="h-1.5 w-20 appearance-none overflow-hidden rounded-full bg-line [&::-moz-progress-bar]:bg-accent [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-accent" />
      {r.pages_read}/{r.total_pages}
    </span>
  );
}

// ---- Calendario ----

function Calendar(props: {
  month: string;
  today: LocalDate;
  items: (Task | Reading)[];
  subjectById: Map<Id, Subject>;
  onMonth: (n: number) => void;
  onToday: () => void;
  onOpen: (x: Task | Reading) => void;
  onMoveToDay: (r: Ref, day: LocalDate) => void;
  vacio: string;
}) {
  const { month, today, items, subjectById, onOpen, onMoveToDay } = props;
  const [expanded, setExpanded] = useState<LocalDate | null>(null);
  const grid = monthGrid(month);
  const title = `${MONTHS[Number(month.slice(5)) - 1]} de ${month.slice(0, 4)}`;
  const byDay = groupByDay(items, dayOf, 3);
  const all = groupByDay(items, dayOf, Infinity);
  const undated = items.filter((x) => !dayOf(x)).length;
  const daysWithItems = grid.flat().filter((d) => d.startsWith(month) && all.has(d));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <button aria-label="Mes anterior" onClick={() => props.onMonth(-1)} className="rounded-control border border-line px-2 py-1">
          ←
        </button>
        <button aria-label="Mes siguiente" onClick={() => props.onMonth(1)} className="rounded-control border border-line px-2 py-1">
          →
        </button>
        <button onClick={props.onToday} className="rounded-control border border-line px-2 py-1 text-sm">
          Hoy
        </button>
        <h2 className="font-display text-xl font-medium first-letter:uppercase">{title}</h2>
        {undated > 0 && <span className="text-xs text-muted">{undated} sin fecha (en la tabla y el tablero)</span>}
      </div>

      <table aria-label={`Calendario de ${title}`} className="hidden w-full table-fixed border-collapse md:table">
        <thead>
          <tr>
            {WEEKDAYS.map((d) => (
              <th key={d} scope="col" abbr={d} className="pb-1 text-left font-mono text-[11px] font-normal text-muted">
                {d.slice(0, 3)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.map((week) => (
            <tr key={week[0]}>
              {week.map((day) => {
                const g = byDay.get(day);
                const open = expanded === day;
                const isToday = day === today;
                return (
                  <td
                    key={day}
                    aria-label={`${dayLabel(day)}${isToday ? ", hoy" : ""}`}
                    aria-current={isToday ? "date" : undefined}
                    onDragOver={allowDrop}
                    onDrop={(e) => {
                      e.preventDefault();
                      const r = readDrag(e);
                      if (r) onMoveToDay(r, day);
                    }}
                    className={`h-28 border border-line p-1 align-top ${day.startsWith(month) ? "" : "bg-app"}`}
                  >
                    <span
                      className={`mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs ${isToday ? "bg-accent font-semibold text-on-accent" : day.startsWith(month) ? "text-ink-2" : "text-muted"}`}
                    >
                      {Number(day.slice(8))}
                    </span>
                    <div className="flex flex-col gap-0.5">
                      {((open ? all.get(day)?.shown : g?.shown) ?? []).map((x) => (
                        <Chip key={x.id} x={x} materia={subjectById.get(materiaDe(x) ?? "")?.name} onOpen={() => onOpen(x)} />
                      ))}
                      {g && g.more > 0 && (
                        <button onClick={() => setExpanded(open ? null : day)} className="text-left text-xs text-muted underline">
                          {open ? "Mostrar menos" : `+${g.more} más`}
                        </button>
                      )}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {/* En el celular: lista por días (las 7 columnas no caben). */}
      <ul aria-label={`Días de ${title}`} className="flex flex-col gap-3 md:hidden">
        {daysWithItems.length === 0 && <li className="text-sm text-muted">{props.vacio}</li>}
        {daysWithItems.map((d) => (
          <li key={d}>
            <h3 className="mb-1 text-sm font-medium">
              {dayLabel(d)}
              {d === today && ", hoy"}
            </h3>
            <div className="flex flex-col gap-1">
              {all.get(d)!.shown.map((x) => (
                <Chip lista key={x.id} x={x} materia={subjectById.get(materiaDe(x) ?? "")?.name} onOpen={() => onOpen(x)} />
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- Tablero ----

function Board<S extends string>(props: {
  title: string;
  cols: [S, string][];
  items: (Task | Reading)[];
  subjectById: Map<Id, Subject>;
  onOpen: (x: Task | Reading) => void;
  onMove: (id: Id, b: { status?: S; position: string }) => void;
}) {
  const { cols, items, subjectById, onOpen, onMove } = props;
  const colOf = (s: S) => items.filter((x) => x.status === s);

  /** Soltar en la columna `s`, antes de `beforeId` (o al final). */
  const drop = (e: React.DragEvent, s: S, beforeId: Id | null) => {
    e.preventDefault();
    e.stopPropagation();
    const r = readDrag(e);
    const x = r && items.find((i) => i.id === r.id);
    if (!x) return; // de otro tablero (lectura en el de tareas o al revés)
    const position = dropInColumn(colOf(s), x.id, beforeId);
    if (x.status === s && position === x.position) return; // soltada sobre sí misma: no cambia nada
    onMove(x.id, x.status === s ? { position } : { status: s, position });
  };

  return (
    <section aria-label={props.title}>
      <h2 className="etiqueta mb-2">{props.title}</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {cols.map(([s, label]) => (
          <div key={s} onDragOver={allowDrop} onDrop={(e) => drop(e, s, null)} className="min-h-24 rounded-block bg-app p-2">
            <h3 className="mb-2 flex justify-between px-1 text-xs font-medium text-ink-2">
              {label}
              <span className="font-mono text-muted">{colOf(s).length}</span>
            </h3>
            <ul aria-label={label} className="flex flex-col gap-1.5">
              {[...colOf(s)]
                .sort(byPosition)
                .map((x) => (
                  <li
                    key={x.id}
                    draggable
                    tabIndex={0}
                    aria-label={`${KIND_LABEL[kindOf(x)]}: ${x.title}. Alt+flecha arriba o abajo para reordenar.`}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG, JSON.stringify(ref(x)));
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragOver={allowDrop}
                    onDrop={(e) => drop(e, s, x.id)}
                    onKeyDown={(e) => {
                      if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                      e.preventDefault();
                      for (const u of moveInColumn(colOf(s), x.id, e.key === "ArrowUp" ? -1 : 1) ?? []) onMove(u.id, { position: u.position });
                    }}
                    onClick={() => onOpen(x)} // toda la tarjeta; el teclado usa el botón del título
                    className="cursor-pointer rounded-control border border-line bg-sheet p-2 text-sm hover:bg-soft focus:outline-2 focus:outline-accent"
                  >
                    <button type="button" className="block w-full text-left font-medium">
                      {x.title}
                    </button>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                      <span className={`rounded-control px-1.5 ${chipClass(x)}`}>{KIND_LABEL[kindOf(x)]}</span>
                      {materiaDe(x) && (
                        <span className="flex items-center gap-1">
                          <CuadroMateria id={materiaDe(x)!} />
                          {subjectById.get(materiaDe(x)!)?.name}
                        </span>
                      )}
                      {dayOf(x) && <span>{fechaCorta(dayOf(x)!)}</span>}
                      {!("kind" in x) && <Progress r={x} />}
                    </div>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---- Tabla ----

type SortKey = "title" | "kind" | "subject" | "day" | "status";
const COLUMNS: [SortKey, string][] = [
  ["title", "Título"],
  ["kind", "Tipo"],
  ["subject", "Materia"],
  ["day", "Fecha"],
  ["status", "Estado"],
];

function Table({ items, subjectById, onOpen, vacio }: { items: (Task | Reading)[]; subjectById: Map<Id, Subject>; onOpen: (x: Task | Reading) => void; vacio: string }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "day", dir: 1 });
  const [kind, setKind] = useState<Kind | "">("");
  const [stage, setStage] = useState<number | "">("");
  const subjectName = (x: Task | Reading) => subjectById.get(materiaDe(x) ?? "")?.name ?? "";
  const value: Record<SortKey, (x: Task | Reading) => string | number> = {
    title: (x) => x.title.toLocaleLowerCase(),
    kind: (x) => KIND_LABEL[kindOf(x)],
    subject: subjectName,
    day: (x) => dayOf(x) ?? "9999-99-99", // sin fecha, al final
    status: (x) => STAGE[x.status][0],
  };
  const rows = items
    .filter((x) => (kind ? kindOf(x) === kind : true) && (stage === "" ? true : STAGE[x.status][0] === stage))
    .sort((a, b) => {
      const va = value[sort.key](a);
      const vb = value[sort.key](b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir;
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 text-sm text-ink-2">
        <label className="flex items-center gap-2">
          Tipo
          <select value={kind} onChange={(e) => setKind(e.target.value as Kind | "")} className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink">
            <option value="">Todos</option>
            <option value="task">Tareas</option>
            <option value="exam">Exámenes</option>
            <option value="reading">Lecturas</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          Estado
          <select
            value={stage}
            onChange={(e) => setStage(e.target.value === "" ? "" : Number(e.target.value))}
            className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink"
          >
            <option value="">Todos</option>
            <option value="0">Pendiente</option>
            <option value="1">En curso</option>
            <option value="2">Hecha</option>
          </select>
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-left">
              {COLUMNS.map(([k, label]) => (
                <th key={k} scope="col" aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className="py-2 pr-3 font-medium">
                  <button onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? ((-s.dir) as 1 | -1) : 1 }))}>
                    {label}
                    {sort.key === k && (sort.dir === 1 ? " ↑" : " ↓")}
                  </button>
                </th>
              ))}
              <th scope="col" className="py-2 font-medium">
                Progreso
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-muted">
                  {vacio}
                </td>
              </tr>
            )}
            {rows.map((x) => (
              <tr key={x.id} onClick={() => onOpen(x)} className="cursor-pointer border-b border-line hover:bg-soft">
                <td className="py-2 pr-3">
                  {/* Sin onClick propio: el clic (o Enter) sube a la fila. */}
                  <button type="button" className="text-left font-medium underline decoration-line underline-offset-3">
                    {x.title}
                  </button>
                </td>
                <td className="py-2 pr-3">
                  <span className={`rounded-control px-1.5 text-xs ${chipClass(x)}`}>{KIND_LABEL[kindOf(x)]}</span>
                </td>
                <td className="py-2 pr-3 text-ink-2">
                  {materiaDe(x) && (
                    <span className="flex items-center gap-1.5">
                      <CuadroMateria id={materiaDe(x)!} />
                      {subjectName(x)}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3">
                  {dayOf(x) ? fechaCorta(dayOf(x)!) : <span className="text-muted">Sin fecha</span>}
                  {"kind" in x && x.due_time && ` ${x.due_time}`}
                </td>
                <td className="py-2 pr-3">{STAGE[x.status][1]}</td>
                <td className="py-2">{!("kind" in x) && <Progress r={x} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---- Panel de edición ----

function Panel(props: {
  item: Task | Reading;
  subjects: Subject[];
  onClose: () => void;
  onDelete: () => void;
  onSave: (b: UpdateTask | UpdateReading) => void;
}) {
  const { item, subjects, onSave } = props;
  const isTask = "kind" in item;
  const [draft, setDraft] = useState(item);
  const pending = useRef<Record<string, unknown>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // La última onSave: el padre crea una nueva en cada render y eso no debe disparar un guardado.
  const save = useRef(onSave);
  useEffect(() => {
    save.current = onSave;
  }, [onSave]);

  // Lo que guardó el servidor (p. ej. páginas completadas al pasar a «leída») se ve si no hay cambios sin enviar.
  useEffect(() => {
    if (!Object.keys(pending.current).length) setDraft(item);
  }, [item]);

  // Guarda 600 ms después del último cambio; al cerrar el panel, lo pendiente se guarda al instante.
  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const b = pending.current;
    pending.current = {};
    if (Object.keys(b).length) save.current(b);
  }, []);
  useEffect(() => flush, [flush]);

  function set(patch: Record<string, unknown>) {
    setDraft((d) => ({ ...d, ...patch }) as Task | Reading);
    // Un título vacío no se envía (la API lo rechaza); se queda en el borrador hasta que tenga texto.
    const send = { ...patch };
    if ("title" in send && !String(send.title).trim()) delete send.title;
    Object.assign(pending.current, send);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  }

  const field = "rounded-control border border-line bg-sheet px-2 py-1.5 text-sm text-ink";
  const int = (v: string) => (v === "" ? null : Math.max(0, Math.floor(Number(v))));

  return (
    <aside aria-label={`Editar ${draft.title || "sin título"}`} className="flex w-full max-w-sm flex-[1_1_300px] flex-col gap-3 rounded-sheet border border-line bg-sheet p-4">
      <div className="flex items-center justify-between">
        <span className={`rounded-control px-1.5 text-xs ${chipClass(draft)}`}>{KIND_LABEL[kindOf(draft)]}</span>
        <button onClick={props.onClose} aria-label="Cerrar el panel" className="rounded-control px-2 py-1 text-muted">
          ✕
        </button>
      </div>
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        Título
        <input value={draft.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} className={field} />
      </label>
      {isTask ? (
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Materia
          <select value={(draft as Task).subject_id ?? ""} onChange={(e) => set({ subject_id: e.target.value || null })} className={field}>
            <option value="">Sin materia</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        subjects.length > 0 && (
          <fieldset className="flex flex-col gap-1 text-xs text-ink-2">
            <legend className="mb-1">Materias</legend>
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-control border border-line px-2 py-1.5 text-sm text-ink">
              {subjects.map((s) => {
                const ids = (draft as Reading).subject_ids;
                return (
                  <label key={s.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={ids.includes(s.id)}
                      onChange={(e) => set({ subject_ids: e.target.checked ? [...ids, s.id] : ids.filter((x) => x !== s.id) })}
                    />
                    {s.name}
                  </label>
                );
              })}
            </div>
          </fieldset>
        )
      )}

      {isTask ? (
        <>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Tipo
            <select value={(draft as Task).kind} onChange={(e) => set({ kind: e.target.value })} className={field}>
              <option value="task">Tarea</option>
              <option value="exam">Examen</option>
            </select>
          </label>
          <div className="flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-xs text-ink-2">
              Fecha
              <input
                type="date"
                value={(draft as Task).due_date ?? ""}
                // Sin fecha no puede haber hora: se borran juntas.
                onChange={(e) => set(e.target.value ? { due_date: e.target.value } : { due_date: null, due_time: null })}
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Hora
              <input
                type="time"
                value={(draft as Task).due_time ?? ""}
                disabled={!(draft as Task).due_date}
                onChange={(e) => set({ due_time: e.target.value || null })}
                className={field}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Estado
            <select value={draft.status} onChange={(e) => set({ status: e.target.value })} className={field}>
              {TASK_COLS.map(([s, l]) => (
                <option key={s} value={s}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Notas
            <textarea value={(draft as Task).notes} rows={3} onChange={(e) => set({ notes: e.target.value })} className={field} />
          </label>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Autor
            <input value={(draft as Reading).author ?? ""} onChange={(e) => set({ author: e.target.value || null })} className={field} />
          </label>
          <div className="flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-xs text-ink-2">
              Páginas leídas
              <input
                type="number"
                min={0}
                max={(draft as Reading).total_pages ?? undefined}
                value={(draft as Reading).pages_read}
                onChange={(e) => set({ pages_read: int(e.target.value) ?? 0 })}
                className={field}
              />
            </label>
            <label className="flex flex-1 flex-col gap-1 text-xs text-ink-2">
              Páginas totales
              <input
                type="number"
                min={1}
                disabled={!!(draft as Reading).document_id} // las dice el PDF
                value={(draft as Reading).total_pages ?? ""}
                onChange={(e) => set({ total_pages: int(e.target.value) || null })}
                className={field}
              />
            </label>
          </div>
          <Progress r={draft as Reading} />
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Fecha objetivo
            <input
              type="date"
              value={(draft as Reading).target_date ?? ""}
              onChange={(e) => set({ target_date: e.target.value || null })}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-ink-2">
            Estado
            <select value={draft.status} onChange={(e) => set({ status: e.target.value })} className={field}>
              {READING_COLS.map(([s, l]) => (
                <option key={s} value={s}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      <button
        onClick={async () => {
          const conPdf = !isTask && (item as Reading).document_id;
          if (conPdf && !(await confirmar("Este libro tiene un PDF: también irá a la papelera, con sus subrayados y notas.", "Mandar a la papelera"))) return;
          // Lo que estaba por guardarse ya no importa: no se envía un PATCH a lo que se manda a la papelera.
          clearTimeout(timer.current);
          pending.current = {};
          props.onDelete();
        }}
        className="mt-auto self-start rounded-control border border-line px-3 py-1.5 text-sm text-ink-2"
      >
        Mandar a la papelera
      </button>
    </aside>
  );
}
