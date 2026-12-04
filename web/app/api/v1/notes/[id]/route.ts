import { handle, json, pathId, readJson } from "@/lib/http";
import * as notes from "@/lib/notes";

type Ctx = RouteContext<"/api/v1/notes/[id]">;

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await notes.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await notes.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
