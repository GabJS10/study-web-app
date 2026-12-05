// @vitest-environment jsdom
// Búsqueda (fase 5b): la API va simulada; se prueba la pantalla y el atajo Ctrl+K.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResult } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  api: { search: vi.fn(), listSubjects: vi.fn(), listPages: vi.fn() },
  search: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => h.search,
  useRouter: () => ({ replace: h.replace, push: h.push }),
  usePathname: () => "/app",
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: class extends Error {}, notifyPagesChanged: () => {}, PAGES_CHANGED: "x" }));
vi.mock("../../sign-out-button", () => ({ SignOutButton: () => null }));

const { Buscar } = await import("./buscar");
const { Sidebar } = await import("../sidebar");

const S = "0193f0aa-0000-7000-8000-0000000000a1";
const R: SearchResult[] = [
  { type: "page", id: "p1", title: "Costos", snippet: "el \u0001costo\u0002 fijo", subject_id: S, score: 1 },
  { type: "note", id: "n1", title: "Repasar", snippet: "<script>alert(1)</script> \u0001costo\u0002", subject_id: S, document_id: "d1", score: 0.5 },
  { type: "highlight", id: "h1", title: "Libro · p. 3", snippet: "\u0001costos\u0002 variables", subject_id: S, document_id: "d1", page_number: 3, score: 0.4 },
  { type: "document", id: "d1", title: "Libro", snippet: "sobre \u0001costo\u0002", subject_id: S, document_id: "d1", page_number: 12, score: 0.3 },
];

beforeEach(() => {
  h.search = new URLSearchParams();
  h.replace.mockReset();
  h.push.mockReset();
  h.api.search.mockReset().mockResolvedValue({ items: R });
  h.api.listSubjects.mockResolvedValue({ items: [{ id: S, name: "Costos I" }] });
  h.api.listPages.mockResolvedValue({ items: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("búsqueda", () => {
  it("escribir rápido hace una sola llamada, 300 ms después, y deja q en la URL", async () => {
    vi.useFakeTimers();
    render(<Buscar />);
    const campo = screen.getByLabelText("Buscar");
    expect(document.activeElement).toBe(campo);
    expect(screen.getByText("Escribe para buscar.")).toBeTruthy();
    for (const q of ["c", "co", "cos", "costo"]) {
      fireEvent.change(campo, { target: { value: q } });
      await act(async () => vi.advanceTimersByTime(100));
    }
    expect(h.api.search).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(300));
    expect(h.api.search).toHaveBeenCalledTimes(1);
    expect(h.api.search).toHaveBeenCalledWith("costo", {});
    expect(h.replace).toHaveBeenLastCalledWith("/app/buscar?q=costo", { scroll: false });
  });

  it("al volver restaura q y la materia de la URL y busca", async () => {
    h.search = new URLSearchParams(`q=costo&materia=${S}`);
    render(<Buscar />);
    expect((screen.getByLabelText("Buscar") as HTMLInputElement).value).toBe("costo");
    await screen.findByRole("link", { name: /Costos/ });
    expect(h.api.search).toHaveBeenCalledWith("costo", { subject_id: S });
    expect((screen.getByLabelText("Materia") as HTMLSelectElement).value).toBe(S);
  });

  it("agrupa por tipo, cada resultado lleva a su lugar y las marcas son <mark> (nunca HTML)", async () => {
    h.search = new URLSearchParams("q=costo");
    render(<Buscar />);
    await screen.findByText("4 resultados");
    const grupo = (n: string) => screen.getByRole("region", { name: n });
    expect(within(grupo("Páginas")).getByRole("link").getAttribute("href")).toBe("/app/p/p1");
    expect(within(grupo("Notas")).getByRole("link").getAttribute("href")).toBe("/app/go/note/n1");
    expect(within(grupo("Subrayados")).getByRole("link").getAttribute("href")).toBe("/app/go/highlight/h1");
    const pdf = within(grupo("En tus PDFs")).getByRole("link");
    expect(pdf.getAttribute("href")).toBe("/app/d/d1?page=12");
    expect(pdf.textContent).toContain("p. 12");
    expect([...document.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["costo", "costo", "costos", "costo"]);
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
  });

  it("sin resultados lo dice; si falla, «Reintentar» vuelve a buscar", async () => {
    h.search = new URLSearchParams("q=nada");
    h.api.search.mockResolvedValueOnce({ items: [] });
    render(<Buscar />);
    await screen.findByText("Sin resultados para «nada».");
    h.api.search.mockRejectedValueOnce(new Error("Sin conexión."));
    fireEvent.change(screen.getByLabelText("Materia"), { target: { value: S } });
    await screen.findByText("Sin conexión.", {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await screen.findByText("4 resultados", {}, { timeout: 2000 });
  });
});

describe("Ctrl+K", () => {
  it("lleva a la búsqueda desde cualquier pantalla, pero no escribiendo en un campo o en el editor", async () => {
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Buscar" }).getAttribute("href")).toBe("/app/buscar");
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(h.push).toHaveBeenCalledWith("/app/buscar");
    h.push.mockReset();
    fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    expect(h.push).toHaveBeenCalledWith("/app/buscar");
    h.push.mockReset();
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    document.body.append(editor);
    fireEvent.keyDown(editor, { key: "k", ctrlKey: true });
    const input = document.createElement("input");
    document.body.append(input);
    fireEvent.keyDown(input, { key: "k", ctrlKey: true });
    expect(h.push).not.toHaveBeenCalled();
    editor.remove();
    input.remove();
  });
});
