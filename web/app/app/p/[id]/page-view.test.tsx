// @vitest-environment jsdom
// Página del editor (fase 5): no perder lo escrito al navegar y saber qué menciones apuntan a algo en la papelera.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Page } from "@/lib/api-types";

type EditorProps = { onChange: (c: unknown[]) => void; broken?: ReadonlySet<string> };
const h = vi.hoisted(() => ({
  editor: null as null | EditorProps,
  api: { getPage: vi.fn(), updatePage: vi.fn(), listLinks: vi.fn() },
}));
vi.mock("next/dynamic", () => ({
  default: () => (p: EditorProps) => {
    h.editor = p;
    return <div data-testid="editor" />;
  },
}));
vi.mock("@/lib/api-client", () => ({ api: h.api, ApiRequestError: class extends Error {}, notifyPagesChanged: () => {} }));
vi.mock("../../pomodoro", () => ({ notifyPageOpen: () => {} }));
vi.mock("../../references", () => ({ References: () => null }));

const { PageView } = await import("./page-view");
afterEach(cleanup);

const ID = "0193f0aa-0000-7000-8000-0000000000p1";
const PAGE: Page = { id: ID, subject_id: "s", parent_page_id: null, title: "Cap 1", icon: null, position: "a0", updated_at: "", content: [], version: 1 };
const ROTO = "0193f0aa-0000-7000-8000-0000000000n1";

describe("PageView", () => {
  it("al salir de la página (navegación del cliente) guarda en el acto lo que estaba esperando", async () => {
    h.api.getPage.mockResolvedValue(PAGE);
    h.api.updatePage.mockResolvedValue({ version: 2, updated_at: "" });
    h.api.listLinks.mockResolvedValue({ items: [] });
    const { unmount } = render(<PageView id={ID} />);
    await screen.findByTestId("editor");
    const content = [{ id: "b1", type: "paragraph", content: [] }];
    act(() => h.editor!.onChange(content));
    unmount();
    expect(h.api.updatePage).toHaveBeenCalledWith(ID, { base_version: 1, content });
  });

  it("pasa al editor los destinos rotos de sus menciones y los vuelve a pedir tras guardar", async () => {
    h.api.getPage.mockResolvedValue(PAGE);
    h.api.updatePage.mockResolvedValue({ version: 2, updated_at: "" });
    h.api.listLinks.mockResolvedValue({
      items: [{ id: "l", source_type: "page", source_id: ID, source_block_id: "b1", target_type: "note", target_id: ROTO, broken: true, created_at: "", target_label: "x" }],
    });
    render(<PageView id={ID} />);
    await screen.findByTestId("editor");
    await waitFor(() => expect(h.editor!.broken?.has(ROTO)).toBe(true));
    expect(h.api.listLinks).toHaveBeenCalledWith("page", ID);
    const calls = h.api.listLinks.mock.calls.length;
    vi.useFakeTimers();
    act(() => h.editor!.onChange([]));
    await act(async () => vi.advanceTimersByTime(1000));
    vi.useRealTimers();
    await waitFor(() => expect(h.api.listLinks.mock.calls.length).toBeGreaterThan(calls));
  });

  it("al volver de la caché de Next recarga después del guardado pendiente, y no si quedó algo sin guardar (CodeRabbit, PR #7)", async () => {
    h.api.getPage.mockReset().mockResolvedValue(PAGE);
    h.api.listLinks.mockResolvedValue({ items: [] });
    let fin!: (v: { version: number; updated_at: string }) => void;
    h.api.updatePage.mockReset().mockReturnValueOnce(new Promise((r) => (fin = r)));
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <PageView id={ID} />
      </Activity>
    );
    const { rerender } = render(ui("visible"));
    await screen.findByTestId("editor");
    act(() => h.editor!.onChange([{ id: "b1", type: "paragraph", content: [] }]));
    rerender(ui("hidden")); // sale: el guardado arranca
    rerender(ui("visible"));
    await act(async () => {});
    expect(h.api.getPage).toHaveBeenCalledTimes(1); // no recarga con el guardado en curso
    await act(async () => fin({ version: 2, updated_at: "" }));
    await waitFor(() => expect(h.api.getPage).toHaveBeenCalledTimes(2));
    // Si el guardado falla, lo escrito no se pisa con una recarga.
    h.api.updatePage.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "offline" }));
    act(() => h.editor!.onChange([]));
    rerender(ui("hidden"));
    rerender(ui("visible"));
    await act(async () => {});
    expect(h.api.getPage).toHaveBeenCalledTimes(2);
  });

  it("una respuesta vieja de los enlaces rotos no pisa a una más nueva (CodeRabbit, PR #7)", async () => {
    h.api.getPage.mockResolvedValue(PAGE);
    h.api.updatePage.mockResolvedValue({ version: 2, updated_at: "" });
    const link = { id: "l", source_type: "page", source_id: ID, source_block_id: "b1", target_type: "note", target_id: ROTO, broken: true, created_at: "", target_label: "x" };
    let vieja!: (v: unknown) => void;
    h.api.listLinks.mockReset().mockReturnValueOnce(new Promise((r) => (vieja = r))).mockResolvedValueOnce({ items: [] });
    render(<PageView id={ID} />);
    await screen.findByTestId("editor");
    vi.useFakeTimers();
    act(() => h.editor!.onChange([]));
    await act(async () => vi.advanceTimersByTime(1000));
    vi.useRealTimers();
    await waitFor(() => expect(h.api.listLinks).toHaveBeenCalledTimes(2));
    await act(async () => vieja({ items: [link] }));
    expect(h.editor!.broken?.has(ROTO)).toBe(false);
  });
});
