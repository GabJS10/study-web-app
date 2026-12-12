// Sin la cookie de sesión, /app redirige a /login antes de dibujar nada. Así el layout de /app no llega a lanzar
// redirect() en pleno render (el validador de «instant UI» de Next lo marca como error en desarrollo).
// Solo mira que la cookie exista: la sesión de verdad la valida RequireSession (app/app/layout.tsx), que se queda
// para una cookie caducada o falsa.
import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

export function proxy(request: NextRequest) {
  if (getSessionCookie(request)) return;
  // Un enlace del correo vencido vuelve con ?error=INVALID_TOKEN; /login lo explica (docs/auth-adversarial.md, F6).
  const login = new URL("/login", request.url);
  const error = request.nextUrl.searchParams.get("error");
  if (error) login.searchParams.set("error", error);
  return NextResponse.redirect(login);
}

export const config = { matcher: ["/app", "/app/:path*"] };
