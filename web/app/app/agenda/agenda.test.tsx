// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  api: {
    listTasks: vi.fn(),
    listReadings: vi.fn(async () => ({ items: [] })),
    listSubjects: vi.fn(async () => ({ items: [] })),
    updateTask: vi.fn(async (_id: string, b: object) => b),
    updateReading: vi.fn(async (_id: string, b: object) => b),
    createTask: vi.fn(),
    createReading: vi.fn(),
    deleteTask: vi.fn(),
    deleteReading: vi.fn(),
  },
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: class extends Error {} }));

const { Agenda } = await import("./agenda");

const task = (id: string, due_date: string | null, extra: Partial<Task> = {}): Task => ({
  id,
  subject_id: null,
  kind: "task",
  title: `Tarea ${id}`,
  notes: "",
  due_date,
  due_time: null,
  status: "todo",
  position: `a${id}`,
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
  ...extra,
});

/** DataTransfer mínimo: jsdom no lo implementa. */
function dataTransfer() {
  const data: Record<string, string> = {};
  return {
    setData: (k: string, v: string) => (data[k] = v),
    getData: (k: string) => data[k] ?? "",
    get types() {
      return Object.keys(data);
    },
    effectAllowed: "",
    dropEffect: "",
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 1, 10, 0)); // 1 de diciembre de 2026, hora local
  localStorage.clear();
  localStorage.setItem("estudio:agenda:vista", JSON.stringify("calendar"));
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("carga", () => {
  it.each([
    ["table", /Nada por aquí/],
    ["calendar", /Nada con fecha este mes/],
  ])("la vista %s dice «Cargando…», y que está vacía solo cuando llegan los datos", async (vista, vacia) => {
    localStorage.setItem("estudio:agenda:vista", JSON.stringify(vista));
    let llegan: (r: { items: Task[] }) => void = () => {};
    h.api.listTasks.mockReturnValue(new Promise((r) => (llegan = r)));
    render(<Agenda />);
    expect(await screen.findByText("Cargando…")).toBeTruthy();
    expect(screen.queryByText(vacia)).toBeNull();
    llegan({ items: [] });
    expect(await screen.findByText(vacia)).toBeTruthy();
    expect(screen.queryByText("Cargando…")).toBeNull();
  });
});

describe("calendario", () => {
  it("arrastrar una tarea a otro día llama a PATCH con la fecha nueva (día local)", async () => {
    h.api.listTasks.mockResolvedValue({ items: [task("1", "2026-12-03")] });
    render(<Agenda />);
    const calendario = await screen.findByRole("table", { name: /diciembre de 2026/i });
    const tarjeta = await within(calendario).findByText("Tarea 1");
    const dt = dataTransfer();
    fireEvent.dragStart(tarjeta, { dataTransfer: dt });
    const dia10 = within(calendario).getByRole("cell", { name: /^10 de diciembre/i });
    fireEvent.dragOver(dia10, { dataTransfer: dt });
    fireEvent.drop(dia10, { dataTransfer: dt });
    await waitFor(() => expect(h.api.updateTask).toHaveBeenCalledWith("1", { due_date: "2026-12-10" }));
  });

  it("con 5 tareas el mismo día muestra 3 y «+2 más»", async () => {
    h.api.listTasks.mockResolvedValue({ items: ["1", "2", "3", "4", "5"].map((id) => task(id, "2026-12-05")) });
    render(<Agenda />);
    const calendario = await screen.findByRole("table", { name: /diciembre de 2026/i });
    const dia5 = within(calendario).getByRole("cell", { name: /^5 de diciembre/i });
    await within(dia5).findByText("Tarea 1");
    expect(within(dia5).queryByText("Tarea 4")).toBeNull();
    expect(within(dia5).getByRole("button", { name: /\+2 más/ })).toBeTruthy();
  });
});
