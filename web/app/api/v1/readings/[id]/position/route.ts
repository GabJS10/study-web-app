import { handle, json, pathId, readJson } from "@/lib/http";
import * as readings from "@/lib/readings";

export const PUT = (req: Request, ctx: RouteContext<"/api/v1/readings/[id]/position">) =>
  handle(req, async (u) => json(await readings.savePosition(u, pathId((await ctx.params).id), await readJson(req))));
