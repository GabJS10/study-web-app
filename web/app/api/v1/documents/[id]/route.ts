import * as documents from "@/lib/documents";
import { handle, json, pathId } from "@/lib/http";

type Ctx = RouteContext<"/api/v1/documents/[id]">;

export const GET = (req: Request, ctx: Ctx) => handle(req, async (u) => json(await documents.get(u, pathId((await ctx.params).id))));

export const DELETE = (req: Request, ctx: Ctx) =>
  handle(req, async (u) => {
    await documents.remove(u, pathId((await ctx.params).id));
    return new Response(null, { status: 204 });
  });
