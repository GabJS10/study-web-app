import { handle, json, pathId, readJson } from "@/lib/http";
import * as memories from "@/lib/memories";

type Ctx = RouteContext<"/api/v1/memories/[id]">;

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await memories.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await memories.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
