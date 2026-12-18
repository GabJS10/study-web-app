// Abre un elemento enlazado (chip de mención o referencia) en su lugar exacto: página, lector o lector en el subrayado.
// Así el contenido de la página solo guarda { type, id } y el destino se resuelve al hacer clic.
import type { EntityType } from "@/lib/api-types";
import { auth } from "@/lib/auth";
import { isUuid } from "@/lib/http";
import { ENTITY_TYPES, hrefOf } from "@/lib/links";

export async function GET(req: Request, ctx: RouteContext<"/app/go/[type]/[id]">) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return Response.redirect(new URL("/login", req.url), 307);
  const { type, id } = await ctx.params;
  const href = ENTITY_TYPES.includes(type as EntityType) && isUuid(id) ? await hrefOf(session.user.id, type as EntityType, id) : null;
  if (!href) return new Response("Este elemento no existe, está en la papelera o no tiene un lugar propio.", {
    status: 404,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
  const url = new URL(href, req.url);
  // Cada clic, un destino nuevo: el lector que vuelve de la caché con el mismo ?h= salta igual (reader.tsx, searchKey).
  if (url.searchParams.has("h") || url.searchParams.has("page")) url.searchParams.set("t", Date.now().toString(36));
  return Response.redirect(url, 307);
}
