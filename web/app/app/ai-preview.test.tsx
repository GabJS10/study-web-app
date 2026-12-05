// @vitest-environment jsdom
// Vista previa de los comandos con IA (fase 6): nada entra en la página ni se guarda sin aceptarlo.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandEvent, CommandRequest } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  run: null as null | ((req: CommandRequest, on: (e: CommandEvent) => void) => Promise<void>),
  api: { createFlashcards: vi.fn(), createQuiz: vi.fn() },
  mermaid: vi.fn(),
}));
vi.mock("@/lib/api-client", () => {
  class ApiRequestError extends Error {
    constructor(
      public status: number,
      public code: string,
      message: string,
      public details?: Record<string, unknown>,
    ) {
      super(message);
    }
  }
  return { api: h.api, ApiRequestError, commandStream: (req: CommandRequest, on: (e: CommandEvent) => void) => h.run!(req, on) };
});
vi.mock("@/lib/mermaid", () => ({ renderMermaid: h.mermaid }));
vi.mock("./assistant", () => ({ notice: (e: { code: string }) => `cupo: ${e.code}` }));

const { AiPreview } = await import("./ai-preview");
const { ApiRequestError } = await import("@/lib/api-client");
afterEach(cleanup);

const PAGE = "0193f0aa-0000-7000-8000-0000000000p1";
const done = (result: unknown): CommandEvent => ({ event: "done", data: { result, quota: null } as never });

describe("AiPreview", () => {
  it("texto en vivo; «Insertar» lo entrega al editor y «Descartar» no toca nada", async () => {
    const onInsert = vi.fn();
    const onClose = vi.fn();
    h.run = async (req, on) => {
      expect(req).toMatchObject({ command: "summarize", source: { type: "page", id: PAGE } });
      on({ event: "status", data: { stage: "generating" } });
      on({ event: "token", data: { text: "- Punto de " } });
      on({ event: "token", data: { text: "equilibrio" } });
      on(done({ kind: "text", text: "- Punto de equilibrio" }));
    };
    const { unmount } = render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onInsert={onInsert} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Insertar" }));
    expect(onInsert).toHaveBeenCalledWith({ kind: "text", text: "- Punto de equilibrio" });
    unmount();

    const onInsert2 = vi.fn();
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onInsert={onInsert2} onClose={onClose} />);
    fireEvent.click(await screen.findByRole("button", { name: "Descartar" }));
    expect(onClose).toHaveBeenCalled();
    expect(onInsert2).not.toHaveBeenCalled();
  });

  it("con StrictMode (efecto doble) pide una sola vez y el resultado igual llega", async () => {
    const run = vi.fn(async (_req: CommandRequest, on: (e: CommandEvent) => void) => {
      await Promise.resolve();
      on(done({ kind: "text", text: "Hecho" }));
    });
    h.run = run;
    render(
      <StrictMode>
        <AiPreview command="explain" source={{ type: "page", id: PAGE }} onInsert={() => {}} onClose={() => {}} />
      </StrictMode>,
    );
    expect(await screen.findByText("Hecho")).toBeTruthy();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("tarjetas: se editan y se quitan antes de guardar; solo se guardan las que quedan, con su origen", async () => {
    h.api.createFlashcards.mockResolvedValue({ items: [] });
    h.run = async (_req, on) =>
      on(
        done({
          kind: "flashcards",
          items: [
            { front: "¿Qué es el PE?", back: "Ventas sin ganancia" },
            { front: "Mala", back: "Quitar" },
          ],
        }),
      );
    render(<AiPreview command="flashcards" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    const frente = await screen.findByLabelText("Frente de la tarjeta 1");
    fireEvent.change(frente, { target: { value: "¿Qué es el punto de equilibrio?" } });
    fireEvent.click(screen.getByRole("button", { name: "Quitar la tarjeta 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Guardar 1 tarjeta" }));
    await waitFor(() => expect(h.api.createFlashcards).toHaveBeenCalled());
    const items = h.api.createFlashcards.mock.calls[0][0].items;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ front: "¿Qué es el punto de equilibrio?", back: "Ventas sin ganancia", page_id: PAGE, origin: "ai" });
    expect(await screen.findByRole("link", { name: /Repaso/ })).toBeTruthy();
  });

  it("sin cupo: muestra el aviso y no ofrece insertar", async () => {
    const onInsert = vi.fn();
    h.run = async () => {
      throw new ApiRequestError(429, "rate_limited", "x", { weekly_used: 500, weekly_limit: 500 });
    };
    render(<AiPreview command="explain" source={{ type: "page", id: PAGE }} onInsert={onInsert} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("cupo: rate_limited");
    expect(screen.queryByRole("button", { name: "Insertar" })).toBeNull();
    expect(onInsert).not.toHaveBeenCalled();
  });

  it("página muy larga (413): pide elegir bloques", async () => {
    h.run = async () => {
      throw new ApiRequestError(413, "too_large", "x");
    };
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("elige algunos bloques");
  });

  it("mapa que no se puede dibujar: muestra el error y no ofrece «Insertar»", async () => {
    h.mermaid.mockRejectedValue(new Error("Parse error"));
    h.run = async (_req, on) => on(done({ kind: "mermaid", code: "mindmap\n  ((roto" }));
    render(<AiPreview command="mindmap" source={{ type: "page", id: PAGE }} onInsert={() => {}} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Parse error");
    expect(screen.queryByRole("button", { name: "Insertar" })).toBeNull();
  });
});

describe("plainText", () => {
  it("quita las marcas de markdown y deja viñetas legibles", async () => {
    const { plainText } = await import("./ai-preview");
    expect(plainText("## Título\n**El Hombre** de *Piltdown*:\n- **Quién:** Dawson\n  * sub\n2 * 3 = 6")).toBe("Título\nEl Hombre de Piltdown:\n• Quién: Dawson\n  • sub\n2 * 3 = 6");
  });
});
