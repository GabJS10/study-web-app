// @vitest-environment jsdom
// Barra lateral plegable (mejoras del uso diario): botón, Ctrl+\ y estado recordado en localStorage. La API va simulada.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  pathname: "/app",
  api: { listSubjects: vi.fn(), dueCount: vi.fn(), getReading: vi.fn(), updateReading: vi.fn() },
}));
vi.mock("@/lib/api-client", () => ({
  api: h.api,
  ApiRequestError: class extends Error {},
  FLASHCARDS_CHANGED: "estudio:flashcards-changed",
  LIBRARY_CHANGED: "estudio:library-changed",
  notifyLibraryChanged: vi.fn(),
}));
vi.mock("next/navigation", () => ({ usePathname: () => h.pathname, useRouter: () => ({ push: vi.fn() }) }));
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

  it("en el lector no se ve ni la barra ni su riel, y Ctrl+\\ no cambia lo guardado", async () => {
    localStorage.setItem(KEY, "false");
    h.pathname = "/app/d/0193f0aa-0000-7000-8000-0000000000d1";
    render(<Sidebar />);
    await act(async () => void fireEvent.keyDown(window, { key: "\\", ctrlKey: true }));
    expect(nav().hidden).toBe(true);
    expect(screen.queryByRole("button", { name: "Mostrar barra lateral" })).toBeNull();
    expect(localStorage.getItem(KEY)).toBe("false");
    h.pathname = "/app";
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

describe("Salas", () => {
  const sala = (color: string | null) => ({ items: [{ id: "m1", name: "Cálculo", color, icon: null, position: "a0" }] });
  const publicado = () => document.documentElement.style.getPropertyValue("--materia-m1");

  it("enlaza a cada una y publica su color para las demás pantallas (gris si no hay)", async () => {
    h.api.listSubjects.mockResolvedValue(sala(null));
    render(<Sidebar />);
    expect((await screen.findByRole("link", { name: "Cálculo" })).getAttribute("href")).toBe("/app/s/m1");
    expect(publicado()).toBe("#857e72");
    h.api.listSubjects.mockResolvedValue(sala("#ff8800"));
    window.dispatchEvent(new Event("estudio:library-changed"));
    await waitFor(() => expect(publicado()).toBe("#ff8800"));
  });

  it("una recarga vieja que termina tarde no trae de vuelta el color anterior", async () => {
    let vieja!: (x: unknown) => void;
    h.api.listSubjects.mockReturnValueOnce(new Promise((r) => (vieja = r))).mockResolvedValue(sala("#778899"));
    render(<Sidebar />);
    window.dispatchEvent(new Event("estudio:library-changed"));
    await waitFor(() => expect(publicado()).toBe("#778899"));
    await act(async () => vieja(sala("#445566")));
    expect(publicado()).toBe("#778899");
  });

  it("soltar un libro en una Sala lo añade sin sacarlo de las que ya tenía", async () => {
    h.api.listSubjects.mockResolvedValue(sala(null));
    h.api.getReading.mockResolvedValue({ subject_ids: ["otra"] });
    h.api.updateReading.mockResolvedValue({});
    render(<Sidebar />);
    fireEvent.drop(await screen.findByRole("link", { name: "Cálculo" }), { dataTransfer: { getData: (t: string) => (t === "application/x-atril-libro" ? "l1" : "") } });
    await waitFor(() => expect(h.api.updateReading).toHaveBeenCalledExactlyOnceWith("l1", { subject_ids: ["otra", "m1"] }));
  });
});
