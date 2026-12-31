// @vitest-environment jsdom
// Fallos aceptados de la revisión adversarial de la fase 2 (revisores R5 y R6) en el componente de la agenda.
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reading, Subject, Task } from "@/lib/api-types";

const h = vi.hoisted(() => {
  class ApiRequestError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message = "error",
    ) {
      super(message);
    }
  }
  return {
    ApiRequestError,
    api: {
      listTasks: vi.fn(),
      listReadings: vi.fn(),
      listSubjects: vi.fn(),
      updateTask: vi.fn(async (_id: string, b: object) => b),
      updateReading: vi.fn(async (_id: string, b: object) => b),
      createTask: vi.fn(),
      createReading: vi.fn(),
      deleteTask: vi.fn(async () => undefined),
      deleteReading: vi.fn(async () => undefined),
    },
  };
});
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: h.ApiRequestError }));

const { Agenda } = await import("./agenda");
const { Confirmacion } = await import("../confirmar");

const stamp = "2026-12-01T00:00:00.000Z";
const task = (id: string, due_date: string | null, extra: Partial<Task> = {}): Task => ({
  id,
  subject_id: null,
  kind: "task",
  title: `Tarea ${id}`,
  notes: "",
  due_date,
  due_time: null,
  status: "todo",
  position: "a0",
  created_at: stamp,
  updated_at: stamp,
  ...extra,
});
const reading = (extra: Partial<Reading> = {}): Reading => ({
  id: "L1",
  subject_ids: [],
  document_id: null,
  title: "Libro de costos",
  author: null,
  total_pages: 300,
  pages_read: 0,
  page_offset: 0,
  favorite: false,
  last_read_at: null,
  cover_url: null,
  cover_color: null,
  status: "reading",
  target_date: "2026-12-15",
  position: "a0",
  created_at: stamp,
  updated_at: stamp,
  ...extra,
});
const materia: Subject = { id: "S1", name: "Costos", color: null, icon: null, position: "a0", created_at: stamp, updated_at: stamp };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 1, 10, 0));
  localStorage.clear();
  localStorage.setItem("estudio:agenda:vista", JSON.stringify("calendar"));
  vi.clearAllMocks();
  h.api.listTasks.mockResolvedValue({ items: [], next_cursor: null });
  h.api.listReadings.mockResolvedValue({ items: [], next_cursor: null });
  h.api.listSubjects.mockResolvedValue({ items: [materia] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const calendario = () => screen.findByRole("table", { name: /diciembre de 2026/i });

describe("carga", () => {
  it("[R5-1 / R6-1] se ven también los elementos de la segunda página (más de 50)", async () => {
    const primera = Array.from({ length: 50 }, (_, i) => task(`r${i}`, null));
    h.api.listTasks.mockImplementation(async (cursor?: string) =>
      cursor ? { items: [task("ultima", "2026-12-15", { title: "Parcial final" })], next_cursor: null } : { items: primera, next_cursor: "c1" },
    );
    render(<Agenda />);
    await within(await calendario()).findByText("Parcial final", {}, { timeout: 1500 });
  });
});

describe("calendario", () => {
  it("en el calendario cada entrada dice su materia, no solo el color", async () => {
    h.api.listTasks.mockResolvedValue({ items: [task("A", "2026-12-15", { subject_id: "S1" })], next_cursor: null });
    render(<Agenda />);
    const entradas = await screen.findAllByTitle("Tarea: Tarea A (Costos)");
    for (const e of entradas) expect(e.textContent).toBe("Tarea A · Costos");
  });

  it("[R5-2] abrir «+N más» y luego filtrar por materia no hace caer la página", async () => {
    h.api.listTasks.mockResolvedValue({ items: ["1", "2", "3", "4"].map((n) => task(n, "2026-12-20")), next_cursor: null });
    render(<Agenda />);
    const dia20 = within(await calendario()).getByRole("cell", { name: /^20 de diciembre/i });
    fireEvent.click(await within(dia20).findByRole("button", { name: /\+1 más/ }));
    fireEvent.change(screen.getAllByRole("combobox", { name: "Materia" })[0], { target: { value: "S1" } });
    expect(await screen.findByRole("heading", { name: "Agenda" })).toBeTruthy();
  });
});

describe("panel de edición", () => {
  it("[R5-5 / R6-2] un error al guardar se ve y no desaparece al recargar", async () => {
    h.api.listReadings.mockResolvedValue({ items: [reading({ status: "done", pages_read: 300 })], next_cursor: null });
    h.api.updateReading.mockRejectedValue(new h.ApiRequestError(400, "validation_error", "pages_read no puede pasar de total_pages"));
    render(<Agenda />);
    fireEvent.click(await within(await calendario()).findByRole("button", { name: /Libro de costos/ }));
    fireEvent.change(await screen.findByLabelText("Páginas totales"), { target: { value: "200" } });
    await waitFor(() => expect(h.api.updateReading).toHaveBeenCalled(), { timeout: 2000 });
    await new Promise((r) => setTimeout(r, 300)); // da tiempo a la recarga que hoy borra el aviso
    expect(screen.getByRole("alert").textContent).toMatch(/pages_read|páginas/i);
  });

  it("[R5-6 / R6-3] el panel muestra lo que respondió el servidor (pasar a «Leída» completa las páginas)", async () => {
    h.api.listReadings.mockResolvedValue({ items: [reading()], next_cursor: null });
    h.api.updateReading.mockImplementation(async (_id: string, b: Partial<Reading>) =>
      reading({ ...b, ...(b.status === "done" ? { pages_read: 300 } : {}) }),
    );
    render(<Agenda />);
    fireEvent.click(await within(await calendario()).findByRole("button", { name: /Libro de costos/ }));
    fireEvent.change(await screen.findByLabelText("Estado"), { target: { value: "done" } });
    await waitFor(() => expect((screen.getByLabelText("Páginas leídas") as HTMLInputElement).value).toBe("300"), { timeout: 2000 });
  });

  it("cancelar el borrado de un libro con PDF conserva lo que estaba por guardarse", async () => {
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event("close")); };
    h.api.listReadings.mockResolvedValue({ items: [reading({ document_id: "D1" })], next_cursor: null });
    render(<><Agenda /><Confirmacion /></>);
    fireEvent.click(await within(await calendario()).findByRole("button", { name: /Libro de costos/ }));
    fireEvent.change(await screen.findByLabelText("Título"), { target: { value: "Otro título" } });
    fireEvent.click(screen.getByRole("button", { name: "Mandar a la papelera" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar" }));
    await waitFor(() => expect(h.api.updateReading).toHaveBeenCalledWith("L1", { title: "Otro título" }), { timeout: 2000 });
    expect(h.api.deleteReading).not.toHaveBeenCalled();
  });

  it("marcar otra materia en un libro no lo saca de las que ya tenía", async () => {
    h.api.listSubjects.mockResolvedValue({ items: [materia, { ...materia, id: "S2", name: "Ética" }, { ...materia, id: "S3", name: "Lógica" }] });
    h.api.listReadings.mockResolvedValue({ items: [reading({ subject_ids: ["S1", "S2"] })], next_cursor: null });
    render(<Agenda />);
    fireEvent.click(await within(await calendario()).findByRole("button", { name: /Libro de costos/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "Lógica" }));
    await waitFor(() => expect(h.api.updateReading).toHaveBeenCalledWith("L1", { subject_ids: ["S1", "S2", "S3"] }), { timeout: 2000 });
  });

  it("[R5-12 / R6-11] mandar a la papelera justo después de editar no envía un PATCH a lo ya borrado", async () => {
    h.api.listTasks.mockResolvedValue({ items: [task("1", "2026-12-05")], next_cursor: null });
    render(<Agenda />);
    fireEvent.click(await within(await calendario()).findByRole("button", { name: /Tarea 1/ }));
    fireEvent.change(await screen.findByLabelText("Título"), { target: { value: "Tarea editada" } });
    fireEvent.click(screen.getByRole("button", { name: "Mandar a la papelera" }));
    await waitFor(() => expect(h.api.deleteTask).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 800));
    const borrado = h.api.deleteTask.mock.invocationCallOrder[0];
    expect(h.api.updateTask.mock.invocationCallOrder.filter((n) => n > borrado)).toEqual([]);
  });
});
