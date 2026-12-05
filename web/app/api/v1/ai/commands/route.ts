import type { CommandEvent } from "@/lib/api-types";
import { prepareCommand, runCommand } from "@/lib/commands";
import { handle, readJson } from "@/lib/http";

type ErrorData = Extract<CommandEvent, { event: "error" }>["data"];

// Comandos con IA por SSE (fase 6), con el mismo patrón que /assistant/ask: validación, 404, 409, 413 y 429 salen como
// JSON antes de empezar el stream; lo que falle después llega como `event: error`. No guarda nada: devuelve un borrador.
export const POST = (req: Request) =>
  handle(req, async (u) => {
    const prepared = await prepareCommand(u, await readJson(req));
    const enc = new TextEncoder();
    const gone = new AbortController();
    if (req.signal.aborted) gone.abort();
    req.signal.addEventListener("abort", () => gone.abort(), { once: true });
    const stream = new ReadableStream({
      async start(controller) {
        const send = (e: CommandEvent) => {
          if (!gone.signal.aborted) controller.enqueue(enc.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
        };
        try {
          await runCommand(prepared, send, gone.signal);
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
