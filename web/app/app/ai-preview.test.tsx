// @vitest-environment jsdom
// Vista previa de los comandos con IA (fase 6): nada entra en la página ni se guarda sin aceptarlo.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Activity, StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CommandEvent, CommandRequest } from "@/lib/api-types";

const h = vi.hoisted(() => ({
  run: null as null | ((req: CommandRequest, on: (e: CommandEvent) => void, signal?: AbortSignal) => Promise<void>),
  api: { createFlashcards: vi.fn(), createQuiz: vi.fn() },
  notify: vi.fn(),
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
  return {
    api: h.api,
    ApiRequestError,
    notifyFlashcardsChanged: h.notify,
    commandStream: (req: CommandRequest, on: (e: CommandEvent) => void, signal?: AbortSignal) => h.run!(req, on, signal),
  };
});
vi.mock("@/lib/mermaid", () => ({ renderMermaid: h.mermaid }));
vi.mock("./assistant", async (original) => ({
  ...(await original<typeof import("./assistant")>()),
  notice: (e: { code: string }) => `cupo: ${e.code}`,
}));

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
    expect(await screen.findByRole("link", { name: /Recordar/ })).toBeTruthy();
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

  it("página muy larga (413): pide dividirla", async () => {
    h.run = async () => {
      throw new ApiRequestError(413, "too_large", "x");
    };
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("La página es muy larga para la IA (más de 6.000 palabras). Divídela en páginas más cortas.");
  });

  it("página vacía: ofrece «Resumir sus referencias» y lo pide con references: true", async () => {
    const sinTexto = () => new ApiRequestError(400, "validation_error", "Datos inválidos.", { fields: { source: "no tiene texto" } });
    const reqs: CommandRequest[] = [];
    h.run = async (req, on) => {
      reqs.push(req);
      if (reqs.length === 1) throw sinTexto();
      if (reqs.length === 2) on(done({ kind: "text", text: "- De las referencias" }));
      else throw sinTexto();
    };
    const onInsert = vi.fn();
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onInsert={onInsert} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("La página está vacía.");
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Resumir sus referencias" }));
    expect(await screen.findByText("Resumen de las referencias")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Insertar" }));
    expect(onInsert).toHaveBeenCalledWith({ kind: "text", text: "- De las referencias" });
    expect(reqs[1].source).toEqual({ type: "page", id: PAGE, references: true });
    expect(reqs[1].id).not.toBe(reqs[0].id);
    cleanup();

    // Sin referencias tampoco: lo dice y no vuelve a ofrecer el botón.
    reqs.length = 2;
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE, references: true }} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Esta página no tiene contenido ni referencias para resumir.");
    expect(screen.queryByRole("button", { name: "Resumir sus referencias" })).toBeNull();
  });

  it("explicar un bloque vacío: ofrece «Explicar sus referencias» y las pide sin block_ids", async () => {
    const reqs: CommandRequest[] = [];
    h.run = async (req, on) => {
      reqs.push(req);
      if (reqs.length !== 2) throw new ApiRequestError(400, "validation_error", "Datos inválidos.", { fields: { source: "no tiene texto" } });
      on(done({ kind: "text", text: "Las referencias tratan de…" }));
    };
    render(<AiPreview command="explain" source={{ type: "page", id: PAGE, block_ids: ["b1"] }} onInsert={() => {}} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("No hay texto para explicar aquí.");
    fireEvent.click(screen.getByRole("button", { name: "Explicar sus referencias" }));
    expect(await screen.findByText("Explicación de las referencias")).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Insertar" })).toBeTruthy();
    expect(reqs[1].source).toEqual({ type: "page", id: PAGE, references: true });
    cleanup();

    render(<AiPreview command="explain" source={{ type: "page", id: PAGE, references: true }} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Esta página no tiene referencias para explicar.");
    expect(screen.queryByRole("button", { name: "Explicar sus referencias" })).toBeNull();
  });

  it("mapa que no se puede dibujar: muestra el error y no ofrece «Insertar»", async () => {
    h.mermaid.mockRejectedValue(new Error("Parse error"));
    h.run = async (_req, on) => on(done({ kind: "mermaid", code: "mindmap\n  ((roto" }));
    render(<AiPreview command="mindmap" source={{ type: "page", id: PAGE }} onInsert={() => {}} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Parse error");
    expect(screen.queryByRole("button", { name: "Insertar" })).toBeNull();
  });
});

/** Un pedido que no termina hasta que la prueba lo diga; registra su señal. */
function pending() {
  const calls: { req: CommandRequest; on: (e: CommandEvent) => void; signal?: AbortSignal; end: () => void }[] = [];
  h.run = (req, on, signal) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ req, on, signal, end: resolve });
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
  return calls;
}

describe("AiPreview (revisión de la interfaz)", () => {
  it("«Volver a generar» quita las tarjetas anteriores y cancela el pedido viejo", async () => {
    const calls = pending();
    render(<AiPreview command="flashcards" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    calls[0].on(done({ kind: "flashcards", items: [{ front: "Vieja", back: "v" }] }));
    calls[0].end();
    fireEvent.click(await screen.findByRole("button", { name: "Volver a generar" }));
    expect(screen.queryByDisplayValue("Vieja")).toBeNull();
    expect(screen.queryByRole("button", { name: /Guardar/ })).toBeNull();
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].req.id).not.toBe(calls[0].req.id);
  });

  it("«Volver a generar» de un quiz quita el quiz anterior", async () => {
    const calls = pending();
    render(<AiPreview command="quiz" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    calls[0].on(done({ kind: "quiz", title: "Viejo", questions: [{ prompt: "¿P?", options: ["a", "b", "c", "d"], answer: 0, explanation: "e", quote: "q" }] }));
    calls[0].end();
    fireEvent.click(await screen.findByRole("button", { name: "Volver a generar" }));
    expect(screen.queryByDisplayValue("Viejo")).toBeNull();
    expect(screen.queryByRole("button", { name: "Guardar quiz" })).toBeNull();
  });

  it("«Descartar» y desmontar cancelan el pedido, y la cancelación no se muestra como error", async () => {
    const calls = pending();
    const onClose = vi.fn();
    const { unmount } = render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={onClose} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "Descartar" }));
    expect(calls[0].signal?.aborted).toBe(true);
    expect(onClose).toHaveBeenCalled();
    await Promise.resolve();
    expect(screen.queryByRole("alert")).toBeNull();
    unmount();

    const calls2 = pending();
    const r = render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    await waitFor(() => expect(calls2).toHaveLength(1));
    r.unmount();
    await waitFor(() => expect(calls2[0].signal?.aborted).toBe(true));
  });

  it("con StrictMode el pedido no se cancela al montar", async () => {
    const calls = pending();
    render(
      <StrictMode>
        <AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />
      </StrictMode>,
    );
    await waitFor(() => expect(calls).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 5));
    expect(calls[0].signal?.aborted).toBe(false);
    calls[0].on(done({ kind: "text", text: "Hecho" }));
    expect(await screen.findByText("Hecho")).toBeTruthy();
  });

  it("si no se pudo guardar la página antes, avisa y no corre el comando", async () => {
    const run = vi.fn(async () => {});
    h.run = run;
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} prepare={() => Promise.reject(new Error("409"))} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toBe("Guarda la página antes de usar la IA.");
    expect(run).not.toHaveBeenCalled();
  });

  it("«Guardar como nota» reintentado usa el mismo id; otro resultado, otro id", async () => {
    const onSaveNote = vi.fn().mockRejectedValueOnce(new Error("red")).mockResolvedValue({});
    const calls = pending();
    render(<AiPreview command="explain" source={{ type: "highlight", id: PAGE }} onSaveNote={onSaveNote} onClose={() => {}} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    calls[0].on(done({ kind: "text", text: "Uno" }));
    fireEvent.click(await screen.findByRole("button", { name: "Guardar como nota" }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Guardar como nota" }));
    await waitFor(() => expect(onSaveNote).toHaveBeenCalledTimes(2));
    expect(onSaveNote.mock.calls[1][1]).toBe(onSaveNote.mock.calls[0][1]);
    expect(onSaveNote.mock.calls[0][1]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("al terminar el foco pasa al panel, y Escape descarta", async () => {
    const onClose = vi.fn();
    const calls = pending();
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={onClose} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    calls[0].on(done({ kind: "text", text: "Hecho" }));
    const panel = screen.getByRole("region", { name: "Resumen con IA" });
    await waitFor(() => expect(document.activeElement).toBe(panel));
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("si la respuesta se corta sin «done» ni «error», muestra un error con «Reintentar»", async () => {
    h.run = async (_req, on) => on({ event: "token", data: { text: "a medias" } });
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toContain("se cortó");
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy();
  });

  it("estado: «Leyendo tu página…» y luego «Generando…»", async () => {
    const calls = pending();
    render(<AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    await waitFor(() => expect(calls).toHaveLength(1));
    calls[0].on({ event: "status", data: { stage: "reading" } });
    expect(await screen.findByText("Leyendo tu página…")).toBeTruthy();
    calls[0].on({ event: "status", data: { stage: "generating" } });
    expect(await screen.findByText("Generando…")).toBeTruthy();
  });

  it("ruta oculta (Activity) a medio pedido: se cancela, y al volver se pide de nuevo con el mismo id", async () => {
    const calls = pending();
    const ui = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <AiPreview command="summarize" source={{ type: "page", id: PAGE }} onClose={() => {}} />
      </Activity>
    );
    const r = render(ui("visible"));
    await waitFor(() => expect(calls).toHaveLength(1));
    r.rerender(ui("hidden"));
    await waitFor(() => expect(calls[0].signal?.aborted).toBe(true));
    r.rerender(ui("visible"));
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1].req.id).toBe(calls[0].req.id);
    calls[1].on(done({ kind: "text", text: "Hecho" }));
    expect(await screen.findByText("Hecho")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("el mapa se dibuja aunque llegue después de que termina el pedido", async () => {
    h.mermaid.mockImplementation(() => new Promise((r) => setTimeout(() => r("<svg data-ok></svg>"), 10)));
    h.run = async (_req, on) => on(done({ kind: "mermaid", code: "mindmap\n  root" }));
    render(<AiPreview command="mindmap" source={{ type: "page", id: PAGE }} onInsert={() => {}} onClose={() => {}} />);
    expect(await screen.findByRole("button", { name: "Insertar" })).toBeTruthy();
  });

  it("mientras se guarda, las tarjetas y el quiz no se pueden editar (lo guardado es lo que se ve)", async () => {
    h.api.createFlashcards.mockReturnValue(new Promise(() => {}));
    h.run = async (_req, on) => on(done({ kind: "flashcards", items: [{ front: "F", back: "B" }] }));
    const r = render(<AiPreview command="flashcards" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Guardar 1 tarjeta" }));
    await waitFor(() => expect((screen.getByLabelText("Frente de la tarjeta 1") as HTMLTextAreaElement).matches(":disabled")).toBe(true));
    expect((screen.getByRole("button", { name: "Quitar la tarjeta 1" }) as HTMLButtonElement).matches(":disabled")).toBe(true);
    r.unmount();

    h.api.createQuiz.mockReturnValue(new Promise(() => {}));
    h.run = async (_req, on) => on(done({ kind: "quiz", title: "T", questions: [{ prompt: "¿P?", options: ["a", "b", "c", "d"], answer: 0, explanation: "e", quote: "una cita suficientemente larga" }] }));
    render(<AiPreview command="quiz" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Guardar quiz" }));
    await waitFor(() => expect((screen.getByDisplayValue("T") as HTMLInputElement).matches(":disabled")).toBe(true));
    expect((screen.getByRole("button", { name: "Quitar la pregunta 1" }) as HTMLButtonElement).matches(":disabled")).toBe(true);
  });

  it("guardar tarjetas avisa a la barra lateral", async () => {
    h.notify.mockClear();
    h.api.createFlashcards.mockResolvedValue({ items: [] });
    h.run = async (_req, on) => on(done({ kind: "flashcards", items: [{ front: "F", back: "B" }] }));
    render(<AiPreview command="flashcards" source={{ type: "page", id: PAGE }} onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Guardar 1 tarjeta" }));
    await waitFor(() => expect(h.notify).toHaveBeenCalled());
  });
});

describe("plainText", () => {
  it("quita las marcas de markdown y deja viñetas legibles", async () => {
    const { plainText } = await import("./ai-preview");
    expect(plainText("## Título\n**El Hombre** de *Piltdown*:\n- **Quién:** Dawson\n  * sub\n2 * 3 = 6")).toBe("Título\nEl Hombre de Piltdown:\n• Quién: Dawson\n  • sub\n2 * 3 = 6");
  });
});
