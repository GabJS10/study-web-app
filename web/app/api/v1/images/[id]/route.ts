import { handle, pathId } from "@/lib/http";
import * as images from "@/lib/images";

// 302 al enlace firmado: sirve directo en <img src="/api/v1/images/{id}">.
export const GET = (req: Request, ctx: RouteContext<"/api/v1/images/[id]">) =>
  handle(req, async (u) =>
    // new URL(…, req.url): con el emulador la URL es relativa (/_s3/…); con S3 real ya es absoluta.
    Response.redirect(new URL(await images.readUrl(u, pathId((await ctx.params).id)), req.url), 302),
  );
