import * as flashcards from "@/lib/flashcards";
import { handle, json, pathId, readJson } from "@/lib/http";

type Ctx = RouteContext<"/api/v1/flashcards/[id]">;

export const PATCH = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => json(await flashcards.update(u, pathId((await ctx.params).id), await readJson(req))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await flashcards.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
