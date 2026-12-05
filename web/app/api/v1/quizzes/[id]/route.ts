import { handle, json, pathId } from "@/lib/http";
import * as quizzes from "@/lib/quizzes";

type Ctx = RouteContext<"/api/v1/quizzes/[id]">;

export const GET = (req: Request, ctx: Ctx) => handle(req, async (u) => json(await quizzes.get(u, pathId((await ctx.params).id))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await quizzes.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
