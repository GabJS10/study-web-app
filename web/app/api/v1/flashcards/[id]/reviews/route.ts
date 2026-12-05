import * as flashcards from "@/lib/flashcards";
import { handle, json, pathId, readJson } from "@/lib/http";

export const POST = (req: Request, ctx: RouteContext<"/api/v1/flashcards/[id]/reviews">) =>
  handle(req, async (u) => {
    const { created, ...r } = await flashcards.review(u, pathId((await ctx.params).id), await readJson(req));
    return json(r, created ? 201 : 200);
  });
