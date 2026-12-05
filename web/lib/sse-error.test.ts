// Errores dentro de un stream SSE (revisión de la fase 6): solo los ApiErr muestran su código y mensaje.
import { describe, expect, it, vi } from "vitest";
import { ApiErr, sseError } from "./http";

describe("sseError", () => {
  it("un ApiErr pasa tal cual; un error de pg o de Node se vuelve internal_error sin detalles", () => {
    expect(sseError(new ApiErr(503, "ai_unavailable", "Sin IA."))).toEqual({ code: "ai_unavailable", message: "Sin IA." });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const pg = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5433"), { code: "ECONNREFUSED" });
    expect(sseError(pg)).toEqual({ code: "internal_error", message: "Error inesperado." });
    expect(log).toHaveBeenCalledWith(pg);
  });
});
