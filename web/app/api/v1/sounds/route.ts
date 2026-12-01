import * as focus from "@/lib/focus";
import { handle, json } from "@/lib/http";

export const GET = (req: Request) => handle(req, async (u) => json({ items: await focus.listSounds(u) }));
