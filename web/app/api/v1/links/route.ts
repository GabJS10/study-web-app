import { handle, json, readJson } from "@/lib/http";
import * as links from "@/lib/links";

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { link, created } = await links.create(u, await readJson(req));
    return json(link, created ? 201 : 200);
  });
