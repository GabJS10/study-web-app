import { handle, json, pathId } from "@/lib/http";
import * as pages from "@/lib/pages";

export const GET = (req: Request, ctx: RouteContext<"/api/v1/subjects/[id]/pages">) =>
  handle(req, async (u) => json({ items: await pages.tree(u, pathId((await ctx.params).id)) }));
