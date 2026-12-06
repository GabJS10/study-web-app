import { handle, json, pathId, readJson } from "@/lib/http";
import * as quizzes from "@/lib/quizzes";

export const POST = (req: Request, ctx: RouteContext<"/api/v1/quizzes/[id]/attempts">) =>
  handle(req, async (u) => {
    const { created, ...r } = await quizzes.attempt(u, pathId((await ctx.params).id), await readJson(req));
    return json(r, created ? 201 : 200);
  });
