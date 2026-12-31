// @vitest-environment jsdom
// Buscar, la ventana sobre cualquier pantalla: la API va simulada. La URL es la de jsdom: useSearchParams la sigue, como Next.
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchResult } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  api: { search: vi.fn(), listSubjects: vi.fn(), listPages: vi.fn() },
  push: vi.fn(),
  ask: vi.fn(),
}));
const alCambiar = new Set<() => void>();
const replaceState = window.history.replaceState.bind(window.history);
window.history.replaceState = (...a) => (replaceState(...a), alCambiar.forEach((f) => f()));
// jsdom no tiene <dialog> modal: lo mínimo (abrir, cerrar con su evento y devolver el foco).
let antes: Element | null = null;
HTMLDialogElement.prototype.showModal = function () {
  antes = document.activeElement;
  this.open = true;
};
HTMLDialogElement.prototype.close = function () {
  this.open = false;
  (antes as HTMLElement | null)?.focus();
  this.dispatchEvent(new Event("close"));
};
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore((f) => (alCambiar.add(f), () => alCambiar.delete(f)), () => location.search)),
  useRouter: () => ({ push: h.push }),
  usePathname: () => "/app",
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: class extends Error {}, notifyPagesChanged: () => {}, PAGES_CHANGED: "x", LIBRARY_CHANGED: "estudio:library-changed", notifyLibraryChanged: vi.fn(), FLASHCARDS_CHANGED: "y" }));
vi.mock("../assistant", () => ({ preguntarAlAsistente: h.ask }));
vi.mock("../../sign-out-button", () => ({ SignOutButton: () => null }));

const { Buscar } = await import("./buscar");
const { abrirBuscar } = await import("./abrir");
const { Sidebar } = await import("../sidebar");

const S = "0193f0aa-0000-7000-8000-0000000000a1";
const R: SearchResult[] = [
  { type: "page", id: "p1", title: "Costos", snippet: "el \u0001costo\u0002 fijo", subject_id: S, score: 1 },
  { type: "note", id: "n1", title: "Repasar", snippet: "<script>alert(1)</script> \u0001costo\u0002", subject_id: S, document_id: "d1", score: 0.5 },
  { type: "highlight", id: "h1", title: "Libro · p. 3", snippet: "\u0001costos\u0002 variables", subject_id: S, document_id: "d1", page_number: 3, score: 0.4 },
  { type: "document", id: "d1", title: "Libro", snippet: "sobre \u0001costo\u0002", subject_id: S, document_id: "d1", page_number: 12, score: 0.3 },
];

const ir = (url: string) => act(() => window.history.replaceState(null, "", url));
const url = () => location.pathname + location.search;
const campo = () => screen.getByRole("combobox", { name: "Buscar" }) as HTMLInputElement;
const resultados = () => within(screen.getByRole("listbox", { name: "Resultados" }));
const elegido = () => document.getElementById(campo().getAttribute("aria-activedescendant") ?? "")?.textContent ?? null;

beforeEach(() => {
  h.ask.mockReset();
  ir("/app?buscar=");
  h.api.search.mockReset().mockResolvedValue({ items: R });
  h.api.listSubjects.mockResolvedValue({ items: [{ id: S, name: "Costos I" }] });
  h.api.listPages.mockResolvedValue({ items: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("búsqueda", () => {
  it("escribir rápido hace una sola llamada, 300 ms después, y deja la búsqueda en la URL sin tocar lo demás", async () => {
    vi.useFakeTimers();
    ir("/app/d/d1?page=40&buscar=");
    render(<Buscar />);
    expect(document.activeElement).toBe(campo());
    expect(screen.getByText("Escribe para buscar.")).toBeTruthy();
    for (const q of ["c", "co", "cos", "costo"]) {
      fireEvent.change(campo(), { target: { value: q } });
      await act(async () => vi.advanceTimersByTime(100));
    }
    expect(h.api.search).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(300));
    expect(h.api.search).toHaveBeenCalledTimes(1);
    expect(h.api.search).toHaveBeenCalledWith("costo", {});
    expect(url()).toBe("/app/d/d1?page=40&buscar=costo");
    fireEvent.change(campo(), { target: { value: "" } });
    await act(async () => vi.advanceTimersByTime(300));
    expect(url()).toBe("/app/d/d1?page=40&buscar=");
  });

  it("con la búsqueda en la URL («atrás») se abre sola, con su texto y su materia; una materia que ya no existe se descarta", async () => {
    ir(`/app?buscar=costo&materia=${S}`);
    const { unmount } = render(<Buscar />);
    expect(campo().value).toBe("costo");
    await screen.findByText("4 resultados para «costo»");
    expect(h.api.search).toHaveBeenCalledWith("costo", { subject_id: S });
    expect((screen.getByLabelText("Sala") as HTMLSelectElement).value).toBe(S);
    unmount();
    ir("/app?buscar=costo&materia=0193f0aa-0000-7000-8000-0000000000ff");
    render(<Buscar />);
    await screen.findByText("4 resultados para «costo»");
    expect(h.api.search).toHaveBeenLastCalledWith("costo", {});
  });

  it("«atrás» hacia otra búsqueda con la ventana abierta cambia el texto y la materia; las escrituras propias de la URL no", async () => {
    ir("/app?buscar=costo");
    render(<Buscar />);
    await screen.findByText("4 resultados para «costo»");
    fireEvent.change(campo(), { target: { value: "cost" } });
    ir("/app?buscar=costo"); // replaceState: no es el historial
    expect(campo().value).toBe("cost");
    ir(`/app/d/d1?buscar=anterior&materia=${S}`);
    act(() => void window.dispatchEvent(new PopStateEvent("popstate")));
    expect(campo().value).toBe("anterior");
    await screen.findByText("4 resultados para «anterior»", {}, { timeout: 2000 });
    expect(h.api.search).toHaveBeenLastCalledWith("anterior", { subject_id: S });
    expect(url()).toBe(`/app/d/d1?buscar=anterior&materia=${S}`);
  });

  it("agrupa por tipo, cada resultado lleva a su lugar y las marcas son <mark> (nunca HTML)", async () => {
    ir("/app?buscar=costo");
    render(<Buscar />);
    await screen.findByText("4 resultados para «costo»");
    expect(screen.getAllByRole("group").map((g) => g.getAttribute("aria-label"))).toEqual(["En tus PDF", "Páginas", "Notas", "Subrayados", "Acciones"]);
    const de = (n: string) => within(screen.getByRole("group", { name: n })).getByRole("option");
    expect(de("Páginas").getAttribute("href")).toBe("/app/p/p1");
    expect(await within(de("Páginas")).findByText("Costos I")).toBeTruthy(); // su materia
    expect(de("Notas").getAttribute("href")).toBe("/app/go/note/n1");
    expect(de("Subrayados").getAttribute("href")).toBe("/app/go/highlight/h1");
    expect(de("En tus PDF").getAttribute("href")).toBe("/app/d/d1?page=12");
    expect(de("En tus PDF").textContent).toContain("pág. 12");
    expect([...document.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["costo", "costo", "costo", "costos"]);
    expect(document.querySelector("script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
  });

  it("mientras llega la búsqueda nueva no muestra los resultados de la anterior, y Enter no hace nada", async () => {
    ir("/app?buscar=costo");
    render(<Buscar />);
    await screen.findByText("4 resultados para «costo»");
    h.api.search.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.change(campo(), { target: { value: "otro" } });
    expect(screen.getByText("Buscando…")).toBeTruthy();
    expect(resultados().queryByRole("option", { name: /Costos/ })).toBeNull();
    fireEvent.keyDown(campo(), { key: "Enter" });
    expect(h.ask).not.toHaveBeenCalled();
  });

  it("sin resultados lo dice; si falla, «Reintentar» vuelve a buscar", async () => {
    ir("/app?buscar=nada");
    h.api.search.mockResolvedValueOnce({ items: [] });
    render(<Buscar />);
    await screen.findByText("Sin resultados para «nada».");
    h.api.search.mockRejectedValueOnce(new Error("Sin conexión."));
    fireEvent.change(screen.getByLabelText("Sala"), { target: { value: S } });
    await screen.findByText("Sin conexión.", {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(screen.queryByText("Sin conexión.")).toBeNull(); // el clic se nota en el acto
    await screen.findByText("4 resultados para «nada»", {}, { timeout: 2000 });
  });
});

describe("teclado", () => {
  it("↑ y ↓ mueven la selección sin sacar el foco del campo, dan la vuelta, y Enter abre la elegida", async () => {
    ir("/app?buscar=costo");
    render(<Buscar />);
    await screen.findByText("4 resultados para «costo»");
    expect(elegido()).toContain("pág. 12"); // el primero ya viene elegido
    fireEvent.keyDown(campo(), { key: "ArrowUp" });
    expect(elegido()).toContain("Preguntar al asistente");
    fireEvent.keyDown(campo(), { key: "ArrowDown" });
    fireEvent.keyDown(campo(), { key: "ArrowDown" });
    expect(elegido()).toContain("Costos");
    expect(resultados().getAllByRole("option", { selected: true })).toHaveLength(1);
    expect(document.activeElement).toBe(campo());
    const clic = vi.fn((e: Event) => e.preventDefault());
    resultados().getByRole("option", { selected: true }).addEventListener("click", clic);
    fireEvent.keyDown(campo(), { key: "Enter" });
    expect(clic).toHaveBeenCalledTimes(1);
  });

  it("Ctrl+Enter cierra y lleva la pregunta al asistente, con la materia del filtro", async () => {
    ir(`/app/d/d1?page=40&buscar=costo&materia=${S}`);
    render(<Buscar />);
    await screen.findByText("4 resultados para «costo»");
    fireEvent.keyDown(campo(), { key: "Enter", ctrlKey: true });
    expect(h.ask).toHaveBeenCalledExactlyOnceWith({ question: "costo", subjectId: S });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(url()).toBe("/app/d/d1?page=40");
  });

  it("las teclas de la ventana no llegan a los atajos de la pantalla de atrás", async () => {
    const detras = vi.fn();
    window.addEventListener("keydown", detras);
    render(<Buscar />);
    await userEvent.type(screen.getByRole("button", { name: "Cerrar" }), "1", { skipClick: true });
    fireEvent.keyDown(campo(), { key: "ArrowRight" });
    expect(detras).not.toHaveBeenCalled();
    window.removeEventListener("keydown", detras);
  });
});

describe("abrir y cerrar", () => {
  it("Ctrl+K y «Buscar» la abren sobre la pantalla; al cerrar vuelve el foco y la URL queda como estaba", async () => {
    ir("/app/d/d1?page=40");
    render(
      <>
        <Sidebar />
        <Buscar />
      </>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    const boton = screen.getByRole("button", { name: "Buscar" });
    for (const abrir of [() => fireEvent.click(boton), () => fireEvent.keyDown(document.body, { key: "k", ctrlKey: true }), () => fireEvent.keyDown(document.body, { key: "k", metaKey: true })]) {
      boton.focus();
      act(abrir);
      expect(screen.getByRole("dialog", { name: "Buscar" })).toBeTruthy();
      expect(url()).toBe("/app/d/d1?page=40&buscar=");
      act(() => screen.getByRole("button", { name: "Cerrar" }).click());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(url()).toBe("/app/d/d1?page=40");
      expect(document.activeElement).toBe(boton);
    }
  });

  it("se abre en el acto, aunque Next tarde en reflejar la URL: lo tecleado enseguida no se pierde", () => {
    ir("/app");
    render(<Buscar />);
    alCambiar.clear(); // la URL todavía no llega a useSearchParams
    abrirBuscar();
    expect(document.activeElement).toBe(campo());
  });

  it("Ctrl+K no actúa escribiendo en un campo o en el editor; una tecla sin `key` (autocompletado de Chrome) no rompe", () => {
    ir("/app");
    render(<Sidebar />);
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const input = document.createElement("input");
    document.body.append(editor, input);
    fireEvent.keyDown(editor, { key: "k", ctrlKey: true });
    fireEvent.keyDown(input, { key: "k", ctrlKey: true });
    expect(url()).toBe("/app");
    editor.remove();
    input.remove();
    expect(() => window.dispatchEvent(new Event("keydown"))).not.toThrow();
  });
});

it("los enlaces viejos a /app/buscar abren la ventana sobre Hoy", async () => {
  const { default: Page } = await import("./page");
  const abrir = async (searchParams: Record<string, string>) => {
    const { type, props } = (Page({ searchParams: Promise.resolve(searchParams) } as never) as React.ReactElement<{ children: React.ReactElement }>).props.children as unknown as {
      type: (p: unknown) => Promise<never>;
      props: unknown;
    };
    return type(props).catch((e: { digest: string }) => e.digest);
  };
  expect(await abrir({ q: "punto fijo", materia: S })).toContain(`/app?buscar=punto+fijo&materia=${S}`);
  expect(await abrir({})).toContain("/app?buscar=;");
});
