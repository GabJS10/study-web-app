// Prueba adversarial de la cuenta (12 dic. 2026), lado de la interfaz: el fallo F6 (docs/auth-adversarial.md).
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "../proxy";
import { errorDeEntrada } from "./auth-form";

describe("F6 · un enlace de verificación vencido o inválido explica qué pasó", () => {
  it("Better Auth vuelve a /app?error=INVALID_TOKEN; sin sesión, el proxy no pierde el error al mandar a /login", () => {
    const res = proxy(new NextRequest("http://localhost:3000/app?error=INVALID_TOKEN"));
    expect(new URL(res!.headers.get("location")!).searchParams.get("error")).toBe("INVALID_TOKEN");
  });

  it("el aviso de /login para un error que no viene de Google no habla de Google", () => {
    expect(errorDeEntrada("INVALID_TOKEN")).not.toMatch(/Google/);
  });
});
