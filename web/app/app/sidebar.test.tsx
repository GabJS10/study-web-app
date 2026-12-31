// @vitest-environment jsdom
// Barra lateral plegable (mejoras del uso diario): botón, Ctrl+\ y estado recordado en localStorage. La API va simulada.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  api: { listSubjects: vi.fn(), listAllPages: vi.fn(), dueCount: vi.fn(), updateSubject: vi.fn() },
}));
vi.mock("@/lib/api-client", () => ({
  api: h.api,
  ApiRequestError: class extends Error {},
  FLASHCARDS_CHANGED: "estudio:flashcards-changed",
  PAGES_CHANGED: "estudio:pages-changed",
  notifyPagesChanged: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../sign-out-button", () => ({ SignOutButton: () => null }));

const { Sidebar } = await import("./sidebar");
const KEY = "estudio:barra:plegada";
const nav = () => screen.getByRole("navigation", { hidden: true });

beforeEach(() => {
  localStorage.clear();
  h.api.listSubjects.mockReset().mockResolvedValue({ items: [] });
  h.api.dueCount.mockResolvedValue({ count: 0 });
});
afterEach(cleanup);

describe("barra lateral plegable", () => {
  it("se pliega con el botón, deja el de mostrar con el foco y lo recuerda", async () => {
    render(<Sidebar />);
    fireEvent.click(await screen.findByRole("button", { name: "Ocultar barra lateral" }));
    expect(nav().hidden).toBe(true);
    const mostrar = screen.getByRole("button", { name: "Mostrar barra lateral" });
    expect(mostrar).toHaveProperty("ariaExpanded", "false");
    expect(document.activeElement).toBe(mostrar);
    expect(localStorage.getItem(KEY)).toBe("true");
    fireEvent.click(mostrar);
    expect(nav().hidden).toBe(false);
    expect(localStorage.getItem(KEY)).toBe("false");
  });

  it("el ancho solo se anima cuando el usuario la pliega o despliega, no al cargar lo guardado", async () => {
    localStorage.setItem(KEY, "true");
    render(<Sidebar />);
    await waitFor(() => expect(nav().hidden).toBe(true));
    expect(nav().dataset.anima).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar barra lateral" }));
    expect(nav().dataset.anima).toBe("true");
  });

  it("Ctrl+\\ la alterna, salvo escribiendo en un campo", async () => {
    render(
      <>
        <Sidebar />
        <input aria-label="campo" />
      </>,
    );
    await screen.findByRole("button", { name: "Ocultar barra lateral" });
    fireEvent.keyDown(window, { key: "\\", code: "Backslash", ctrlKey: true });
    expect(nav().hidden).toBe(true);
    fireEvent.keyDown(screen.getByLabelText("campo"), { key: "\\", code: "Backslash", ctrlKey: true });
    expect(nav().hidden).toBe(true);
  });

  it("en pantallas estrechas empieza plegada aunque se haya guardado desplegada (va encima del contenido)", async () => {
    localStorage.setItem(KEY, "false");
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(max-width: 767px)" }));
    try {
      render(<Sidebar />);
      expect(await screen.findByRole("button", { name: "Mostrar barra lateral" })).toBeTruthy();
      expect(nav().hidden).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("abre como quedó la última vez", async () => {
    localStorage.setItem(KEY, "true");
    render(<Sidebar />);
    expect(await screen.findByRole("button", { name: "Mostrar barra lateral" })).toBeTruthy();
    expect(nav().hidden).toBe(true);
  });
});

describe("color de la materia", () => {
  const materia = (color: string | null) => ({ items: [{ id: "m1", name: "Cálculo", color, icon: null, position: "a0" }] });
  const selector = () => screen.findByLabelText<HTMLInputElement>("Color de Cálculo");
  // El `input` llega con cada movimiento dentro del selector; el `change`, al terminar.
  const elegir = (el: HTMLInputElement, color: string) => {
    fireEvent.input(el, { target: { value: color } });
    expect(h.api.updateSubject).not.toHaveBeenCalled();
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  beforeEach(() => {
    h.api.updateSubject.mockReset();
    h.api.listAllPages.mockReset().mockResolvedValue({ items: [] });
    h.api.listSubjects.mockResolvedValue(materia(null));
  });

  it("guarda una sola vez, al terminar de elegir", async () => {
    render(<Sidebar />);
    const el = await selector();
    h.api.updateSubject.mockResolvedValue({});
    h.api.listSubjects.mockResolvedValue(materia("#ff8800"));
    elegir(el, "#ff8800");
    expect(h.api.updateSubject).toHaveBeenCalledExactlyOnceWith("m1", { color: "#ff8800" });
    await waitFor(() => expect(h.api.listSubjects).toHaveBeenCalledTimes(2));
    expect(el.value).toBe("#ff8800");
  });

  it("si no se guarda, avisa y vuelve al color de antes", async () => {
    h.api.listSubjects.mockResolvedValue(materia("#112233"));
    render(<Sidebar />);
    const el = await selector();
    h.api.updateSubject.mockRejectedValue(new Error("Sin conexión"));
    elegir(el, "#ff8800");
    await waitFor(() => expect(el.value).toBe("#112233"));
    expect((await screen.findByRole("alert")).textContent).toBe("Sin conexión");
  });

  it("si el primer cambio falla después de guardar el segundo, se queda el segundo", async () => {
    h.api.listSubjects.mockResolvedValue(materia("#112233"));
    render(<Sidebar />);
    const el = await selector();
    let fallar!: (e: Error) => void;
    h.api.updateSubject.mockReturnValueOnce(new Promise((_, no) => (fallar = no))).mockResolvedValue({});
    elegir(el, "#445566");
    h.api.listSubjects.mockResolvedValue(materia("#778899"));
    fireEvent.input(el, { target: { value: "#778899" } });
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await waitFor(() => expect(h.api.listSubjects).toHaveBeenCalledTimes(2));
    fallar(new Error("Sin conexión"));
    expect((await screen.findByRole("alert")).textContent).toBe("Sin conexión");
    expect(el.value).toBe("#778899");
  });

  it("lo publica para las demás pantallas, y gris si no hay", async () => {
    const publicado = () => document.documentElement.style.getPropertyValue("--materia-m1");
    render(<Sidebar />);
    await waitFor(() => expect(publicado()).toBe("#857e72"));
    h.api.listSubjects.mockResolvedValue(materia("#ff8800"));
    window.dispatchEvent(new Event("estudio:pages-changed"));
    await waitFor(() => expect(publicado()).toBe("#ff8800"));
  });

  it("una recarga vieja que termina tarde no trae de vuelta el color anterior", async () => {
    render(<Sidebar />);
    const el = await selector();
    let vieja!: (x: { items: [] }) => void;
    h.api.listSubjects.mockResolvedValue(materia("#445566"));
    h.api.listAllPages.mockReturnValueOnce(new Promise((r) => (vieja = r)));
    window.dispatchEvent(new Event("estudio:pages-changed"));
    await waitFor(() => expect(h.api.listAllPages).toHaveBeenCalledTimes(2));
    h.api.listSubjects.mockResolvedValue(materia("#778899"));
    window.dispatchEvent(new Event("estudio:pages-changed"));
    await waitFor(() => expect(el.value).toBe("#778899"));
    await act(async () => vieja({ items: [] }));
    expect(el.value).toBe("#778899");
  });

  it("si fallan las páginas al recargar, el color nuevo se ve igual", async () => {
    render(<Sidebar />);
    const el = await selector();
    h.api.listSubjects.mockResolvedValue(materia("#445566"));
    h.api.listAllPages.mockRejectedValue(new Error("Sin conexión"));
    window.dispatchEvent(new Event("estudio:pages-changed"));
    expect((await screen.findByRole("alert")).textContent).toBe("Sin conexión");
    expect(el.value).toBe("#445566");
    expect(document.documentElement.style.getPropertyValue("--materia-m1")).toBe("#445566");
  });

  it("una materia no se ve hasta tener sus páginas", async () => {
    let llegan!: (x: { items: [] }) => void;
    h.api.listSubjects.mockResolvedValue(materia("#123456"));
    h.api.listAllPages.mockReturnValue(new Promise((r) => (llegan = r)));
    render(<Sidebar />);
    await waitFor(() => expect(h.api.listAllPages).toHaveBeenCalled());
    expect(screen.queryByLabelText("Color de Cálculo")).toBeNull();
    // Su color sí: Hoy y Agenda lo usan aunque las páginas fallen.
    expect(document.documentElement.style.getPropertyValue("--materia-m1")).toBe("#123456");
    await act(async () => llegan({ items: [] }));
    expect(await selector()).toBeTruthy();
  });

  it("con el foco en el selector, Ctrl+\\ sigue plegando la barra", async () => {
    render(<Sidebar />);
    fireEvent.keyDown(await selector(), { key: "\\", code: "Backslash", ctrlKey: true });
    expect(nav().hidden).toBe(true);
  });
});

describe("páginas agrupadas", () => {
  it("una página con subpáginas se contrae y se expande; una sin subpáginas no tiene botón", async () => {
    const pg = (id: string, title: string, parent: string | null, position: string) => ({ id, subject_id: "m1", parent_page_id: parent, title, icon: null, position, updated_at: "" });
    h.api.listSubjects.mockResolvedValue({ items: [{ id: "m1", name: "Retórica", color: null, icon: null, position: "a0" }] });
    h.api.listAllPages.mockReset().mockResolvedValue({ items: [pg("p1", "Libro 1", null, "a0"), pg("p2", "Capitulo 1", "p1", "a0")] });
    render(<Sidebar />);
    const boton = await screen.findByRole("button", { name: "Contraer Libro 1" });
    expect(screen.getByText("Capitulo 1")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Contraer Capitulo 1|Expandir Capitulo 1/ })).toBeNull();
    fireEvent.click(boton);
    expect(screen.queryByText("Capitulo 1")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Expandir Libro 1" }));
    expect(screen.getByText("Capitulo 1")).toBeTruthy();
  });
});
