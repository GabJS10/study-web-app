import { handle, json, readJson } from "@/lib/http";
import * as pages from "@/lib/pages";

export const GET = (req: Request) =>
  handle(req, async (u) => json({ items: await pages.listAll(u, Object.fromEntries(new URL(req.url).searchParams)) }));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { page, created } = await pages.create(u, await readJson(req));
    return json(page, created ? 201 : 200);
  });
