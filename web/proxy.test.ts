import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { proxy } from "./proxy";

it("sin la cookie de sesión manda /app a /login; con ella deja pasar", () => {
  const sin = proxy(new NextRequest("http://localhost:3000/app/buscar"));
  expect(sin?.status).toBe(307);
  expect(sin?.headers.get("location")).toBe("http://localhost:3000/login");
  const con = new NextRequest("http://localhost:3000/app/buscar", { headers: { cookie: "better-auth.session_token=x" } });
  expect(proxy(con)).toBeUndefined();
});
