import { handle, json, pathId, readJson } from "@/lib/http";
import * as pages from "@/lib/pages";

type Ctx = RouteContext<"/api/v1/pages/[id]">;

export const GET = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await pages.get(u, pathId((await ctx.params).id))));

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await pages.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await pages.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
