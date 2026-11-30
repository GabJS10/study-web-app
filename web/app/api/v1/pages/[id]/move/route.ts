import { handle, json, pathId, readJson } from "@/lib/http";
import * as pages from "@/lib/pages";

export const POST = (req: Request, ctx: RouteContext<"/api/v1/pages/[id]/move">) =>
  handle(req, async (u) => json(await pages.move(u, pathId((await ctx.params).id), await readJson(req))));
