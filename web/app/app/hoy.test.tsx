// @vitest-environment jsdom
// Página Hoy (fase 7): qué repasar, agenda, temas débiles, dudas y racha. La API va simulada.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reading, Task, Today } from "@/lib/api-types";

const h = vi.hoisted(() => ({ api: { today: vi.fn(), listSubjects: vi.fn() } }));
vi.mock("@/lib/api-client", () => ({ api: h.api, FLASHCARDS_CHANGED: "estudio:flashcards-changed", FOCUS_CHANGED: "estudio:focus-changed" }));
vi.mock("./ai-preview", () => ({
  AiPreview: (p: { command: string; source: { type: string; id: string }; onClose: () => void }) => (
    <div role="region" aria-label="Vista previa">
      {p.command} de {p.source.type} {p.source.id}
      <button type="button" onClick={p.onClose}>
        Descartar
      </button>
    </div>
  ),
}));

const { Hoy } = await import("./hoy");

const S1 = "0193f0aa-0000-7000-8000-0000000000a1";
const task = (id: string, title: string, extra: Partial<Task>): Task => ({
  id,
  subject_id: null,
  kind: "task",
  title,
  notes: "",
  due_date: null,
  due_time: null,
  status: "todo",
  position: "a0",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...extra,
});
const lectura = (id: string, title: string, extra: Partial<Reading>): Reading => ({
  id,
  subject_ids: [],
  document_id: null,
  title,
  author: null,
  total_pages: null,
  pages_read: 0,
  page_offset: 0,
  favorite: false,
  last_read_at: null,
  cover_url: null,
  cover_color: null,
  status: "to_read",
  target_date: null,
  position: "a0",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
  ...extra,
});
const FULL: Today = {
  date: "2026-12-06",
  review: {
    due_total: 12,
    by_subject: [
      { subject_id: S1, name: "Costos I", due: 3, next_exam: { id: "e1", title: "Parcial", due_date: "2026-12-09", days_left: 3 } },
      { subject_id: null, name: "Sin materia", due: 9, next_exam: null },
    ],
  },
  agenda: {
    overdue: [task("t1", "Entregar informe", { due_date: "2026-12-04" })],
    upcoming: [task("t3", "Leer cap. 2", { due_date: "2026-12-07", subject_id: S1 }), task("t2", "Parcial", { kind: "exam", due_date: "2026-12-09" })],
    doing: [task("t4", "Ensayo", { status: "doing" })],
  },
  readings: [
    { ...lectura("r1", "Contabilidad de costos", { document_id: "d1", total_pages: 120, pages_read: 40, status: "reading", target_date: "2026-12-08" }), pages_today: 12, document_available: true },
    { ...lectura("r2", "Artículo", { document_id: "d2", status: "to_read", target_date: "2026-12-05" }), pages_today: 0, document_available: false },
  ],
  weak_topics: [
    { source: { type: "page", id: "p1", title: "Punto de equilibrio" }, subject_id: S1, correct: 4, attempts: 10, accuracy: 0.4, last_at: "2026-12-05T10:00:00Z" },
    { source: { type: "document", id: "d1", title: "Libro de costos" }, subject_id: S1, correct: 3, attempts: 6, accuracy: 0.5, last_at: "2026-12-05T10:00:00Z" },
  ],
  doubts: [{ document_id: "d1", title: "Libro de costos", count: 2 }],
  streak: { days: 5, studied_today: true, focus_minutes_today: 50 },
};
const EMPTY: Today = {
  date: "2026-12-06",
  review: { due_total: 0, by_subject: [] },
  agenda: { overdue: [], upcoming: [], doing: [] },
  readings: [],
  weak_topics: [],
  doubts: [],
  streak: { days: 0, studied_today: false, focus_minutes_today: 0 },
};

beforeEach(() => {
  h.api.today.mockReset();
  h.api.today.mockResolvedValue(FULL);
  h.api.listSubjects.mockReset().mockResolvedValue({ items: [{ id: S1, name: "Costos I" }] });
});
afterEach(cleanup);

const block = (name: string) => screen.getByRole("region", { name });

describe("Hoy", () => {
  it("con datos: repaso por materia, agenda, temas débiles, dudas y racha", async () => {
    render(<Hoy />);
    await within(await screen.findByRole("region", { name: "Repaso" })).findByText("Costos I");
    expect(h.api.today).toHaveBeenCalledWith(expect.any(String));

    const rep = block("Repaso");
    expect(within(rep).getByText(/por repasar hoy/).textContent).toBe("12 tarjetas por repasar hoy."); // el número, una vez
    expect(within(rep).getByText(/Parcial en 3 días/)).toBeTruthy();
    expect(within(rep).getByRole("link", { name: "Empezar repaso de Costos I" }).getAttribute("href")).toBe(`/app/repaso?subject_id=${S1}`);
    expect(within(rep).getByRole("link", { name: "Empezar repaso de Sin materia" }).getAttribute("href")).toBe("/app/repaso");

    const ag = block("Agenda");
    expect(within(ag).getByText(/Tarea vencida el \d+ dic/)).toBeTruthy();
    expect(within(ag).getByText(/Examen en 3 días/)).toBeTruthy();
    expect(within(ag).getByText(/mañana/)).toBeTruthy();
    // La materia va también con su nombre, no solo con el color.
    expect((await within(ag).findByText("Costos I")).parentElement!.textContent).toBe("Leer cap. 2 Costos I");

    expect(within(ag).getByText(/Tarea en curso/)).toBeTruthy();

    const lec = block("Lecturas");
    expect(within(lec).getByText(/páginas leídas hoy/).textContent).toContain("12");
    expect(within(lec).getByRole("link", { name: "Contabilidad de costos" }).getAttribute("href")).toBe("/app/d/d1");
    expect(within(lec).getByText("Meta en 2 días")).toBeTruthy();
    expect(within(lec).getByText("40/120")).toBeTruthy();
    expect(within(lec).getByText("+12 págs. hoy")).toBeTruthy();
    expect(within(lec).getByText(/^Meta vencida el 5 dic/)).toBeTruthy();
    // Documento en la papelera: el título sin enlace, el progreso igual.
    expect(within(lec).queryByRole("link", { name: "Artículo" })).toBeNull();
    expect(within(lec).getByText("Artículo")).toBeTruthy();
    expect(within(lec).getByText("0 págs.")).toBeTruthy();

    const weak = block("Temas débiles");
    expect(within(weak).getByText("4 de 10 aciertos (40 %)")).toBeTruthy();
    expect(within(weak).getByRole("link", { name: "Abrir Libro de costos" }).getAttribute("href")).toBe("/app/d/d1");
    expect(within(weak).queryByRole("button", { name: "Practicar Libro de costos" })).toBeNull();

    expect(within(block("Dudas")).getByRole("link", { name: /Libro de costos/ }).textContent).toMatch(/2 dudas sin nota/);
    expect(screen.getByText("Llevas 5 días seguidos y 50 min de pomodoro hoy")).toBeTruthy();
  });

  it("«Practicar» abre la vista previa de /quiz de esa página debajo de la fila, y «Descartar» la cierra", async () => {
    render(<Hoy />);
    const btn = await screen.findByRole("button", { name: "Practicar Punto de equilibrio" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    const row = btn.closest("li")!;
    expect(within(row).getByRole("region", { name: "Vista previa" }).textContent).toContain("quiz de page p1");
    fireEvent.click(within(row).getByRole("button", { name: "Descartar" }));
    expect(screen.queryByRole("region", { name: "Vista previa" })).toBeNull();
  });

  it("vacío: cada bloque dice qué hacer", async () => {
    h.api.today.mockResolvedValue(EMPTY);
    render(<Hoy />);
    expect(await screen.findByText(/Créalas desde un subrayado o con \/tarjetas/)).toBeTruthy();
    expect(screen.getByText(/Nada pendiente/)).toBeTruthy();
    expect(screen.getByText(/No tienes lecturas en curso/)).toBeTruthy();
    // Sin nada que mostrar, estos dos no aparecen.
    expect(screen.queryByRole("region", { name: "Temas débiles" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Dudas" })).toBeNull();
    expect(screen.getByText(/Todavía no tienes racha/)).toBeTruthy();
  });

  it("un error al cargar se puede reintentar", async () => {
    h.api.today.mockRejectedValueOnce(new Error("Sin conexión con el servidor."));
    render(<Hoy />);
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("region", { name: "Repaso" })).toBeTruthy();
  });

  it("al volver a Hoy, si el tema ya no es débil la vista previa no se reabre sola", async () => {
    const { rerender } = render(
      <Activity mode="visible">
        <Hoy />
      </Activity>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Practicar Punto de equilibrio" }));
    expect(screen.getByRole("region", { name: "Vista previa" })).toBeTruthy();
    h.api.today.mockResolvedValue({ ...FULL, weak_topics: [] });
    rerender(<Activity mode="hidden"><Hoy /></Activity>);
    rerender(<Activity mode="visible"><Hoy /></Activity>);
    await waitFor(() => expect(h.api.today).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText("Punto de equilibrio")).toBeNull());
    h.api.today.mockResolvedValue(FULL);
    rerender(<Activity mode="hidden"><Hoy /></Activity>);
    rerender(<Activity mode="visible"><Hoy /></Activity>);
    await screen.findByText("Punto de equilibrio");
    expect(screen.queryByRole("region", { name: "Vista previa" })).toBeNull();
  });

  it.each([["estudio:focus-changed"], ["estudio:flashcards-changed"]])("con Hoy visible, el evento %s lo recarga (racha y repaso)", async (ev) => {
    render(<Hoy />);
    await screen.findByRole("region", { name: "Repaso" });
    h.api.today.mockResolvedValue({ ...FULL, streak: { days: 6, studied_today: true, focus_minutes_today: 75 } });
    act(() => {
      window.dispatchEvent(new Event(ev));
    });
    expect(await screen.findByText(/75 min de pomodoro hoy/)).toBeTruthy();
  });
});
