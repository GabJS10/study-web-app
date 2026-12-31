// @vitest-environment jsdom
// Lo que se saca de un PDF: color y autor, y que no pise lo que ya hay. El dibujo real se mira en el navegador.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ api: { getReading: vi.fn(), updateReading: vi.fn() }, uploadImage: vi.fn(), notify: vi.fn() }));
vi.mock("@/lib/api-client", () => ({ api: h.api, uploadImage: h.uploadImage, notifyLibraryChanged: h.notify }));
const { autorDe, colorDominante, completarLibro } = await import("./portada-pdf");

const px = (...grupos: [number, number, number, number][]) => grupos.flatMap(([n, r, g, b]) => Array.from({ length: n }, () => [r, g, b, 255]).flat());

describe("colorDominante", () => {
  it("ignora papel y tinta; un bloque vivo gana a un fondo apagado", () => {
    expect(colorDominante(px([900, 255, 255, 255], [50, 0, 0, 0], [50, 200, 30, 30]))).toBe("#c81e1e");
    expect(colorDominante(px([600, 150, 120, 110], [400, 20, 60, 220]))).toBe("#143cdc");
  });
  it("sin color suficiente, null", () => {
    expect(colorDominante(px([1000, 250, 250, 250], [100, 90, 90, 90], [2, 255, 0, 0]))).toBeNull();
    expect(colorDominante([])).toBeNull();
  });
  it("el rojo no se parte en dos matices", () => {
    expect(colorDominante(px([50, 200, 0, 20], [50, 200, 20, 0], [60, 0, 0, 200]))).toBe("#c80a0a");
  });
});

it("autorDe limpia el nombre y descarta lo que no lo es", () => {
  expect(autorDe("  Galileo\u0000 \n Galilei ")).toBe("Galileo Galilei");
  for (const x of [undefined, "", "User", "Microsoft Office User", "Administrador", "ana@ejemplo.com", "x".repeat(301)]) expect(autorDe(x)).toBeNull();
});

describe("completarLibro", () => {
  const datos = { data: new Uint8ClampedArray(px([10, 200, 30, 30])) };
  const pdf = {
    getPage: async () => ({ getViewport: ({ scale }: { scale: number }) => ({ width: 400 * scale, height: 600 * scale }), render: () => ({ promise: Promise.resolve() }) }),
    getMetadata: async () => ({ info: { Author: "Juan Rulfo" } }),
  } as unknown as Parameters<typeof completarLibro>[0];
  beforeEach(() => {
    vi.clearAllMocks();
    h.api.updateReading.mockResolvedValue({});
    h.uploadImage.mockResolvedValue("");
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: () => {}, getImageData: () => datos })) as never;
    HTMLCanvasElement.prototype.toBlob = (cb) => cb(new Blob(["x"], { type: "image/webp" }));
  });

  it("guarda color y autor, y luego la portada", async () => {
    h.api.getReading.mockResolvedValue({ cover_url: null, author: null });
    await completarLibro(pdf, "l1");
    expect(h.api.updateReading).toHaveBeenCalledExactlyOnceWith("l1", { cover_color: "#c81e1e", author_if_empty: "Juan Rulfo" });
    expect(h.uploadImage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "image/webp" }), { reading_id: "l1" });
    expect(h.api.updateReading.mock.invocationCallOrder[0]).toBeLessThan(h.uploadImage.mock.invocationCallOrder[0]);
  });

  it("dos a la vez son una sola, y si falla se puede repetir", async () => {
    h.api.getReading.mockResolvedValue({ cover_url: null });
    h.uploadImage.mockRejectedValueOnce(new Error("Sin conexión"));
    const [a, b] = [completarLibro(pdf, "l1"), completarLibro(pdf, "l1")];
    await expect(a).rejects.toThrow("Sin conexión");
    await expect(b).rejects.toThrow("Sin conexión");
    expect(h.uploadImage).toHaveBeenCalledOnce();
    await completarLibro(pdf, "l1");
    expect(h.uploadImage).toHaveBeenCalledTimes(2);
  });

  it("no hace nada si ya hay portada", async () => {
    h.api.getReading.mockResolvedValue({ cover_url: "/x", author: null });
    await completarLibro(pdf, "l1");
    expect([h.api.updateReading.mock.calls.length, h.uploadImage.mock.calls.length]).toEqual([0, 0]);
  });
});
