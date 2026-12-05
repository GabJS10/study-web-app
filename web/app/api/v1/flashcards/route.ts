import * as flashcards from "@/lib/flashcards";
import { handle, json, readJson } from "@/lib/http";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await flashcards.list(u, Object.fromEntries(new URL(req.url).searchParams))));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { items, created } = await flashcards.create(u, await readJson(req));
    return json({ items }, created ? 201 : 200);
  });
