// @vitest-environment jsdom
// Recordar: tarjetas que vencen hoy y quizzes. La API va simulada.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Activity } from "react";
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
  notify: vi.fn(),
  search: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => h.search,
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/app/recordar",
}));
vi.mock("@/lib/api-client", () => ({
  api: h.api,
  ApiRequestError: class extends Error {},
  notifyPagesChanged: () => {},
  PAGES_CHANGED: "x",
  LIBRARY_CHANGED: "estudio:library-changed",
  notifyLibraryChanged: vi.fn(),
  FLASHCARDS_CHANGED: "estudio:flashcards-changed",
  notifyFlashcardsChanged: h.notify,
}));
vi.mock("../../sign-out-button", () => ({ SignOutButton: () => null }));

const { Recordar } = await import("./recordar");
const { Sidebar } = await import("../sidebar");

const S = "0193f0aa-0000-7000-8000-0000000000a1";
const card = (id: string, front: string, extra: Partial<Flashcard> = {}): Flashcard => ({
  id,
  subject_id: S,
  front,
  back: `Respuesta de ${front}`,
  highlight_id: null,
  page_id: null,
  source: null,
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
  h.notify.mockReset();
  h.search = new URLSearchParams();
  h.api.listSubjects.mockResolvedValue({ items: [{ id: S, name: "Costos I" }] });
  h.api.listPages.mockResolvedValue({ items: [] });
  h.api.listFlashcards.mockResolvedValue({
    items: [card("c1", "Primera", { highlight_id: "h1", source: { title: "Contabilidad", page: 12 } }), card("c2", "Segunda", { page_id: "p1", source_trashed: true })],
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

describe("recordar: tarjetas", () => {
  it("con teclado: espacio muestra la respuesta y 1–4 califican; al final, «Nada más por hoy»", async () => {
    render(<Recordar />);
    expect(await screen.findByText("Primera")).toBeTruthy();
    expect(h.api.listFlashcards).toHaveBeenCalledWith(expect.objectContaining({ due: "today", tz: expect.any(String) }));
    expect(screen.queryByText("Respuesta de Primera")).toBeNull();
    expect(screen.getByRole("link", { name: "Contabilidad, p. 12" }).getAttribute("href")).toBe("/app/go/highlight/h1");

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
    render(<Recordar />);
    await screen.findByText("Primera");
    fireEvent.change(await screen.findByLabelText("Sala"), { target: { value: S } });
    await waitFor(() => expect(h.api.listFlashcards).toHaveBeenLastCalledWith(expect.objectContaining({ subject_id: S })));
  });

  it("con ?subject_id= abre ya filtrado por esa materia (enlace «Empezar» de Hoy)", async () => {
    h.search = new URLSearchParams({ subject_id: S });
    render(<Recordar />);
    await screen.findByText("Primera");
    expect(h.api.listFlashcards).toHaveBeenCalledWith(expect.objectContaining({ subject_id: S }));
    expect(h.api.listFlashcards).not.toHaveBeenCalledWith(expect.not.objectContaining({ subject_id: S }));
    expect(((await screen.findByLabelText("Sala")) as HTMLSelectElement).value).toBe(S);
  });

  it("«Empezar» con la misma URL vuelve a filtrar aunque se haya cambiado a «Todas» (Activity conserva el estado)", async () => {
    h.search = new URLSearchParams({ subject_id: S });
    const { rerender } = render(
      <Activity mode="visible">
        <Recordar />
      </Activity>,
    );
    const sel = (await screen.findByLabelText("Sala")) as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: "" } });
    expect(sel.value).toBe("");
    rerender(
      <Activity mode="hidden">
        <Recordar />
      </Activity>,
    );
    rerender(
      <Activity mode="visible">
        <Recordar />
      </Activity>,
    );
    await waitFor(() => expect(((screen.getByLabelText("Sala")) as HTMLSelectElement).value).toBe(S));
  });

  it.each([["no es un UUID", "foo"], ["materia ajena o borrada", "0193f0aa-0000-7000-8000-0000000000ff"]])(
    "?subject_id= inválido (%s) cae a «Todas»",
    async (_, bad) => {
      h.search = new URLSearchParams({ subject_id: bad });
      render(<Recordar />);
      await waitFor(() => expect(h.api.listFlashcards).toHaveBeenLastCalledWith(expect.not.objectContaining({ subject_id: expect.anything() })));
      expect(((await screen.findByLabelText("Sala")) as HTMLSelectElement).value).toBe("");
      expect(h.api.listFlashcards).not.toHaveBeenCalledWith(expect.objectContaining({ subject_id: "foo" }));
    },
  );

  it("?subject_id= en mayúsculas filtra igual por esa materia", async () => {
    h.search = new URLSearchParams({ subject_id: S.toUpperCase() });
    render(<Recordar />);
    await waitFor(() => expect(((screen.getByLabelText("Sala")) as HTMLSelectElement).value).toBe(S));
    expect(h.api.listFlashcards).toHaveBeenLastCalledWith(expect.objectContaining({ subject_id: S }));
  });

  it("si no cargan las materias, repasa sin filtro aunque ?subject_id= sea un UUID", async () => {
    h.api.listSubjects.mockRejectedValue(new Error("sin red"));
    h.search = new URLSearchParams({ subject_id: S });
    render(<Recordar />);
    await waitFor(() => expect(h.api.listFlashcards).toHaveBeenLastCalledWith(expect.not.objectContaining({ subject_id: expect.anything() })));
  });

  it("un error al cargar se puede reintentar", async () => {
    h.api.listFlashcards.mockRejectedValueOnce(new Error("Sin conexión con el servidor."));
    render(<Recordar />);
    expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Primera")).toBeTruthy();
  });

  it("un error al calificar deja la tarjeta para volver a intentarlo", async () => {
    h.api.reviewFlashcard.mockRejectedValueOnce(new Error("Falló"));
    render(<Recordar />);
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

describe("recordar: revisión de la interfaz", () => {
  it("al volver a la ruta (Activity) empieza de nuevo: primera página sin repetir tarjetas y contadores en cero", async () => {
    h.api.listFlashcards
      .mockResolvedValueOnce({ items: [card("c1", "Primera")], next_cursor: "k" })
      .mockResolvedValueOnce({ items: [card("c2", "Segunda")], next_cursor: null })
      .mockResolvedValue({ items: [card("c2", "Segunda"), card("c3", "Tercera")], next_cursor: null });
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Recordar />
      </Activity>
    );
    const r = render(ui("visible"));
    await screen.findByText("Primera");
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "3" });
    expect(await screen.findByText("Segunda")).toBeTruthy();
    r.rerender(ui("hidden"));
    r.rerender(ui("visible"));
    expect(await screen.findByText("Tarjeta 1 de 2")).toBeTruthy();
    expect(screen.getByText("Segunda")).toBeTruthy();
    expect(h.api.listFlashcards).toHaveBeenLastCalledWith(expect.not.objectContaining({ cursor: expect.anything() }));
    expect(screen.queryByText("Respuesta de Segunda")).toBeNull();
  });

  it("calificar de nuevo tras un fallo (con la tecla o «Reintentar») usa el mismo id de repaso", async () => {
    h.api.reviewFlashcard.mockRejectedValueOnce(new Error("Falló")).mockRejectedValueOnce(new Error("Falló"));
    render(<Recordar />);
    await screen.findByText("Primera");
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "4" });
    await screen.findByRole("alert");
    fireEvent.keyDown(window, { key: "3" });
    await waitFor(() => expect(h.api.reviewFlashcard).toHaveBeenCalledTimes(2));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Segunda")).toBeTruthy();
    const ids = h.api.reviewFlashcard.mock.calls.map((c) => c[1].id);
    expect(new Set(ids).size).toBe(1);
    expect(h.notify).toHaveBeenCalledTimes(1); // la barra lateral vuelve a contar
  });

  it("«Reintentar» manda la misma hora: si el primer envío sí se guardó, el servidor lo reconoce", async () => {
    h.api.reviewFlashcard.mockRejectedValueOnce(new Error("Falló"));
    render(<Recordar />);
    await screen.findByText("Primera");
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "3" });
    await screen.findByRole("alert");
    await new Promise((r) => setTimeout(r, 5));
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Segunda")).toBeTruthy();
    const [a, b] = h.api.reviewFlashcard.mock.calls.map((c) => c[1]);
    expect(b).toEqual(a);
  });

  it("si el servidor dice que ese repaso ya existe (otra nota tras un fallo), la tarjeta ya quedó calificada y se pasa a la siguiente", async () => {
    h.api.reviewFlashcard.mockRejectedValueOnce(new Error("Falló")).mockRejectedValueOnce(Object.assign(new Error("Ese ID ya existe con otros datos."), { code: "id_conflict" }));
    render(<Recordar />);
    await screen.findByText("Primera");
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "4" });
    await screen.findByRole("alert");
    fireEvent.keyDown(window, { key: "3" });
    expect(await screen.findByText("Segunda")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("espacio sobre un botón o enlace es del botón; tras calificar el foco va a «Mostrar respuesta» y al final al mensaje", async () => {
    render(<Recordar />);
    await screen.findByText("Primera");
    const link = screen.getByRole("link", { name: "Contabilidad, p. 12" });
    fireEvent.keyDown(link, { key: " " });
    expect(screen.queryByText("Respuesta de Primera")).toBeNull();
    fireEvent.keyDown(screen.getByRole("button", { name: /Mostrar respuesta/ }), { key: " " });
    expect(screen.queryByText("Respuesta de Primera")).toBeNull();
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "3" });
    await screen.findByText("Segunda");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Mostrar respuesta/ })));
    fireEvent.click(screen.getByRole("button", { name: /Mostrar respuesta/ }));
    fireEvent.click(screen.getByRole("button", { name: "Bien (3)" }));
    const fin = await screen.findByText(/Nada más por hoy/);
    await waitFor(() => expect(document.activeElement).toBe(fin));
  });

  it("terminar un quiz de nuevo tras un fallo usa el mismo id de intento; «Repetir» usa otro", async () => {
    h.api.createAttempt.mockRejectedValueOnce(new Error("Falló"));
    render(<Recordar />);
    fireEvent.click(await screen.findByRole("button", { name: /Costos/ }));
    fireEvent.click(within(await screen.findByRole("radiogroup", { name: /costo fijo/ })).getByLabelText("No cambia"));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: /variable/ })).getByLabelText("Ninguno"));
    fireEvent.click(screen.getByRole("button", { name: "Terminar" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Terminar" }));
    await screen.findByText("1 de 2 correctas");
    const [a, b] = h.api.createAttempt.mock.calls.map((c) => c[1].id);
    expect(b).toBe(a);
    fireEvent.click(screen.getByRole("button", { name: "Repetir" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: /costo fijo/ })).getByLabelText("No cambia"));
    fireEvent.click(screen.getByRole("button", { name: "Siguiente" }));
    fireEvent.click(within(screen.getByRole("radiogroup", { name: /variable/ })).getByLabelText("Ninguno"));
    fireEvent.click(screen.getByRole("button", { name: "Terminar" }));
    await waitFor(() => expect(h.api.createAttempt).toHaveBeenCalledTimes(3));
    expect(h.api.createAttempt.mock.calls[2][1].id).not.toBe(a);
  });
});

describe("recordar: quizzes", () => {
  it("se responde una pregunta por pantalla y al final muestra el puntaje con la cita como texto", async () => {
    render(<Recordar />);
    const item = await screen.findByRole("button", { name: /Costos/ });
    expect(item.textContent).toContain("Último intento: 1 de 2");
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

describe("recordar: quizzes guardados", () => {
  it("sin ninguno no se nombran; con un quiz abierto las teclas no califican la tarjeta", async () => {
    h.api.listQuizzes.mockResolvedValueOnce({ items: [] });
    const { unmount } = render(<Recordar />);
    await screen.findByText("Primera");
    expect(screen.queryByText(/quiz/i)).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
    unmount();

    render(<Recordar />);
    await screen.findByText("Primera");
    fireEvent.keyDown(window, { key: " " });
    fireEvent.click(await screen.findByRole("button", { name: /Costos/ }));
    await screen.findByRole("radiogroup");
    fireEvent.keyDown(window, { key: "3" });
    expect(h.api.reviewFlashcard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Salir" }));
    await screen.findByText("Primera");
  });

  it("una tarjeta de un cuaderno muestra su título y enlaza a él", async () => {
    h.api.listFlashcards.mockResolvedValue({ items: [card("c3", "Tercera", { page_id: "p9", source: { title: "", page: null } })], next_cursor: null });
    render(<Recordar />);
    expect((await screen.findByRole("link", { name: "Sin título" })).getAttribute("href")).toBe("/app/p/p9");
  });
});

describe("barra lateral", () => {
  it("el enlace «Recordar» muestra cuántas tarjetas vencen hoy", async () => {
    render(<Sidebar />);
    const link = screen.getByRole("link", { name: /Recordar/ });
    expect(link.getAttribute("href")).toBe("/app/recordar");
    await waitFor(() => expect(link.textContent).toContain("7"));
  });

  it("al guardar o repasar tarjetas vuelve a contar, y solo vale la respuesta más nueva", async () => {
    let vieja!: (v: unknown) => void;
    h.api.dueCount
      .mockResolvedValueOnce({ count: 7, by_subject: [] })
      .mockReturnValueOnce(new Promise((r) => (vieja = r)))
      .mockResolvedValueOnce({ count: 3, by_subject: [] });
    render(<Sidebar />);
    const link = screen.getByRole("link", { name: /Recordar/ });
    await waitFor(() => expect(link.textContent).toContain("7"));
    act(() => void window.dispatchEvent(new Event("estudio:flashcards-changed")));
    act(() => void window.dispatchEvent(new Event("estudio:flashcards-changed")));
    await waitFor(() => expect(link.textContent).toContain("3"));
    await act(async () => vieja({ count: 9, by_subject: [] }));
    expect(link.textContent).toContain("3");
  });

  it("si el número falla, el enlace sigue ahí sin número", async () => {
    h.api.dueCount.mockRejectedValue(new Error("x"));
    render(<Sidebar />);
    await waitFor(() => expect(h.api.dueCount).toHaveBeenCalled());
    expect(screen.getByRole("link", { name: "Recordar" })).toBeTruthy();
  });
});
