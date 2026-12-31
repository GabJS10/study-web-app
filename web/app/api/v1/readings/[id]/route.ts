import { handle, json, pathId, readJson } from "@/lib/http";
import * as readings from "@/lib/readings";

type Ctx = RouteContext<"/api/v1/readings/[id]">;

export const GET = (req: Request, ctx: Ctx) => handle(req, async (u) => json(await readings.get(u, pathId((await ctx.params).id))));

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await readings.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await readings.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
