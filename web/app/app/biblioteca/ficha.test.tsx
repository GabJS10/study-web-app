// @vitest-environment jsdom
// Ficha de un libro y «Añadir un libro». La API y la subida van simuladas.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Toaster } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document, Reading } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  push: vi.fn(),
  subir: vi.fn(),
  completar: vi.fn(),
  api: { getReading: vi.fn(), listReadings: vi.fn(), listSubjects: vi.fn(), listAllPages: vi.fn(), getDocument: vi.fn(), updateReading: vi.fn(), createReading: vi.fn(), createPage: vi.fn(), retryDocument: vi.fn() },
}));
vi.mock("@/lib/api-client", () => ({
  api: h.api,
  uploadDocument: h.subir,
  LIBRARY_CHANGED: "biblioteca",
  PAGES_CHANGED: "paginas",
  notifyLibraryChanged: () => window.dispatchEvent(new Event("biblioteca")),
  notifyPagesChanged: vi.fn(),
}));
vi.mock("./portada-pdf", () => ({ completarDesdeArchivo: h.completar }));
const router = { push: h.push };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams() }));
const { Ficha } = await import("./ficha");
const { Anadir } = await import("./anadir");
const { abrirAnadir } = await import("./abrir-anadir");

const libro = (x: Partial<Reading> = {}): Reading => ({
  id: "l1", subject_ids: [], document_id: null, title: "Rayuela", author: "Julio Cortázar", total_pages: 600, pages_read: 212, page_offset: 0, status: "reading", favorite: false,
  target_date: null, last_read_at: null, cover_url: null, cover_color: null, position: "a0", created_at: "", updated_at: "", ...x,
});
beforeEach(() => {
  vi.clearAllMocks();
  h.api.getReading.mockResolvedValue(libro());
  h.api.listReadings.mockResolvedValue({ items: [] });
  h.api.listSubjects.mockResolvedValue({ items: [{ id: "s1", name: "Novela", color: null, icon: null, position: "a0" }] });
  h.api.listAllPages.mockResolvedValue({ items: [{ id: "p1", reading_id: "l1", parent_page_id: null, title: "Personajes", position: "a0" }, { id: "p2", reading_id: "otro", parent_page_id: null, title: "Ajeno", position: "a0" }] });
  h.api.updateReading.mockResolvedValue({});
  h.completar.mockResolvedValue(undefined);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(cleanup);

describe("ficha", () => {
  it("guarda el título y el autor al salir del campo; el título no queda vacío", async () => {
    render(<Ficha id="l1" />);
    const titulo = await screen.findByLabelText<HTMLTextAreaElement>("Título");
    fireEvent.blur(titulo);
    fireEvent.change(titulo, { target: { value: "  " } });
    fireEvent.blur(titulo);
    expect(titulo.value).toBe("Rayuela");
    expect(h.api.updateReading).not.toHaveBeenCalled();
    fireEvent.change(titulo, { target: { value: " Rayuela \n (1963) " } });
    fireEvent.blur(titulo);
    expect(h.api.updateReading).toHaveBeenLastCalledWith("l1", { title: "Rayuela (1963)" });
    const autor = await screen.findByLabelText("Autor");
    fireEvent.change(autor, { target: { value: "" } });
    fireEvent.blur(autor);
    expect(h.api.updateReading).toHaveBeenLastCalledWith("l1", { author: null });
  });

  it("si no se guarda, avisa y lo escrito sigue ahí", async () => {
    h.api.updateReading.mockRejectedValue(new Error("Sin conexión"));
    render(<Ficha id="l1" />);
    const titulo = await screen.findByLabelText<HTMLTextAreaElement>("Título");
    fireEvent.change(titulo, { target: { value: "Otro" } });
    fireEvent.blur(titulo);
    expect((await screen.findByRole("alert")).textContent).toContain("Sin conexión");
    expect(titulo.value).toBe("Otro");
    h.api.updateReading.mockResolvedValue({});
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(h.api.updateReading.mock.calls).toEqual([["l1", { title: "Otro" }], ["l1", { title: "Otro" }]]);
  });

  it("una recarga no toca lo que se está escribiendo; lo demás se actualiza", async () => {
    render(<Ficha id="l1" />);
    const titulo = await screen.findByLabelText<HTMLTextAreaElement>("Título");
    titulo.focus();
    fireEvent.change(titulo, { target: { value: "A medio escr" } });
    h.api.getReading.mockResolvedValue(libro({ title: "Desde otro lado", author: "Del PDF" }));
    act(() => void window.dispatchEvent(new Event("biblioteca")));
    await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>("Autor").value).toBe("Del PDF"));
    expect(screen.getByLabelText("Título")).toBe(titulo);
    expect([titulo.value, document.activeElement]).toEqual(["A medio escr", titulo]);
  });

  it("mientras se prepara el PDF, no consulta de nuevo hasta que termina la anterior", async () => {
    vi.useFakeTimers();
    try {
      h.api.getReading.mockResolvedValue(libro({ document_id: "l1" }));
      h.api.getDocument.mockResolvedValue({ id: "l1", status: "processing" } as Document);
      const { unmount } = render(<Ficha id="l1" />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      let responde!: (l: Reading) => void;
      h.api.getReading.mockReturnValueOnce(new Promise((si) => (responde = si)));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(h.api.getReading).toHaveBeenCalledTimes(2);
      await act(async () => responde(libro({ document_id: "l1" })));
      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(h.api.getReading).toHaveBeenCalledTimes(3);
      unmount();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(h.api.getReading).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it("si el PDF sigue sin estar listo tras dos minutos, consulta cada 30 s", async () => {
    vi.useFakeTimers();
    try {
      h.api.getReading.mockResolvedValue(libro({ document_id: "l1" }));
      h.api.getDocument.mockResolvedValue({ id: "l1", status: "processing" } as Document);
      render(<Ficha id="l1" />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      for (let i = 0; i < 40; i++) await act(() => vi.advanceTimersByTimeAsync(3000));
      const n = h.api.getReading.mock.calls.length;
      expect(n).toBe(41);
      await act(() => vi.advanceTimersByTimeAsync(29_000));
      expect(h.api.getReading).toHaveBeenCalledTimes(n);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(h.api.getReading).toHaveBeenCalledTimes(n + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("muestra solo sus cuadernos y crea uno nuevo en el libro", async () => {
    h.api.createPage.mockResolvedValue({ id: "nuevo" });
    render(<Ficha id="l1" />);
    const seccion = within(await screen.findByRole("region", { name: "Cuadernos" }));
    expect((await seccion.findAllByRole("link")).map((a) => a.textContent)).toEqual(["Personajes"]);
    fireEvent.click(seccion.getByRole("button", { name: "Nuevo cuaderno" }));
    await waitFor(() => expect(h.push).toHaveBeenCalledWith("/app/p/nuevo"));
    expect(h.api.createPage.mock.calls[0][0]).toMatchObject({ reading_id: "l1", subject_id: null });
  });

  it("en papel pide la página; con PDF lleva al lector, y si falló deja reintentar", async () => {
    const { unmount } = render(<Ficha id="l1" />);
    expect(await screen.findByLabelText("Página")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /leer|leyendo/i })).toBeNull();
    unmount();
    h.api.getReading.mockResolvedValue(libro({ document_id: "l1" }));
    h.api.getDocument.mockResolvedValue({ id: "l1", status: "ready", vectors: "ready" } as Document);
    const con = render(<Ficha id="l1" />);
    expect((await screen.findByRole("link", { name: "Seguir leyendo" })).getAttribute("href")).toBe("/app/d/l1");
    expect(screen.queryByLabelText("Página")).toBeNull();
    con.unmount();
    h.api.getDocument.mockResolvedValue({ id: "l1", status: "error", error_message: "El PDF está protegido." } as Document);
    h.api.retryDocument.mockResolvedValue({});
    render(<Ficha id="l1" />);
    await screen.findByText(/El PDF está protegido/);
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(h.api.retryDocument).toHaveBeenCalledWith("l1");
  });
});

describe("añadir un libro", () => {
  const pdf = (n: string) => new File(["%PDF"], n, { type: "application/pdf" });
  const soltar = (...files: File[]) => act(async () => void fireEvent.drop(document.body, { dataTransfer: { files, types: ["Files"], items: [] } }));
  const montar = () => render(<><Toaster /><Anadir /></>);

  it("soltar varios PDF los sube de a uno, sin Sala, y luego saca su portada", async () => {
    let termina!: () => void;
    h.subir.mockReturnValueOnce(new Promise<void>((si) => (termina = si))).mockResolvedValue(undefined);
    montar();
    const [a, b] = [pdf("Uno.pdf"), pdf("Dos.pdf")];
    await soltar(a, b);
    expect(h.subir).toHaveBeenCalledOnce();
    expect(h.subir.mock.calls[0].slice(0, 2)).toEqual([a, null]);
    await act(async () => termina());
    await waitFor(() => expect(h.subir).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(h.completar.mock.calls.map(([f]) => f)).toEqual([a, b]));
    expect(await screen.findByText("«Uno» está en tu biblioteca")).toBeTruthy();
  });

  it("reintentar usa el mismo id: no crea otro libro", async () => {
    h.subir.mockRejectedValueOnce(new Error("Se cortó la conexión")).mockResolvedValue(undefined);
    montar();
    await soltar(pdf("Corte.pdf"));
    fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(h.subir).toHaveBeenCalledTimes(2));
    expect(h.subir.mock.calls[1][3]).toBe(h.subir.mock.calls[0][3]);
  });

  it("lo que no es PDF se rechaza con un aviso, sin abrirse en el navegador", async () => {
    montar();
    const e = new Event("drop", { bubbles: true, cancelable: true });
    Object.assign(e, { dataTransfer: { files: [new File(["x"], "libro.epub", { type: "application/epub+zip" })], types: ["Files"], items: [] } });
    await act(async () => void document.body.dispatchEvent(e));
    expect(e.defaultPrevented).toBe(true);
    expect(await screen.findByText("Solo se pueden añadir archivos PDF.")).toBeTruthy();
    expect(h.subir).not.toHaveBeenCalled();
  });

  it("un libro en papel se crea sin Sala y abre su ficha", async () => {
    h.api.createReading.mockImplementation(async (b: { id: string }) => b);
    montar();
    act(abrirAnadir);
    fireEvent.change(screen.getByLabelText("Título"), { target: { value: " Pedro Páramo " } });
    fireEvent.change(screen.getByLabelText("Páginas"), { target: { value: "128" } });
    fireEvent.click(screen.getByRole("button", { name: "Añadir libro en papel" }));
    await waitFor(() => expect(h.push).toHaveBeenCalledOnce());
    const b = h.api.createReading.mock.calls[0][0];
    expect(b).toMatchObject({ title: "Pedro Páramo", author: null, total_pages: 128 });
    expect(b.subject_ids).toBeUndefined();
    expect(h.push).toHaveBeenCalledWith(`/app/l/${b.id}`);
  });

  it("reenviar el mismo libro en papel tras un fallo repite el mismo alta; con otros datos es otra", async () => {
    h.api.createReading.mockRejectedValue(new Error("Sin conexión"));
    montar();
    act(abrirAnadir);
    const enviar = async (titulo: string, n: number) => {
      fireEvent.change(screen.getByLabelText("Título"), { target: { value: titulo } });
      fireEvent.click(screen.getByRole("button", { name: "Añadir libro en papel" }));
      await waitFor(() => expect(h.api.createReading).toHaveBeenCalledTimes(n));
      await screen.findByText("Sin conexión");
    };
    await enviar("Pedro Páramo", 1);
    await enviar("Pedro Páramo", 2);
    await enviar("El llano en llamas", 3);
    const [a, b, c] = h.api.createReading.mock.calls.map(([x]) => x);
    expect(b).toEqual(a);
    expect(c.id).not.toBe(a.id);
  });
});
