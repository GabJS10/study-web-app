import * as documents from "@/lib/documents";
import { handle, json, pathId } from "@/lib/http";

export const GET = (req: Request, ctx: RouteContext<"/api/v1/subjects/[id]/documents">) =>
  handle(req, async (u) => json({ items: await documents.list(u, pathId((await ctx.params).id)) }));
