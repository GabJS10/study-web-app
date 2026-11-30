import { handle, pathId } from "@/lib/http";
import * as images from "@/lib/images";

// 302 al enlace firmado: sirve directo en <img src="/api/v1/images/{id}">.
export const GET = (req: Request, ctx: RouteContext<"/api/v1/images/[id]">) =>
  handle(req, async (u) => Response.redirect(await images.readUrl(u, pathId((await ctx.params).id)), 302));
