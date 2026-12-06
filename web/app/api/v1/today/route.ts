import { handle, json } from "@/lib/http";
import * as today from "@/lib/today";

export const GET = (req: Request) => handle(req, async (u) => json(await today.get(u, Object.fromEntries(new URL(req.url).searchParams))));
