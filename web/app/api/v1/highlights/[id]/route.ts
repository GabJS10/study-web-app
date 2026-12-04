import * as highlights from "@/lib/highlights";
import { handle, json, pathId, readJson } from "@/lib/http";

type Ctx = RouteContext<"/api/v1/highlights/[id]">;

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await highlights.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await highlights.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
