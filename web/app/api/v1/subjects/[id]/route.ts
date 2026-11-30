import { handle, json, pathId, readJson } from "@/lib/http";
import * as subjects from "@/lib/subjects";

type Ctx = RouteContext<"/api/v1/subjects/[id]">;

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await subjects.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await subjects.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
