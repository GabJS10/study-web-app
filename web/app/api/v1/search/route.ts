import { handle, json } from "@/lib/http";
import { search } from "@/lib/search";

export const GET = (req: Request) => handle(req, async (u) => json(await search(u, Object.fromEntries(new URL(req.url).searchParams))));
