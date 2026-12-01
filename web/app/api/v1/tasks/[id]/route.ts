import { handle, json, pathId, readJson } from "@/lib/http";
import * as tasks from "@/lib/tasks";

type Ctx = RouteContext<"/api/v1/tasks/[id]">;

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await tasks.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await tasks.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
