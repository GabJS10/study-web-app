// @vitest-environment jsdom
// Barra lateral plegable (mejoras del uso diario): botón, Ctrl+\ y estado recordado en localStorage. La API va simulada.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  api: { listSubjects: vi.fn(), listPages: vi.fn(), dueCount: vi.fn() },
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
  h.api.listSubjects.mockResolvedValue({ items: [] });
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
