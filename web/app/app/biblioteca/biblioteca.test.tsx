// @vitest-environment jsdom
// Biblioteca (docs/plan-lectores.md, fase 3): Inicio, los filtros, el menú de un libro y la Sala. La API va simulada.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reading } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  q: "",
  api: { listReadings: vi.fn(), listSubjects: vi.fn(), listHighlights: vi.fn(), today: vi.fn(), getReading: vi.fn(), updateReading: vi.fn(), updateSubject: vi.fn() },
}));
vi.mock("@/lib/api-client", () => ({
  api: h.api,
  LIBRARY_CHANGED: "biblioteca",
  notifyLibraryChanged: () => window.dispatchEvent(new Event("biblioteca")),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams(h.q) }));
const { metaDe } = await import("./datos");
const { Inicio } = await import("./inicio");
const { TodosLosLibros } = await import("./estante");
const { Sala } = await import("./sala");

const libro = (id: string, x: Partial<Reading> = {}): Reading => ({
  id, subject_ids: [], document_id: `d-${id}`, title: id, author: null, total_pages: 100, pages_read: 0, page_offset: 0, status: "to_read", favorite: false,
  target_date: null, last_read_at: null, cover_url: null, cover_color: null, position: "a0", created_at: "2026-01-01", updated_at: "", ...x,
});
const con = (...libros: Reading[]) => h.api.listReadings.mockResolvedValue({ items: libros });
const titulos = () => screen.getAllByRole("article").map((a) => within(a).getByRole("button", { name: /^Favorito/ }).getAttribute("aria-label")!.slice(10));

beforeEach(() => {
  h.q = "";
  h.api.listSubjects.mockResolvedValue({ items: [{ id: "s1", name: "Novela", color: "#112233", icon: null, position: "a0" }] });
  h.api.listHighlights.mockResolvedValue({ items: [] });
  h.api.today.mockResolvedValue({ pages_today: 12, streak: { days: 3 } });
  h.api.updateReading.mockReset().mockResolvedValue({});
  h.api.updateSubject.mockReset().mockResolvedValue({});
});
afterEach(cleanup);

describe("metaDe", () => {
  const con = (x: Partial<Reading>) => metaDe(libro("L", { status: "reading", target_date: "2026-03-12", pages_read: 40, ...x }), "2026-03-02")?.replace(/12 mar.*/, "FECHA");
  it.each([
    [{}, "6 páginas al día para terminarlo antes del FECHA"], // 60 páginas en 10 días
    [{ pages_read: 39 }, "7 páginas al día para terminarlo antes del FECHA"],
    [{ pages_read: 95 }, "1 página al día para terminarlo antes del FECHA"],
    [{ total_pages: null }, "Terminarlo antes del FECHA"],
    [{ target_date: null }, undefined],
    [{ status: "done" as const }, undefined],
    [{ pages_read: 100 }, undefined],
  ])("%o → %s", (x, texto) => expect(con(x)).toBe(texto));
  it("el mismo día quedan todas para hoy; pasada la fecha, solo la fecha", () => {
    const l = libro("L", { status: "reading", target_date: "2026-03-12", pages_read: 40 });
    expect(metaDe(l, "2026-03-12")).toMatch(/^60 páginas al día/);
    expect(metaDe(l, "2026-03-13")).toMatch(/^Terminarlo antes del 12 mar/);
  });
});

describe("Inicio", () => {
  it("sigue con el último leído y su subrayado más reciente; los demás en curso van aparte", async () => {
    con(libro("Viejo", { status: "reading", last_read_at: "2026-02-01" }), libro("Actual", { status: "reading", last_read_at: "2026-03-01", pages_read: 25 }), libro("Pendiente"));
    h.api.listHighlights.mockResolvedValue({ items: [{ id: "h1", created_at: "1", text: "antes", page_number: 1, color: "blue" }, { id: "h2", created_at: "2", text: "después", page_number: 9, color: "red" }] });
    render(<Inicio />);
    const seguir = within(await screen.findByRole("region", { name: "Seguir leyendo" }));
    expect(seguir.getByRole("heading", { name: "Actual" })).toBeTruthy();
    expect(seguir.getByText("Página 25 de 100")).toBeTruthy();
    expect(seguir.getByRole("link", { name: "Seguir leyendo" }).getAttribute("href")).toBe("/app/d/d-Actual");
    expect((await seguir.findByRole("link", { name: /después/ })).getAttribute("href")).toBe("/app/d/d-Actual?h=h2");
    expect(h.api.listHighlights).toHaveBeenCalledWith("d-Actual");
    expect(within(screen.getByRole("region", { name: "También en curso" })).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/app/d/d-Viejo"]);
    expect(await screen.findByText("12 páginas leídas hoy, 3 días seguidos")).toBeTruthy();
  });

  it("las páginas de hoy se actualizan cuando cambia un libro", async () => {
    con(libro("Uno"));
    render(<Inicio />);
    await screen.findByText(/^12 páginas leídas hoy/);
    h.api.today.mockResolvedValue({ pages_today: 20, streak: { days: 0 } });
    act(() => void window.dispatchEvent(new Event("biblioteca")));
    expect(await screen.findByText("20 páginas leídas hoy")).toBeTruthy();
  });

  it("sin libros ofrece añadir el primero", async () => {
    con();
    render(<Inicio />);
    const abrir = vi.fn();
    window.addEventListener("estudio:anadir", abrir, { once: true });
    fireEvent.click(await screen.findByRole("button", { name: "Añadir un libro" }));
    expect(abrir).toHaveBeenCalledOnce();
  });

  it("si la biblioteca no carga, avisa y deja reintentar", async () => {
    h.api.listReadings.mockRejectedValueOnce(new Error("Sin conexión"));
    render(<Inicio />);
    expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
    con(libro("Uno"));
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("article")).toBeTruthy();
  });
});

describe("listas de libros", () => {
  it("filtra y ordena con lo que dice la URL; un valor raro no rompe nada", async () => {
    con(libro("B", { status: "done" }), libro("A", { status: "done" }), libro("C"));
    h.q = "estado=done&orden=titulo";
    render(<TodosLosLibros />);
    await screen.findAllByRole("article");
    expect(titulos()).toEqual(["A", "B"]);
    cleanup();
    h.q = "estado=x&orden=constructor";
    render(<TodosLosLibros />);
    await waitFor(() => expect(titulos()).toHaveLength(3));
  });

  it("«Últimos leídos» pone lo leído antes que lo recién añadido sin abrir", async () => {
    con(libro("Nuevo", { created_at: "2026-05-01" }), libro("Leído", { last_read_at: "2026-02-01" }), libro("Viejo"));
    render(<TodosLosLibros />);
    await screen.findAllByRole("article");
    expect(titulos()).toEqual(["Leído", "Nuevo", "Viejo"]);
  });

  it("Favoritos muestra solo los marcados, y quitar la marca lo saca", async () => {
    con(libro("Sí", { favorite: true }), libro("No"));
    render(<TodosLosLibros favoritos />);
    await screen.findByRole("article");
    expect(titulos()).toEqual(["Sí"]);
    con(libro("Sí"), libro("No"));
    fireEvent.click(screen.getByRole("button", { name: "Favorito: Sí" }));
    expect(h.api.updateReading).toHaveBeenCalledWith("Sí", { favorite: false });
    await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
  });
});

describe("menú de un libro", () => {
  const abrir = async (titulo: string) => {
    const boton = await screen.findByRole("button", { name: `Opciones de ${titulo}` });
    const menu = document.getElementById(boton.getAttribute("popovertarget")!)!;
    await act(async () => void menu.dispatchEvent(Object.assign(new Event("toggle"), { newState: "open" })));
    return within(menu);
  };

  it("marcar dos Salas seguidas guarda las dos, sin sacarlo de las otras", async () => {
    h.api.listSubjects.mockResolvedValue({ items: ["s1", "s2"].map((id) => ({ id, name: id, color: null, icon: null, position: id })) });
    let salas = ["s0"];
    h.api.getReading.mockImplementation(async () => ({ subject_ids: salas }));
    h.api.updateReading.mockImplementation(async (_: string, b: { subject_ids: string[] }) => void (salas = b.subject_ids));
    con(libro("L", { subject_ids: ["s0"] }));
    render(<TodosLosLibros />);
    const menu = await abrir("L");
    fireEvent.click(menu.getByLabelText("s1"));
    fireEvent.click(menu.getByLabelText("s2"));
    await waitFor(() => expect(salas).toEqual(["s0", "s1", "s2"]));
  });

  it("si no se pudo guardar la Sala, avisa y la casilla vuelve a como estaba", async () => {
    h.api.getReading.mockRejectedValue(new Error("Sin conexión"));
    con(libro("L"));
    render(<TodosLosLibros />);
    const casilla = (await abrir("L")).getByLabelText<HTMLInputElement>("Novela");
    fireEvent.click(casilla);
    expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
    expect(casilla.checked).toBe(false);
  });

  it("en papel guarda la página actual y, si estaba sin empezar, pasa a leyendo; con PDF no se pregunta", async () => {
    con(libro("Papel", { document_id: null }), libro("Digital"));
    render(<TodosLosLibros />);
    const menu = await abrir("Papel");
    fireEvent.change(menu.getByLabelText("Página"), { target: { value: "30" } });
    fireEvent.click(menu.getByText("Guardar"));
    expect(h.api.updateReading).toHaveBeenCalledWith("Papel", { pages_read: 30, status: "reading" });
    expect((await abrir("Digital")).queryByLabelText("Página")).toBeNull();
  });
});

describe("Sala", () => {
  it("muestra solo sus libros", async () => {
    con(libro("Dentro", { subject_ids: ["s1"] }), libro("Fuera"));
    render(<Sala id="s1" />);
    expect(await screen.findByRole("heading", { name: "Novela" })).toBeTruthy();
    expect(titulos()).toEqual(["Dentro"]);
  });

  it("una que no existe lo dice", async () => {
    con();
    render(<Sala id="otra" />);
    expect(await screen.findByRole("heading", { name: "Esta Sala no existe" })).toBeTruthy();
  });

  const selector = async () => {
    const el = await screen.findByLabelText<HTMLInputElement>("Color de Novela");
    await act(() => new Promise((r) => setTimeout(r))); // aparece un instante antes de que React conecte su `change`
    return el;
  };
  // El `input` llega con cada movimiento dentro del selector; el `change`, al terminar.
  const elegir = (el: HTMLInputElement, color: string) => {
    fireEvent.input(el, { target: { value: color } });
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };

  it("el color se guarda una vez, al terminar; si falla, avisa y vuelve al de antes", async () => {
    con();
    render(<Sala id="s1" />);
    const el = await selector();
    fireEvent.input(el, { target: { value: "#ff8800" } });
    expect(h.api.updateSubject).not.toHaveBeenCalled();
    h.api.updateSubject.mockRejectedValueOnce(new Error("Sin conexión"));
    elegir(el, "#ff8800");
    expect(h.api.updateSubject).toHaveBeenCalledExactlyOnceWith("s1", { color: "#ff8800" });
    expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
    expect(el.value).toBe("#112233");
  });

  it("si el primer cambio de color falla después de guardar el segundo, se queda el segundo", async () => {
    con();
    render(<Sala id="s1" />);
    const el = await selector();
    let fallar!: (e: Error) => void;
    h.api.updateSubject.mockReturnValueOnce(new Promise((_, no) => (fallar = no)));
    elegir(el, "#445566");
    h.api.listSubjects.mockResolvedValue({ items: [{ id: "s1", name: "Novela", color: "#778899", icon: null, position: "a0" }] });
    elegir(el, "#778899");
    await waitFor(() => expect(el.defaultValue).toBe("#778899"));
    await act(async () => fallar(new Error("Sin conexión")));
    expect(el.value).toBe("#778899");
  });
});
