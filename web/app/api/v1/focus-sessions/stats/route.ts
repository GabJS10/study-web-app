import * as focus from "@/lib/focus";
import { handle, json } from "@/lib/http";

export const GET = (req: Request) =>
  handle(req, async (u) => {
    const q = new URL(req.url).searchParams;
    return json(await focus.stats(u, { from: q.get("from"), to: q.get("to"), tz: q.get("tz") }));
  });
