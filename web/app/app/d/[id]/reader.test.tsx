// @vitest-environment jsdom
// Lector de PDF (fase 5): el visor de pdf.js va simulado (no corre en jsdom); se prueba lo nuestro alrededor.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document, Highlight, HighlightLabels, Note } from "@/lib/api-types";
import type { PdfViewProps } from "./pdf-view";

const h = vi.hoisted(() => ({
  view: null as null | PdfViewProps,
  api: {
    getDocument: vi.fn(),
    listHighlights: vi.fn(),
    createHighlight: vi.fn(),
    updateHighlight: vi.fn(),
    deleteHighlight: vi.fn(),
    getHighlightLabels: vi.fn(),
    putHighlightLabels: vi.fn(),
    listNotes: vi.fn(),
    createNote: vi.fn(),
    updateNote: vi.fn(),
    deleteNote: vi.fn(),
    listBacklinks: vi.fn(),
    searchMentions: vi.fn(),
    createLink: vi.fn(),
  },
}));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams("page=3") }));
vi.mock("next/dynamic", () => ({
  default: () => (p: PdfViewProps) => {
    h.view = p;
    return <div data-testid="visor" />;
  },
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, call: vi.fn() }));

const { Reader } = await import("./reader");
const { ColorMenu } = await import("./menus");
const { DEFAULT_LABELS } = await import("@/lib/highlight-colors");

const DOC: Document = {
  id: "0193f0aa-0000-7000-8000-0000000000d1",
  subject_id: "0193f0aa-0000-7000-8000-0000000000a1",
  title: "Libro de costos",
  file_name: "costos.pdf",
  bytes: 1000,
  page_count: 30,
  status: "ready",
  error_message: null,
  created_at: "",
  processed_at: "",
};
const r = (x1: number, y1: number, x2: number, y2: number) => ({ x1, y1, x2, y2, width: 1, height: 1, pageNumber: 2 });
const POS = { pageNumber: 2, boundingRect: r(0.1, 0.2, 0.8, 0.25), rects: [r(0.1, 0.2, 0.8, 0.25)] };

let saved: Highlight[] = [];
beforeEach(() => {
  saved = [];
  h.view = null;
  h.api.getDocument.mockResolvedValue(DOC);
  h.api.listHighlights.mockImplementation(async () => ({ items: [...saved] }));
  h.api.getHighlightLabels.mockResolvedValue(DEFAULT_LABELS);
  h.api.createHighlight.mockImplementation(async (b: Highlight) => {
    const x = { ...b, created_at: "", updated_at: "" };
    saved.push(x);
    return x;
  });
  h.api.putHighlightLabels.mockImplementation(async (l: HighlightLabels) => l);
  h.api.listNotes.mockResolvedValue({ items: [], next_cursor: null });
  h.api.listBacklinks.mockResolvedValue({ items: [] });
  h.api.createNote.mockImplementation(async (b: Note) => ({ ...b, subject_id: DOC.subject_id, origin: "user", created_at: "", updated_at: "" }));
  h.api.createLink.mockImplementation(async (b: object) => ({ ...b, source_block_id: "", broken: false, created_at: "" }));
});

const HL: Highlight = { id: "0193f0aa-0000-7000-8000-0000000000e1", document_id: DOC.id, page_number: 2, color: "red", text: "Costo fijo", position: POS, created_at: "", updated_at: "" };

describe("notas y enlaces desde un subrayado", () => {
  it("«Nota» abre un editor anclado al subrayado; la nota se guarda y queda en la lista", async () => {
    saved = [HL];
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onNote!(HL));
    fireEvent.change(await screen.findByLabelText("Nueva nota del subrayado"), { target: { value: "Preguntar en clase" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar nota" }));
    await waitFor(() => expect(h.api.createNote).toHaveBeenCalledWith(expect.objectContaining({ body: "Preguntar en clase", highlight_id: HL.id })));
    const panel = screen.getByRole("tabpanel", { name: "Subrayados" });
    await within(panel).findByText("Preguntar en clase");
  });

  it("«Enlazar a página» busca páginas y crea el enlace desde el subrayado", async () => {
    saved = [HL];
    const P = "0193f0aa-0000-7000-8000-0000000000f1";
    h.api.searchMentions.mockResolvedValue({ items: [{ type: "page", id: P, label: "Costos fijos", snippet: "" }] });
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onLink!(HL));
    fireEvent.change(await screen.findByLabelText("Buscar página"), { target: { value: "costos" } });
    fireEvent.click(await screen.findByRole("button", { name: /Costos fijos/ }, { timeout: 2000 }));
    await waitFor(() =>
      expect(h.api.createLink).toHaveBeenCalledWith(expect.objectContaining({ source_type: "highlight", source_id: HL.id, target_type: "page", target_id: P })),
    );
    expect(h.api.searchMentions).toHaveBeenCalledWith("costos", ["page"]);
    await screen.findByText(/Enlazado a «Costos fijos»/);
  });
});
afterEach(cleanup);

describe("lector", () => {
  it("abre en la página de ?page= y un subrayado guardado reaparece al recargar", async () => {
    const { unmount } = render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    expect(h.view!.jump.page).toBe(3);
    expect(h.view!.url).toBe(`/api/v1/documents/${DOC.id}/file`);

    await h.view!.onCreate(POS, "Costo fijo: no cambia con la producción", "green");
    expect(h.api.createHighlight).toHaveBeenCalledWith(expect.objectContaining({ document_id: DOC.id, page_number: 2, color: "green", position: POS }));
    const panel = screen.getByRole("tabpanel", { name: "Subrayados" });
    await within(panel).findByRole("button", { name: /Fórmula:\s*Costo fijo/ });
    unmount();

    render(<Reader id={DOC.id} />);
    const otra = await screen.findByRole("tabpanel", { name: "Subrayados" });
    within(otra).getByRole("heading", { name: "Página 2" });
    const item = await within(otra).findByRole("button", { name: /Fórmula:\s*Costo fijo/ });
    fireEvent.click(item);
    await waitFor(() => expect(h.view!.jump.highlightId).toBe(saved[0].id));
  });

  it("la leyenda de colores se edita y se guarda", async () => {
    render(<Reader id={DOC.id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar colores" }));
    const input = screen.getByLabelText("Significado del color Duda");
    fireEvent.change(input, { target: { value: "No entiendo" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(h.api.putHighlightLabels).toHaveBeenCalledWith({ ...DEFAULT_LABELS, red: "No entiendo" }));
    await screen.findByText("No entiendo");
  });

  it("si guardar la leyenda falla, el borrador queda para reintentar (CodeRabbit, PR #5)", async () => {
    h.api.putHighlightLabels.mockRejectedValueOnce(new Error("Sin conexión."));
    render(<Reader id={DOC.id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Editar colores" }));
    fireEvent.change(screen.getByLabelText("Significado del color Duda"), { target: { value: "No entiendo" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await screen.findByText("Sin conexión.");
    expect((screen.getByLabelText("Significado del color Duda") as HTMLInputElement).value).toBe("No entiendo");
  });

  it("si el lector no puede cargar, ofrece abrir el PDF en el navegador (CodeRabbit, PR #5)", async () => {
    h.api.listHighlights.mockRejectedValueOnce(new Error("Sin conexión."));
    render(<Reader id={DOC.id} />);
    await screen.findByText("Sin conexión.");
    expect(screen.getByRole("link", { name: "Abrir el PDF en el navegador" }).getAttribute("href")).toBe(`/api/v1/documents/${DOC.id}/file`);
  });

  it("un PDF que no está listo no abre el visor", async () => {
    h.api.getDocument.mockResolvedValue({ ...DOC, status: "processing" });
    render(<Reader id={DOC.id} />);
    await screen.findByText(/todavía no está listo/);
    expect(screen.queryByTestId("visor")).toBeNull();
  });
});

describe("menú de colores", () => {
  it("se maneja con teclado: el primer color recibe el foco, Tab avanza y Enter elige", async () => {
    const pick = vi.fn();
    const nota = vi.fn();
    render(<ColorMenu label="Subrayar la selección" labels={{ ...DEFAULT_LABELS, red: "No entiendo" }} onPick={pick} extras={[{ label: "Nota", onClick: nota }]} />);
    const bar = screen.getByRole("toolbar", { name: "Subrayar la selección" });
    expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "Definición" }));
    const user = userEvent.setup();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "No entiendo" }));
    await user.keyboard("{Enter}");
    expect(pick).toHaveBeenCalledWith("red");
    await user.tab();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(nota).toHaveBeenCalled();
  });

  it("en un subrayado marca su color actual", () => {
    render(<ColorMenu label="Subrayado" labels={DEFAULT_LABELS} current="blue" onPick={() => {}} extras={[]} />);
    expect(screen.getByRole("button", { name: "Ejemplo" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Definición" }).getAttribute("aria-pressed")).toBe("false");
  });
});
