import { handle, json } from "@/lib/http";
import * as links from "@/lib/links";

export const GET = (req: Request) =>
  handle(req, async (u) => json({ items: await links.backlinks(u, Object.fromEntries(new URL(req.url).searchParams)) }));
