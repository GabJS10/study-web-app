import { messages } from "@/lib/assistant";
import { handle, json } from "@/lib/http";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await messages(u, Object.fromEntries(new URL(req.url).searchParams))));
