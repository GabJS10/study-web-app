import { handle, json, readJson } from "@/lib/http";
import * as links from "@/lib/links";

export const GET = (req: Request) =>
  handle(req, async (u) => json({ items: await links.outgoing(u, Object.fromEntries(new URL(req.url).searchParams)) }));

export const POST =(req: Request) =>
  handle(req, async (u) => {
    const { link, created } = await links.create(u, await readJson(req));
    return json(link, created ? 201 : 200);
  });
