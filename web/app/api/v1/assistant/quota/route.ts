import { handle, json } from "@/lib/http";
import { quota } from "@/lib/quota";

export const GET = (req: Request) => handle(req, async (u) => json(await quota(u, new URL(req.url).searchParams.get("tz"))));
