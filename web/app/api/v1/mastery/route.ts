import { handle, json } from "@/lib/http";
import * as mastery from "@/lib/mastery";

export const GET = (req: Request) => handle(req, async (u) => json(await mastery.list(u, Object.fromEntries(new URL(req.url).searchParams))));
