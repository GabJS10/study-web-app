import { handle, json, pathId } from "@/lib/http";
import * as images from "@/lib/images";

export const POST = (req: Request, ctx: RouteContext<"/api/v1/images/[id]/complete">) =>
  handle(req, async (u) => json(await images.complete(u, pathId((await ctx.params).id))));
