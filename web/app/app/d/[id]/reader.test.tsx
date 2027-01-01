// @vitest-environment jsdom
// Lector de PDF (fase 5): el visor de pdf.js va simulado (no corre en jsdom); se prueba lo nuestro alrededor.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Document, Highlight, HighlightLabels, Note } from "@/lib/api-types";
import type { PdfViewProps } from "./pdf-view";

const h = vi.hoisted(() => ({
  view: null as null | PdfViewProps,
  api: {
    getDocument: vi.fn(),
    getReading: vi.fn(),
    savePosition: vi.fn(),
    listHighlights: vi.fn(),
    createHighlight: vi.fn(),
    updateHighlight: vi.fn(),
    deleteHighlight: vi.fn(),
    getHighlightLabels: vi.fn(),
    putHighlightLabels: vi.fn(),
    listNotes: vi.fn(),
    listAllPages: vi.fn(),
    createNote: vi.fn(),
    updateNote: vi.fn(),
    deleteNote: vi.fn(),
    listBacklinks: vi.fn(),
    searchMentions: vi.fn(),
    createLink: vi.fn(),
    listLinks: vi.fn(),
    deleteLink: vi.fn(),
  },
  search: new URLSearchParams("page=3"),
  notifyPageOpen: vi.fn(),
  previews: { mounts: 0 },
  completar: vi.fn(),
}));
vi.mock("../../biblioteca/portada-pdf", () => ({ completarLibro: h.completar }));
vi.mock("next/navigation", () => ({ useSearchParams: () => h.search, useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../../marco", () => ({ useHueco: () => document.body }));
vi.mock("../../pomodoro", () => ({ notifyPageOpen: h.notifyPageOpen }));
vi.mock("next/dynamic", () => ({
  default: () => (p: PdfViewProps) => {
    h.view = p;
    return (
      <div data-testid="visor">
        <aside aria-label="Notas al margen" hidden={!p.margen!.abierto}>
          {p.margen!.tarjetas.map((t) => (
            <div key={t.h.id}>{t.node}</div>
          ))}
        </aside>
      </div>
    );
  },
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, call: vi.fn(), PAGES_CHANGED: "paginas", notifyPagesChanged: vi.fn() }));
vi.mock("../../ai-preview", async () => {
  const { useState } = await import("react");
  return {
    AiPreview: (p: { command: string; onSaveNote: (text: string, id: string) => Promise<unknown> }) => {
      useState(() => h.previews.mounts++); // solo al montar
      return (
        <section aria-label="vista previa">
          <button type="button" onClick={() => p.onSaveNote("Explicado", "0193f0aa-0000-7000-8000-0000000000f9")}>
            Guardar como nota
          </button>
        </section>
      );
    },
  };
});

globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
const { Reader } = await import("./reader");
const { ColorMenu } = await import("./menus");
const { DEFAULT_LABELS } = await import("@/lib/highlight-colors");

const MATERIA = "0193f0aa-0000-7000-8000-0000000000a1";
const DOC: Document = {
  id: "0193f0aa-0000-7000-8000-0000000000d1",
  reading_id: "0193f0aa-0000-7000-8000-0000000000d1",
  subject_ids: [MATERIA],
  title: "Libro de costos",
  file_name: "costos.pdf",
  bytes: 1000,
  page_count: 30,
  progress: 100, vectors: "ready" as const,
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
  h.search = new URLSearchParams("page=3");
  h.notifyPageOpen.mockReset();
  h.api.listLinks.mockResolvedValue({ items: [] });
  h.api.deleteLink.mockResolvedValue(undefined);
  h.api.getDocument.mockResolvedValue(DOC);
  h.api.getReading.mockResolvedValue({ id: DOC.reading_id, pages_read: 7, page_offset: 0.25 });
  h.api.savePosition.mockReset().mockResolvedValue({});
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
  h.api.createNote.mockImplementation(async (b: Note) => ({ ...b, subject_id: MATERIA, origin: "user", created_at: "", updated_at: "" }));
  h.api.createLink.mockImplementation(async (b: object) => ({ ...b, source_block_id: "", broken: false, created_at: "" }));
});

const HL: Highlight = { id: "0193f0aa-0000-7000-8000-0000000000e1", document_id: DOC.id, page_number: 2, color: "red", text: "Costo fijo", position: POS, created_at: "", updated_at: "" };

/** Las notas empiezan cerradas: se abren con su botón de la píldora. */
const abrirNotas = async (cual = "Subrayados") => {
  fireEvent.click(await screen.findByRole("button", { name: "Notas" }));
  fireEvent.click(screen.getByRole("button", { name: cual }));
};

const abrirAspecto = () => {
  act(() => h.view!.onReady(30));
  fireEvent.click(screen.getByRole("button", { name: "Aspecto" }));
};

it("la portada que falló se vuelve a intentar al cargar otra vez el PDF; lograda, ya no", async () => {
  h.completar.mockReset().mockRejectedValueOnce(new Error("Sin conexión")).mockResolvedValue(undefined);
  render(<Reader id={DOC.id} />);
  await screen.findByTestId("visor");
  for (const veces of [1, 2, 2]) {
    await act(async () => h.view!.onPdf!({} as never));
    expect(h.completar).toHaveBeenCalledTimes(veces);
  }
});

describe("notas y enlaces desde un subrayado", () => {
  it("ocultar y mostrar el panel no vuelve a correr el comando con IA; la nota usa el id que da la vista previa", async () => {
    saved = [HL];
    h.previews.mounts = 0;
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.aiActions![0].run(HL));
    expect(await screen.findByRole("region", { name: "vista previa" })).toBeTruthy();
    const toggle = screen.getByRole("button", { name: "Notas" });
    fireEvent.click(toggle);
    expect(screen.queryByRole("region", { name: "vista previa" })).toBeNull(); // oculto
    fireEvent.click(toggle);
    expect(screen.getByRole("region", { name: "vista previa" })).toBeTruthy();
    expect(h.previews.mounts).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Guardar como nota" }));
    await waitFor(() => expect(h.api.createNote).toHaveBeenCalledWith(expect.objectContaining({ id: "0193f0aa-0000-7000-8000-0000000000f9", body: "Explicado", highlight_id: HL.id })));
  });

  it("«Nota» abre un editor anclado al subrayado; la nota se guarda y queda en la lista", async () => {
    saved = [HL];
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onNote!(HL));
    fireEvent.change(await screen.findByLabelText("Nueva nota del subrayado"), { target: { value: "Preguntar en clase" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar nota" }));
    await waitFor(() => expect(h.api.createNote).toHaveBeenCalledWith(expect.objectContaining({ body: "Preguntar en clase", highlight_id: HL.id })));
    const panel = screen.getByRole("complementary", { name: "Notas al margen" });
    fireEvent.click(await within(panel).findByRole("button", { name: "Cerrar notas" }));
    within(panel).getByRole("button", { name: /Nota:\s*Preguntar en clase/ });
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
    await abrirNotas();
    expect(h.api.createHighlight).toHaveBeenCalledWith(expect.objectContaining({ document_id: DOC.id, page_number: 2, color: "green", position: POS }));
    const panel = screen.getByRole("complementary", { name: "Notas al margen" });
    await within(panel).findByRole("button", { name: /Vocabulario:\s*Costo fijo/ });
    unmount();

    render(<Reader id={DOC.id} />);
    await abrirNotas();
    const otra = await screen.findByRole("complementary", { name: "Notas al margen" });
    await within(otra).findByRole("article", { name: "Subrayado de la página 2" });
    fireEvent.click(screen.getByRole("button", { name: "Página 2: 1 subrayado" })); // en el mapa
    await waitFor(() => expect(h.view!.jump.highlightId).toBe(saved[0].id));
  });

  it("la leyenda de colores se edita y se guarda", async () => {
    render(<Reader id={DOC.id} />);
    await abrirNotas("Colores");
    fireEvent.click(screen.getByRole("button", { name: "Editar colores" }));
    const input = screen.getByLabelText("Significado del color siena");
    fireEvent.change(input, { target: { value: "No entiendo" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(h.api.putHighlightLabels).toHaveBeenCalledWith({ ...DEFAULT_LABELS, red: "No entiendo" }));
    await screen.findByText("No entiendo");
  });

  it("si guardar la leyenda falla, el borrador queda para reintentar (CodeRabbit, PR #5)", async () => {
    h.api.putHighlightLabels.mockRejectedValueOnce(new Error("Sin conexión."));
    render(<Reader id={DOC.id} />);
    await abrirNotas("Colores");
    fireEvent.click(screen.getByRole("button", { name: "Editar colores" }));
    fireEvent.change(screen.getByLabelText("Significado del color siena"), { target: { value: "No entiendo" } });
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await screen.findByText("Sin conexión.");
    expect((screen.getByLabelText("Significado del color siena") as HTMLInputElement).value).toBe("No entiendo");
    fireEvent.click(screen.getByRole("button", { name: "Referencias" })); // mirar otro panel no lo borra (CodeRabbit, PR #54)
    expect(screen.queryByRole("form", { name: "Editar colores" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Colores" }));
    expect((screen.getByLabelText("Significado del color siena") as HTMLInputElement).value).toBe("No entiendo");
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

describe("mejoras del uso diario", () => {
  const abrir = async () => {
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => {
      h.view!.onReady(10);
      h.view!.onPage(3);
    });
  };

  it("← y → cambian de página, salvo escribiendo en un campo; los botones también", async () => {
    await abrir();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    expect(h.view!.jump.page).toBe(4);
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(h.view!.jump.page).toBe(2);
    const n = h.view!.jump.n;
    fireEvent.keyDown(screen.getByRole("spinbutton", { name: /Página/ }), { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowRight", ctrlKey: true });
    expect(h.view!.jump.n).toBe(n);
    fireEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    expect(h.view!.jump.page).toBe(4);
    fireEvent.click(screen.getByRole("button", { name: "Página anterior" }));
    expect(h.view!.jump.page).toBe(2);
  });

  it("escribir un número y Enter salta a esa página (dentro del rango); al salir del campo vuelve a la actual", async () => {
    await abrir();
    const campo = screen.getByRole("spinbutton", { name: /Página/ }) as HTMLInputElement;
    expect(campo.value).toBe("3");
    fireEvent.change(campo, { target: { value: "7" } });
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(h.view!.jump.page).toBe(7);
    fireEvent.change(campo, { target: { value: "99" } });
    fireEvent.keyDown(campo, { key: "Enter" });
    expect(h.view!.jump.page).toBe(10);
    fireEvent.change(campo, { target: { value: "5" } });
    fireEvent.blur(campo);
    expect(campo.value).toBe("3");
  });

  it("el tema se elige, llega al visor y se recuerda al volver a abrir", async () => {
    localStorage.clear();
    const { unmount } = render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    abrirAspecto();
    expect(h.view!.theme).toBe("light");
    fireEvent.change(screen.getByRole("combobox", { name: "Tema del lector" }), { target: { value: "sepia" } });
    expect(h.view!.theme).toBe("sepia");
    unmount();
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    abrirAspecto();
    await waitFor(() => expect(h.view!.theme).toBe("sepia"));
    localStorage.clear();
  });

  it("la hoja «Auto» sigue al tema de la app, y el antiguo «Oscuro» guardado pasa a «Auto»", async () => {
    localStorage.setItem("estudio:lector:tema", JSON.stringify("dark"));
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    abrirAspecto();
    await waitFor(() => expect((screen.getByRole("combobox", { name: "Tema del lector" }) as HTMLSelectElement).value).toBe("auto"));
    expect(h.view!.theme).toBe("dark"); // sin elegir, la app es oscura
    act(() => document.documentElement.setAttribute("data-theme", "light"));
    await waitFor(() => expect(h.view!.theme).toBe("light"));
    document.documentElement.removeAttribute("data-theme");
    localStorage.clear();
  });
});

describe("mapa de subrayados", () => {
  it("↑ y ↓ van de un subrayado a otro; si se pasó de página, desde la que se está leyendo", async () => {
    const en = (id: string, page_number: number) => ({ ...HL, id, page_number });
    saved = [en("c", 9), en("a", 2), en("b", 2)];
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    await abrirNotas();
    const pulsar = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
    act(() => h.view!.onPage(2));
    pulsar("Subrayado siguiente");
    expect(h.view!.jump.highlightId).toBe("a");
    pulsar("Subrayado siguiente");
    expect(h.view!.jump.highlightId).toBe("b");
    act(() => h.view!.onPage(5)); // siguió leyendo
    pulsar("Subrayado siguiente");
    expect(h.view!.jump.highlightId).toBe("c");
    act(() => h.view!.onPage(5));
    pulsar("Subrayado anterior");
    expect(h.view!.jump.highlightId).toBe("b");
    act(() => h.view!.onPage(9));
    pulsar("Subrayado anterior");
    expect(h.view!.jump.highlightId).toBe("b");
  });
});

describe("menú de colores", () => {
  it("se maneja con teclado: el primer color recibe el foco, Tab avanza y Enter elige", async () => {
    const pick = vi.fn();
    const nota = vi.fn();
    render(<ColorMenu label="Subrayar la selección" labels={{ ...DEFAULT_LABELS, red: "No entiendo" }} onPick={pick} extras={[{ label: "Nota", onClick: nota }]} />);
    const bar = screen.getByRole("toolbar", { name: "Subrayar la selección" });
    expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "Idea" }));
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
    expect(screen.getByRole("button", { name: "Cita" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Idea" }).getAttribute("aria-pressed")).toBe("false");
  });
});

// Arreglos de la revisión de la fase 5 (revisores, CodeRabbit en el PR #6 y la prueba en el navegador).
const NOTE: Note = { id: "0193f0aa-0000-7000-8000-0000000000c1", subject_id: MATERIA, highlight_id: HL.id, body: "Preguntar en clase", origin: "user", created_at: "", updated_at: "" };
const deferred = <T,>() => {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
};

describe("arreglos de la revisión", () => {
  it("salta cuando cambian ?page= o ?h= con el lector ya abierto (cita o chip del mismo documento)", async () => {
    saved = [HL];
    const { rerender } = render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    expect(h.view!.jump.page).toBe(3);
    h.search = new URLSearchParams("page=12");
    rerender(<Reader id={DOC.id} />);
    await waitFor(() => expect(h.view!.jump.page).toBe(12));
    h.search = new URLSearchParams(`h=${HL.id}`);
    rerender(<Reader id={DOC.id} />);
    await waitFor(() => expect(h.view!.jump.highlightId).toBe(HL.id));
    // Otro clic en la misma referencia: /app/go cambia `t` y el lector vuelve a saltar aunque ?h= sea igual.
    const n = h.view!.jump.n;
    h.search = new URLSearchParams(`h=${HL.id}&t=b`);
    rerender(<Reader id={DOC.id} />);
    await waitFor(() => expect(h.view!.jump.n).toBeGreaterThan(n));
  });

  it("escribir en Buscar (misma URL) no mueve el PDF; elegir un resultado del mismo lugar sí vuelve a él", async () => {
    saved = [HL];
    h.api.listNotes.mockResolvedValue({ items: [{ id: "nota-anclada", highlight_id: HL.id, subject_id: null, body: "n", origin: "user", created_at: "", updated_at: "" }], next_cursor: null });
    const { rerender } = render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    const { n } = h.view!.jump;
    for (const q of ["page=3&buscar=", "page=3&buscar=costo", "page=3"]) {
      h.search = new URLSearchParams(q);
      rerender(<Reader id={DOC.id} />);
    }
    expect(h.view!.jump.n).toBe(n);
    const elegir = (url: string) => act(() => void window.dispatchEvent(new CustomEvent("estudio:resultado", { detail: url })));
    elegir("/app/d/otro?page=9");
    expect(h.view!.jump.n).toBe(n);
    elegir(`/app/d/${DOC.id}?page=3`);
    expect(h.view!.jump).toMatchObject({ page: 3, n: n + 1 });
    elegir("/app/go/highlight/de-otro-pdf");
    expect(h.view!.jump.n).toBe(n + 1);
    elegir(`/app/go/highlight/${HL.id}`);
    expect(h.view!.jump).toMatchObject({ highlightId: HL.id, n: n + 2 });
    elegir("/app/go/note/nota-anclada");
    expect(h.view!.jump).toMatchObject({ highlightId: HL.id, n: n + 3 });
  });

  it("al volver de la caché de Next (Activity) no repite el salto ni recarga encima de lo hecho (CodeRabbit, PR #7)", async () => {
    saved = [HL];
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Reader id={DOC.id} />
      </Activity>
    );
    const { rerender } = render(ui("visible"));
    await screen.findByTestId("visor");
    await waitFor(() => expect(h.api.listNotes).toHaveBeenCalledTimes(1));
    const n = h.view!.jump.n;
    rerender(ui("hidden"));
    rerender(ui("visible"));
    await act(async () => {});
    expect(h.view!.jump.n).toBe(n);
    expect(h.api.listNotes).toHaveBeenCalledTimes(1);
    expect(h.api.listHighlights).toHaveBeenCalledTimes(1);
  });

  it("si la carga del documento falló, al volver de la caché lo reintenta (CodeRabbit, PR #7)", async () => {
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Reader id={DOC.id} />
      </Activity>
    );
    h.api.getDocument.mockRejectedValueOnce(new Error("Sin conexión."));
    const { rerender } = render(ui("visible"));
    await screen.findByText("Sin conexión.");
    rerender(ui("hidden"));
    rerender(ui("visible"));
    await screen.findByTestId("visor");
    expect(screen.queryByText("Sin conexión.")).toBeNull();
  });

  it("avisa del libro abierto y su Sala (asistente y sesión de lectura) y lo quita al salir", async () => {
    const { unmount } = render(<Reader id={DOC.id} />);
    await waitFor(() => expect(h.notifyPageOpen).toHaveBeenCalledWith({ subject_id: MATERIA, page_id: null, reading_id: DOC.reading_id, document_id: DOC.id }));
    unmount();
    expect(h.notifyPageOpen).toHaveBeenLastCalledWith(null);
  });

  it("carga solo las notas del documento; mientras tanto no deja crear notas; si falla, avisa y se reintenta", async () => {
    saved = [HL];
    const carga = deferred<{ items: Note[]; next_cursor: null }>();
    h.api.listNotes.mockReturnValueOnce(carga.promise);
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    expect(h.api.listNotes).toHaveBeenCalledWith({ document_id: DOC.id }, undefined);
    act(() => h.view!.onNote!(HL));
    expect(screen.queryByLabelText("Nueva nota del subrayado")).toBeNull();
    await act(async () => carga.reject(new Error("Sin conexión.")));
    await screen.findByText(/No se pudieron cargar las notas/);
    h.api.listNotes.mockResolvedValueOnce({ items: [NOTE], next_cursor: null });
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await screen.findByLabelText("Nueva nota del subrayado");
    expect(within(screen.getByRole("complementary", { name: "Notas al margen" })).getByText("Preguntar en clase")).toBeTruthy();
  });

  it("«Guardar nota»: sin doble envío, mismo id al reintentar tras un fallo y no borra lo escrito mientras guardaba", async () => {
    saved = [HL];
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onNote!(HL));
    const campo = await screen.findByLabelText("Nueva nota del subrayado");
    fireEvent.change(campo, { target: { value: "Uno" } });
    h.api.createNote.mockRejectedValueOnce(new Error("Sin conexión."));
    fireEvent.click(screen.getByRole("button", { name: "Guardar nota" }));
    await screen.findByText("Sin conexión.");
    const lento = deferred<Note>();
    h.api.createNote.mockReturnValueOnce(lento.promise);
    fireEvent.click(screen.getByRole("button", { name: "Guardar nota" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar nota" }));
    expect(h.api.createNote).toHaveBeenCalledTimes(2);
    const [a, b] = h.api.createNote.mock.calls.map((c) => c[0].id);
    expect(b).toBe(a);
    fireEvent.change(campo, { target: { value: "Uno y algo más" } });
    await act(async () => lento.resolve({ ...NOTE, id: a, body: "Uno" }));
    expect((campo as HTMLTextAreaElement).value).toBe("Uno y algo más");
  });

  it("una edición que responde después de mandar la nota a la papelera no la vuelve a mostrar", async () => {
    saved = [HL];
    h.api.listNotes.mockResolvedValue({ items: [NOTE], next_cursor: null });
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onNote!(HL));
    fireEvent.change(await screen.findByLabelText("Editar nota"), { target: { value: "Otra cosa" } });
    const lento = deferred<Note>();
    h.api.updateNote.mockReturnValueOnce(lento.promise);
    fireEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    h.api.deleteNote.mockResolvedValueOnce(undefined);
    fireEvent.click(within(screen.getByRole("article", { name: "Nota" })).getByRole("button", { name: "Papelera" }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Nota" })).toBeNull());
    await act(async () => lento.resolve({ ...NOTE, body: "Otra cosa" }));
    expect(screen.queryByText("Otra cosa")).toBeNull();
    expect(within(screen.getByRole("complementary", { name: "Notas al margen" })).queryByText(/Preguntar en clase|Otra cosa/)).toBeNull();
  });

  it("mandar a la papelera un subrayado cierra su panel de notas y quita sus notas", async () => {
    saved = [HL];
    h.api.listNotes.mockResolvedValue({ items: [NOTE], next_cursor: null });
    h.api.deleteHighlight.mockResolvedValue(undefined);
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onNote!(HL));
    await screen.findByRole("region", { name: "Notas del subrayado" });
    await act(async () => h.view!.onDelete(HL));
    expect(screen.queryByRole("region", { name: "Notas del subrayado" })).toBeNull();
    expect(screen.queryByText("Preguntar en clase")).toBeNull();
  });

  it("el panel del subrayado muestra sus enlaces y los de sus notas, y deja quitarlos; se abre con «Editar nota» en su tarjeta", async () => {
    saved = [HL];
    h.api.listNotes.mockResolvedValue({ items: [NOTE], next_cursor: null });
    const P = "0193f0aa-0000-7000-8000-0000000000f1";
    h.api.listLinks.mockImplementation(async (type: string) => ({
      items:
        type === "highlight"
          ? [{ id: "0193f0aa-0000-7000-8000-00000000aa01", source_type: "highlight", source_id: HL.id, source_block_id: "", target_type: "page", target_id: P, broken: false, created_at: "", target_label: "Costos fijos" }]
          : [],
    }));
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    await abrirNotas();
    const nota = await within(screen.getByRole("complementary", { name: "Notas al margen" })).findByRole("button", { name: /Preguntar en clase/ });
    const { n } = h.view!.jump;
    fireEvent.click(nota);
    expect(h.view!.selected).toBe(HL.id);
    expect(h.view!.jump.n).toBe(n); // la tarjeta ya está junto a su línea: elegirla no mueve el PDF
    fireEvent.click(screen.getByRole("button", { name: "Editar nota" }));
    const panel = await screen.findByRole("region", { name: "Notas del subrayado" });
    expect((await within(panel).findByRole("link", { name: /Costos fijos/ })).getAttribute("href")).toBe(`/app/p/${P}`);
    expect(h.api.listLinks).toHaveBeenCalledWith("note", NOTE.id);
    fireEvent.click(within(panel).getByRole("button", { name: "Quitar enlace a «Costos fijos»" }));
    await waitFor(() => expect(within(panel).queryByRole("link", { name: /Costos fijos/ })).toBeNull());
    expect(h.api.deleteLink).toHaveBeenCalledWith("0193f0aa-0000-7000-8000-00000000aa01");
  });
});

describe("controles en la píldora", () => {
  it("las notas empiezan cerradas; al llegar a un subrayado, por la URL o con un salto, se abren", async () => {
    saved = [HL];
    const { unmount } = render(<Reader id={DOC.id} />); // ?page=3
    await screen.findByTestId("visor");
    expect(h.view!.margen!.abierto).toBe(false);
    unmount();
    h.search = new URLSearchParams(`h=${HL.id}`);
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    expect(h.view!.margen!.abierto).toBe(true);
  });

  it("en el celular un subrayado de la URL no abre las notas: taparían la hoja", async () => {
    vi.stubGlobal("innerWidth", 390);
    h.search = new URLSearchParams(`h=${HL.id}`);
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    expect(h.view!.margen!.abierto).toBe(false);
    vi.unstubAllGlobals();
  });

  it("«Cuadernos» muestra solo los de este libro", async () => {
    h.api.listAllPages.mockResolvedValue({ items: [{ id: "p1", reading_id: DOC.reading_id, parent_page_id: null, title: "Personajes", position: "a0" }, { id: "p2", reading_id: null, parent_page_id: null, title: "Ajeno", position: "a0" }] });
    render(<Reader id={DOC.id} />);
    await abrirNotas("Cuadernos");
    const seccion = within(screen.getByRole("region", { name: "Cuadernos" }));
    expect((await seccion.findByRole("link")).getAttribute("href")).toBe("/app/p/p1");
  });

  it("«Aspecto» se cierra con Escape y devuelve el foco a su botón", async () => {
    render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    act(() => h.view!.onReady(30));
    const boton = screen.getByRole("button", { name: "Aspecto" });
    fireEvent.click(boton);
    fireEvent.keyDown(screen.getByRole("button", { name: "Acercar" }), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Acercar" })).toBeNull();
    expect(document.activeElement).toBe(boton);
  });
});

describe("posición de lectura", () => {
  it("sin un lugar en la URL abre donde se dejó; al salir guarda sin esperar", async () => {
    h.search = new URLSearchParams();
    const { unmount } = render(<Reader id={DOC.id} />);
    await screen.findByTestId("visor");
    await waitFor(() => expect(h.view!.jump).toMatchObject({ page: 7, offset: 0.25 }));
    act(() => h.view!.onLugar!({ page: 8, offset: 0.1 }, false));
    unmount();
    expect(h.api.savePosition).toHaveBeenCalledExactlyOnceWith(DOC.reading_id, { page: 8, offset: 0.1 });
  });

  it("abrir una cita no cambia el lugar y ofrece volver", async () => {
    const { unmount } = render(<Reader id={DOC.id} />); // ?page=3
    await screen.findByTestId("visor");
    act(() => (h.view!.onReady(30), h.view!.onLugar!({ page: 3, offset: 0 }, h.view!.jump.desvio!)));
    fireEvent.click(await screen.findByRole("button", { name: "Volver a la p. 7" }));
    expect(h.view!.jump).toMatchObject({ page: 7, offset: 0.25 });
    expect(screen.queryByRole("button", { name: /Volver a la p/ })).toBeNull();
    unmount();
    expect(h.api.savePosition).not.toHaveBeenCalled();
  });
});
