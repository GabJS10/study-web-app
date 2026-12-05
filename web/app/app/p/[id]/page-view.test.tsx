// @vitest-environment jsdom
// Página del editor (fase 5): no perder lo escrito al navegar y saber qué menciones apuntan a algo en la papelera.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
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
});
