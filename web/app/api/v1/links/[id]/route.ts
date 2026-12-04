import { handle, pathId } from "@/lib/http";
import * as links from "@/lib/links";

export const DELETE = (req: Request, ctx: RouteContext<"/api/v1/links/[id]">) =>
  handle(req, async (u) => {
    await links.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
