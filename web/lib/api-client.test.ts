// Flujo SSE (fase 6): cancelar un pedido no se confunde con «sin conexión».
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiRequestError, commandStream, uploadDocument } from "./api-client";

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

describe("uploadDocument", () => {
  const PDF = new File(["%PDF-1234"], "cap.pdf", { type: "application/pdf" });
  /** XHR de mentira: al enviar, informa la mitad y el total, y termina con `fin`. */
  const conXhr = (fin: (x: { status: number; onload(): void; onerror(): void }) => void) => {
    const api = vi.fn(async (url: string) =>
      Response.json(url.endsWith("/upload-url") ? { upload_url: "http://s3/x", method: "PUT", headers: { "Content-Type": "application/pdf" } } : { status: "processing" }),
    );
    vi.stubGlobal("fetch", api);
    vi.stubGlobal(
      "XMLHttpRequest",
      class {
        upload = { onprogress: (e: { loaded: number }) => void e };
        status = 0;
        onload() {}
        onerror() {}
        open() {}
        setRequestHeader() {}
        send(f: File) {
          this.upload.onprogress({ loaded: f.size / 2 });
          this.upload.onprogress({ loaded: f.size });
          fin(this);
        }
      },
    );
    return () => api.mock.calls.some(([url]) => url.endsWith("/complete"));
  };

  it("informa el avance y confirma la subida", async () => {
    const confirmado = conXhr((x) => ((x.status = 200), x.onload()));
    const avance: number[] = [];
    await uploadDocument(PDF, "s1", (n) => avance.push(n));
    expect(avance).toEqual([50, 100]);
    expect(confirmado()).toBe(true);
  });

  it("si S3 la rechaza o se corta la red, falla con su motivo y no confirma", async () => {
    const rechazo = conXhr((x) => ((x.status = 403), x.onload()));
    await expect(uploadDocument(PDF, "s1", () => {})).rejects.toThrow("falló (403)");
    expect(rechazo()).toBe(false);
    const corte = conXhr((x) => x.onerror());
    await expect(uploadDocument(PDF, "s1", () => {})).rejects.toMatchObject({ code: "offline" });
    expect(corte()).toBe(false);
  });

  it("reintentar una subida que sí se confirmó termina bien, sin subir otra vez", async () => {
    const doc = { id: "d1", status: "processing", bytes: PDF.size };
    const api = vi.fn(async (url: string) =>
      url.endsWith("/upload-url") ? Response.json({ error: { code: "id_conflict", message: "Ese ID ya existe con otros datos." } }, { status: 409 }) : Response.json(doc),
    );
    vi.stubGlobal("fetch", api);
    await expect(uploadDocument(PDF, null, () => {}, "d1")).resolves.toBe("d1");
    expect(api).toHaveBeenCalledTimes(2);
    doc.status = "uploading"; // el conflicto es otro
    await expect(uploadDocument(PDF, null, () => {}, "d1")).rejects.toMatchObject({ code: "id_conflict" });
  });
});
