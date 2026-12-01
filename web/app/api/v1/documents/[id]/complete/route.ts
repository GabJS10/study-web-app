import * as documents from "@/lib/documents";
import { handle, json, pathId } from "@/lib/http";

export const POST = (req: Request, ctx: RouteContext<"/api/v1/documents/[id]/complete">) =>
  handle(req, async (u) => json(await documents.complete(u, pathId((await ctx.params).id)), 202));
