import * as focus from "@/lib/focus";
import { handle, json, readJson } from "@/lib/http";

export const GET = (req: Request) => handle(req, async (u) => json(await focus.getSettings(u)));

export const PUT = (req: Request) => handle(req, async (u) => json(await focus.putSettings(u, await readJson(req))));
