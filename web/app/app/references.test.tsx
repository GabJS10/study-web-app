// @vitest-environment jsdom
// Panel «Referencias» y menú @ (fase 5).
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Backlink, MentionResult } from "@/lib/api-types";

const h = vi.hoisted(() => ({ api: { listBacklinks: vi.fn() } }));
vi.mock("@/lib/api-client", () => ({ api: h.api }));
vi.mock("@blocknote/react", () => ({ createReactInlineContentSpec: () => ({}) }));

const { References, hrefFor } = await import("./references");
const { mentionItems, MentionChip, BrokenTargets, latestOnly } = await import("./p/[id]/mention");
afterEach(cleanup);

const B = (x: Partial<Backlink>): Backlink => ({
  link_id: "l1",
  target_type: "highlight",
  target_id: "h",
  source_type: "page",
  source_id: "0193f0aa-0000-7000-8000-0000000000a1",
  source_title: "Apuntes",
  source_block_id: "",
  snippet: "ver el subrayado",
  broken: false,
  ...x,
});

describe("Referencias", () => {
  it("lista lo que enlaza (de varios destinos, sin repetir), con enlace al origen y la marca de enlace roto", async () => {
    h.api.listBacklinks.mockResolvedValue({
      items: [B({ target_type: "document", target_id: "d" }), B({}), B({ link_id: "l2", source_type: "note", source_id: "0193f0aa-0000-7000-8000-0000000000b2", source_title: "Duda", broken: true })],
    });
    render(
      <References
        targets={[
          { type: "document", id: "d" },
          { type: "highlight", id: "h" },
        ]}
      />,
    );
    const roto = await screen.findByRole("link", { name: /Duda.*enlace roto/ });
    expect(roto.getAttribute("href")).toBe("/app/go/note/0193f0aa-0000-7000-8000-0000000000b2");
    expect(screen.getAllByRole("link")).toHaveLength(2);
    expect(screen.getByRole("link", { name: /Apuntes/ }).getAttribute("href")).toBe("/app/p/0193f0aa-0000-7000-8000-0000000000a1");
  });

  it("una sola llamada para todos los destinos, en tandas de 200", async () => {
    h.api.listBacklinks.mockReset().mockResolvedValue({ items: [] });
    const targets = Array.from({ length: 201 }, (_, i) => ({ type: "highlight" as const, id: `h${i}` }));
    render(<References targets={targets} />);
    await screen.findByText("Todavía nada enlaza aquí.");
    expect(h.api.listBacklinks).toHaveBeenCalledTimes(2);
    expect(h.api.listBacklinks.mock.calls.map((c) => c[0].length)).toEqual([200, 1]);
  });

  it("al cambiar los destinos se olvida el error anterior", async () => {
    h.api.listBacklinks.mockReset().mockRejectedValueOnce(new Error("Sin conexión.")).mockResolvedValueOnce({ items: [B({})] });
    const { rerender } = render(<References targets={[{ type: "page", id: "a" }]} />);
    await screen.findByText("Sin conexión.");
    rerender(<References targets={[{ type: "page", id: "b" }]} />);
    await screen.findByRole("link", { name: /Apuntes/ });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("sin referencias muestra el texto vacío", async () => {
    h.api.listBacklinks.mockResolvedValue({ items: [] });
    render(<References targets={[{ type: "page", id: "p" }]} empty="Nada enlaza a esta página." />);
    await screen.findByText("Nada enlaza a esta página.");
  });

  it("hrefFor: página y documento directo; subrayado y nota pasan por /app/go", () => {
    expect(hrefFor("page", "x")).toBe("/app/p/x");
    expect(hrefFor("document", "x")).toBe("/app/d/x");
    expect(hrefFor("highlight", "x")).toBe("/app/go/highlight/x");
  });
});

describe("menú @", () => {
  it("agrupa por tipo en orden y al elegir inserta esa mención", () => {
    const r: MentionResult[] = [
      { type: "highlight", id: "h1", label: "Costo fijo", snippet: "Libro · p. 3" },
      { type: "page", id: "p1", label: "Costos", snippet: "" },
    ];
    const insert = vi.fn();
    const items = mentionItems(r, insert);
    expect(items.map((i) => [i.group, i.title])).toEqual([
      ["Páginas", "Costos"],
      ["Subrayados", "Costo fijo"],
    ]);
    items[1].onItemClick();
    expect(insert).toHaveBeenCalledWith(r[0]);
  });
});

describe("chips de mención", () => {
  it("un chip cuyo destino está en la papelera se ve tachado y lo dice", () => {
    const id = "0193f0aa-0000-7000-8000-0000000000a1";
    render(
      <BrokenTargets.Provider value={new Set([id])}>
        <MentionChip type="page" id={id} label="Apuntes" />
        <MentionChip type="page" id="0193f0aa-0000-7000-8000-0000000000a2" label="Viva" />
      </BrokenTargets.Provider>,
    );
    const roto = screen.getByRole("link", { name: /Apuntes.*en la papelera/ });
    expect(roto.className).toContain("line-through!");
    expect(screen.getByRole("link", { name: "@Viva" }).className).not.toContain("line-through!");
  });

  it("latestOnly: espera entre teclas y solo la última búsqueda llega a pedir", async () => {
    vi.useFakeTimers();
    const f = vi.fn(async (q: string) => [q]);
    const g = latestOnly(f, 200);
    const a = g("c");
    const b = g("co");
    const c = g("cos");
    await act(async () => vi.advanceTimersByTime(200));
    expect(await Promise.all([a, b, c])).toEqual([[], [], ["cos"]]);
    expect(f).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
