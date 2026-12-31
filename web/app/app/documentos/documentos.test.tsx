// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  api: {
    listSubjects: vi.fn(),
    listDocuments: vi.fn(),
    retryDocument: vi.fn(async () => ({ status: "processing" })),
    completeDocument: vi.fn(async () => ({ status: "processing" })),
    deleteDocument: vi.fn(async () => undefined),
  },
}));
const upload = vi.hoisted(() => vi.fn<(f: File, s: string, p: (n: number) => void) => Promise<void>>(async () => undefined));
vi.mock("@/lib/api-client", () => ({ api: h.api, uploadDocument: upload }));

const { Documentos } = await import("./documentos");

const doc = (extra: Partial<Document>): Document => ({
  id: "d1",
  reading_id: "d1",
  subject_ids: ["s1"],
  title: "Capítulo 4",
  file_name: "cap4.pdf",
  bytes: 2 * 1024 * 1024,
  page_count: null,
  status: "processing",
  progress: 0,
  vectors: "ready",
  error_message: null,
  created_at: "2026-12-01T00:00:00.000Z",
  processed_at: null,
  ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  h.api.listSubjects.mockResolvedValue({ items: [{ id: "s1", name: "Costos" }] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("documentos", () => {
  it("mientras carga no dice que falten materias ni PDFs", async () => {
    let llegan: (r: { items: Document[] }) => void = () => {};
    h.api.listDocuments.mockReturnValue(new Promise((r) => (llegan = r)));
    render(<Documentos />);
    expect(screen.getByText("Cargando…")).toBeTruthy();
    expect(screen.queryByText(/Crea una materia/)).toBeNull();
    await screen.findByText("Costos");
    expect(screen.queryByText(/Todavía no hay PDF/)).toBeNull();
    await act(async () => llegan({ items: [] }));
    expect(screen.getByText(/Todavía no hay PDF/)).toBeTruthy();
    expect(screen.queryByText("Cargando…")).toBeNull();
  });

  it("mientras procesa consulta cada 3 s hasta que queda listo", async () => {
    h.api.listDocuments
      .mockResolvedValueOnce({ items: [doc({})] })
      .mockResolvedValue({ items: [doc({ status: "ready", page_count: 30, processed_at: "2026-12-01T00:01:00.000Z" })] });
    render(<Documentos />);
    expect((await screen.findByRole("status")).textContent).toBe("Procesando");
    await act(() => vi.advanceTimersByTimeAsync(3000));
    const lista = screen.getByRole("table", { name: "PDF" });
    expect(await within(lista).findByText("30")).toBeTruthy();
    expect(within(lista).queryByText("Procesando")).toBeNull();
    expect(within(lista).getByRole("link", { name: "Capítulo 4" })).toBeTruthy();
    const llamadas = h.api.listDocuments.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(h.api.listDocuments.mock.calls.length).toBe(llamadas); // listo: deja de consultar
  });

  it("un documento con error muestra el motivo y se puede reintentar", async () => {
    h.api.listDocuments.mockResolvedValue({ items: [doc({ status: "error", error_message: "PDF escaneado: sin texto (el OCR llega después)" })] });
    render(<Documentos />);
    expect(await screen.findByText(/PDF escaneado/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await vi.waitFor(() => expect(h.api.retryDocument).toHaveBeenCalledWith("d1"));
  });

  it("una subida que quedó en «Subiendo» se confirma desde su fila con el mismo id", async () => {
    h.api.listDocuments.mockResolvedValue({ items: [doc({ status: "uploading" })] });
    render(<Documentos />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirmar subida" }));
    await vi.waitFor(() => expect(h.api.completeDocument).toHaveBeenCalledWith("d1"));
  });

  it("soltar un PDF en la zona lo sube a la materia elegida; otro tipo de archivo se ignora", async () => {
    h.api.listDocuments.mockResolvedValue({ items: [] });
    render(<Documentos />);
    const zona = (await screen.findByText("Arrastra un PDF aquí")).closest("div")!.parentElement!;
    const txt = new File(["x"], "notas.txt", { type: "text/plain" });
    fireEvent.drop(zona, { dataTransfer: { files: [txt], types: ["Files"] } });
    expect(upload).not.toHaveBeenCalled();
    const pdf = new File(["%PDF"], "cap5.pdf", { type: "application/pdf" });
    fireEvent.drop(zona, { dataTransfer: { files: [pdf], types: ["Files"] } });
    await vi.waitFor(() => expect(upload).toHaveBeenCalledWith(pdf, "s1", expect.any(Function)));
  });

  it("mientras sube muestra el porcentaje; si falla, quita la barra y dice por qué", async () => {
    h.api.listDocuments.mockResolvedValue({ items: [] });
    let avanzar!: (n: number) => void;
    let fallar!: (e: Error) => void;
    upload.mockImplementationOnce((_f, _s, onProgress) => ((avanzar = onProgress), new Promise((_, reject) => (fallar = reject))));
    render(<Documentos />);
    const pdf = new File(["%PDF"], "cap5.pdf", { type: "application/pdf" });
    fireEvent.change(await screen.findByLabelText("Subir PDF"), { target: { files: [pdf] } });
    expect(screen.getByText("Preparando…")).toBeTruthy();
    act(() => avanzar(42));
    expect(screen.getByRole("progressbar", { name: "Subida de cap5.pdf" }).getAttribute("aria-valuenow")).toBe("42");
    expect(screen.getByText("Subiendo 42 %")).toBeTruthy();
    act(() => avanzar(100));
    expect(screen.getByText("Confirmando…")).toBeTruthy();
    await act(async () => fallar(new Error("Se cortó la conexión")));
    expect(screen.queryByRole("progressbar")).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Se cortó la conexión");
  });

  it("mientras se prepara muestra el avance; en 0 no inventa un porcentaje", async () => {
    h.api.listDocuments.mockResolvedValueOnce({ items: [doc({})] }).mockResolvedValue({ items: [doc({ status: "ready", vectors: "pending", progress: 62 })] });
    render(<Documentos />);
    expect(await screen.findByText("Leyendo el PDF…")).toBeTruthy();
    expect(screen.queryByRole("progressbar")).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.getByRole("progressbar", { name: "Preparación de Capítulo 4" }).getAttribute("aria-valuenow")).toBe("62");
    expect(screen.getByText("Preparando el asistente, 62 %")).toBeTruthy();
  });
});

describe("listo, con o sin asistente", () => {
  it("preparando el asistente: ya se abre en el lector y se sigue consultando", async () => {
    h.api.listDocuments
      .mockResolvedValueOnce({ items: [doc({ status: "ready", vectors: "pending", progress: 62 })] })
      .mockResolvedValue({ items: [doc({ status: "ready" })] });
    render(<Documentos />);
    expect(await screen.findByText("Preparando el asistente, 62 %")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Capítulo 4" }).getAttribute("href")).toBe("/app/d/d1");
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(screen.queryByText(/Preparando/)).toBeNull();
  });

  it("sin clave lleva a Perfil y deja de consultar", async () => {
    h.api.listDocuments.mockResolvedValue({ items: [doc({ status: "ready", vectors: "no_key" })] });
    render(<Documentos />);
    expect((await screen.findByRole("link", { name: "Agrega tu clave" })).getAttribute("href")).toBe("/app/perfil#clave");
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    const n = h.api.listDocuments.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(6000));
    expect(h.api.listDocuments.mock.calls.length).toBe(n);
  });

  it("si fallaron los vectores dice el motivo, se puede leer y reintentar", async () => {
    h.api.listDocuments.mockResolvedValue({ items: [doc({ status: "ready", vectors: "error", error_message: "Tu clave no tiene saldo." })] });
    render(<Documentos />);
    expect(await screen.findByText("Tu clave no tiene saldo.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Capítulo 4" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(h.api.retryDocument).toHaveBeenCalledWith("d1");
  });
});
