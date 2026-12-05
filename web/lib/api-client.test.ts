// Flujo SSE (fase 6): cancelar un pedido no se confunde con «sin conexión».
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError, commandStream } from "./api-client";

afterEach(() => vi.unstubAllGlobals());
const REQ = { id: "x", command: "summarize", source: { type: "page", id: "p" }, tz: "UTC" } as const;

describe("commandStream", () => {
  it("pasa la señal a fetch; cancelado, el error es la cancelación y no «offline»", async () => {
    const fetch = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_, reject) => init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    vi.stubGlobal("fetch", fetch);
    const ac = new AbortController();
    const p = commandStream(REQ, () => {}, ac.signal);
    ac.abort();
    const e = await p.catch((x: unknown) => x);
    expect(fetch.mock.calls[0][1].signal).toBe(ac.signal);
    expect(e).not.toBeInstanceOf(ApiRequestError);
    expect((e as Error).name).toBe("AbortError");
  });

  it("sin señal, una red caída sigue siendo «offline»", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const e = await commandStream(REQ, () => {}).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: "offline" });
  });
});
