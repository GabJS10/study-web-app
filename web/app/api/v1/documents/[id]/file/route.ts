import * as documents from "@/lib/documents";
import { handle, pathId } from "@/lib/http";

// 302 al enlace firmado: el navegador abre el PDF (con #page=N, en esa página).
export const GET = (req: Request, ctx: RouteContext<"/api/v1/documents/[id]/file">) =>
  handle(req, async (u) =>
    // new URL(…, req.url): con el emulador la URL es relativa (/_s3/…); con S3 real ya es absoluta.
    Response.redirect(new URL(await documents.fileUrl(u, pathId((await ctx.params).id)), req.url), 302),
  );
