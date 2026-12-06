import * as flashcards from "@/lib/flashcards";
import { handle, json } from "@/lib/http";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await flashcards.dueCount(u, Object.fromEntries(new URL(req.url).searchParams))));
