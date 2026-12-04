import type { AskEvent } from "@/lib/api-types";
import { prepareAsk, runAsk } from "@/lib/assistant";
import { handle, readJson } from "@/lib/http";

type ErrorData = Extract<AskEvent, { event: "error" }>["data"];

// Respuesta en vivo por SSE (00.2). Los errores de validación, 409 y 429 salen como JSON antes de empezar el stream;
// lo que falle después llega como `event: error`.
export const POST = (req: Request) =>
  handle(req, async (u) => {
    const prepared = await prepareAsk(u, await readJson(req));
    const enc = new TextEncoder();
    // El cliente se fue (cerró el panel o la pestaña): se corta la llamada al modelo y se deja de escribir.
    const gone = new AbortController();
    if (req.signal.aborted) gone.abort();
    req.signal.addEventListener("abort", () => gone.abort(), { once: true });
    const stream = new ReadableStream({
      async start(controller) {
        const send = (e: AskEvent) => {
          if (!gone.signal.aborted) controller.enqueue(enc.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
        };
        try {
          await runAsk(prepared, send, gone.signal);
        } catch (e) {
          const err = e as { code?: ErrorData["code"]; message?: string };
          if (!err.code) console.error(e);
          send({
            event: "error",
            data: err.code ? { code: err.code, message: err.message ?? "" } : { code: "internal_error", message: "Error inesperado." },
          });
        } finally {
          if (!gone.signal.aborted) controller.close();
        }
      },
      cancel: () => gone.abort(),
    });
    return new Response(stream, {
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
    });
  });
