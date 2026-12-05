// @vitest-environment jsdom
// Repaso (fase 6): tarjetas que vencen hoy y quizzes. La API va simulada.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Flashcard, Quiz } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  api: {
    listSubjects: vi.fn(),
    listPages: vi.fn(),
    listFlashcards: vi.fn(),
    reviewFlashcard: vi.fn(),
    listQuizzes: vi.fn(),
    getQuiz: vi.fn(),
    createAttempt: vi.fn(),
    dueCount: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/repaso",
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: class extends Error {}, notifyPagesChanged: () => {}, PAGES_CHANGED: "x" }));
vi.mock("../../sign-out-button", () => ({ SignOutButton: () => null }));

const { Repaso } = await import("./repaso");
const { Sidebar } = await import("../sidebar");

const S = "0193f0aa-0000-7000-8000-0000000000a1";
const card = (id: string, front: string, extra: Partial<Flashcard> = {}): Flashcard => ({
  id,
  subject_id: S,
  front,
  back: `Respuesta de ${front}`,
  highlight_id: null,
  page_id: null,
  origin: "ai",
  due: "2026-12-05T10:00:00Z",
  state: "new",
  reps: 0,
  lapses: 0,
  source_trashed: false,
  created_at: "2026-12-05T10:00:00Z",
  updated_at: "2026-12-05T10:00:00Z",
  ...extra,
});
const QUIZ: Quiz = {
  id: "q1",
  subject_id: S,
  title: "Costos",
  page_id: "p1",
  highlight_id: null,
  questions: [
    { prompt: "¿Qué es un costo fijo?", options: ["No cambia", "Cambia", "Ninguno", "Todos"], answer: 0, explanation: "No depende del volumen.", quote: "<script>alert(1)</script> el costo fijo no cambia" },
    { prompt: "¿Y uno variable?", options: ["No cambia", "Cambia con el volumen", "Ninguno", "Todos"], answer: 1, explanation: "Sube con la producción.", quote: "el variable cambia" },
  ],
  last_attempt: null,
  created_at: "2026-12-05T10:00:00Z",
};

beforeEach(() => {
  for (const f of Object.values(h.api)) f.mockReset();
  h.api.listSubjects.mockResolvedValue({ items: [{ id: S, name: "Costos I" }] });
  h.api.listPages.mockResolvedValue({ items: [] });
  h.api.listFlashcards.mockResolvedValue({
    items: [card("c1", "Primera", { highlight_id: "h1" }), card("c2", "Segunda", { page_id: "p1", source_trashed: true })],
    next_cursor: null,
  });
  h.api.reviewFlashcard.mockImplementation(async (id: string) => ({ flashcard: card(id, "x"), review: {} }));
  h.api.listQuizzes.mockResolvedValue({ items: [{ ...QUIZ, questions: undefined, question_count: 2, last_attempt: { score: 1, total: 2, created_at: "2026-12-04T10:00:00Z" } }] });
  h.api.getQuiz.mockResolvedValue(QUIZ);
  h.api.createAttempt.mockImplementation(async (_id: string, b: { id: string; answers: number[] }) => ({
    attempt: { id: b.id, quiz_id: "q1", answers: b.answers, score: 1, total: 2, created_at: "2026-12-05T10:00:00Z" },
    score: 1,
    total: 2,
    correct: [0, 1],
  }));
  h.api.dueCount.mockResolvedValue({ count: 7, by_subject: [] });
});
afterEach(cleanup);

describe("repaso: tarjetas", () => {
  it("con teclado: espacio muestra la respuesta y 1–4 califican; al final, «Nada más por hoy»", async () => {
    render(<Repaso />);
    expect(await screen.findByText("Primera")).toBeTruthy();
    expect(h.api.listFlashcards).toHaveBeenCalledWith(expect.objectContaining({ due: "today", tz: expect.any(String) }));
    expect(screen.queryByText("Respuesta de Primera")).toBeNull();
    expect(screen.getByRole("link", { name: /Ir al origen/ }).getAttribute("href")).toBe("/app/go/highlight/h1");

    fireEvent.keyDown(window, { key: " " });
    expect(screen.getByText("Respuesta de Primera")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bien (3)" })).toBeTruthy();

    fireEvent.keyDown(window, { key: "3" });
    expect(await screen.findByText("Segunda")).toBeTruthy();
    expect(h.api.reviewFlashcard).toHaveBeenCalledWith("c1", expect.objectContaining({ rating: 3, id: expect.any(String), reviewed_at: expect.any(String) }));
    expect(screen.getByText("Origen en la papelera")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Mostrar respuesta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Otra vez (1)" }));
    expect(await screen.findByText(/Nada más por hoy/)).toBeTruthy();
    expect(screen.getByText(/Repasaste 2 tarjetas/)).toBeTruthy();
    expect(h.api.reviewFlashcard).toHaveBeenLastCalledWith("c2", expect.objectContaining({ rating: 1 }));
  });

  it("filtrar por materia vuelve a pedir las tarjetas de esa materia", async () => {
    render(<Repaso />);
    await screen.findByText("Primera");
    fireEvent.change(await screen.findByLabelText("Materia"), { target: { value: S } });
    await waitFor(() => expect(h.api.listFlashcards).toHaveBeenLastCalledWith(expect.objectContaining({ subject_id: S })));
  });

  it("un error al cargar se puede reintentar", async () => {
    h.api.listFlashcards.mockRejectedValueOnce(new Error("Sin conexión con el servidor."));
    render(<Repaso />);
    expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Primera")).toBeTruthy();
  });

  it("un error al calificar deja la tarjeta para volver a intentarlo", async () => {
    h.api.reviewFlashcard.mockRejectedValueOnce(new Error("Falló"));
    render(<Repaso />);
    await screen.findByText("Primera");
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "4" });
    expect((await screen.findByRole("alert")).textContent).toContain("Falló");
    expect(screen.getByText("Primera")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Segunda")).toBeTruthy();
    expect(h.api.reviewFlashcard).toHaveBeenCalledTimes(2);
  });
});

describe("repaso: quizzes", () => {
  it("se responde una pregunta por pantalla y al final muestra el puntaje con la cita como texto", async () => {
    render(<Repaso />);
    fireEvent.click(screen.getByRole("tab", { name: "Quizzes" }));
    const item = await screen.findByRole("button", { name: /Costos/ });
    expect(item.textContent).toContain("1 / 2");
    fireEvent.click(item);

    const g1 = await screen.findByRole("radiogroup", { name: /¿Qué es un costo fijo\?/ });
    const next = screen.getByRole("button", { name: "Siguiente" }) as HTMLButtonElement;
    expect(next.disabled).toBe(true);
    fireEvent.click(within(g1).getByLabelText("No cambia"));
    fireEvent.click(next);

    const g2 = screen.getByRole("radiogroup", { name: /¿Y uno variable\?/ });
    fireEvent.click(within(g2).getByLabelText("Ninguno"));
    fireEvent.click(screen.getByRole("button", { name: "Terminar" }));

    expect(await screen.findByText("1 de 2 correctas")).toBeTruthy();
    expect(h.api.createAttempt).toHaveBeenCalledWith("q1", expect.objectContaining({ answers: [0, 2], id: expect.any(String) }));
    expect(screen.getByText("Correcta: Cambia con el volumen")).toBeTruthy();
    expect(screen.getByText("Sube con la producción.")).toBeTruthy();
    expect(screen.getByText(/<script>alert\(1\)<\/script> el costo fijo no cambia/)).toBeTruthy();
    expect(document.querySelector("script")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Repetir" }));
    expect(screen.getByRole("radiogroup", { name: /¿Qué es un costo fijo\?/ })).toBeTruthy();
  });
});

describe("barra lateral", () => {
  it("el enlace «Repaso» muestra cuántas tarjetas vencen hoy", async () => {
    render(<Sidebar />);
    const link = screen.getByRole("link", { name: /Repaso/ });
    expect(link.getAttribute("href")).toBe("/app/repaso");
    await waitFor(() => expect(link.textContent).toContain("7"));
  });

  it("si el número falla, el enlace sigue ahí sin número", async () => {
    h.api.dueCount.mockRejectedValue(new Error("x"));
    render(<Sidebar />);
    await waitFor(() => expect(h.api.dueCount).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Repaso" })).toBeTruthy();
  });
});
