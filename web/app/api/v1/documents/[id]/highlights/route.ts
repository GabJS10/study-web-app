import * as highlights from "@/lib/highlights";
import { handle, json, pathId } from "@/lib/http";

export const GET = (req: Request, ctx: RouteContext<"/api/v1/documents/[id]/highlights">) =>
  handle(req, async (u) => json({ items: await highlights.list(u, pathId((await ctx.params).id)) }));
