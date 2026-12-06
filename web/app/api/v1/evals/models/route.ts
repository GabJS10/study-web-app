import { handle, json } from "@/lib/http";
import * as models from "@/lib/models";

export const GET = (req: Request) => handle(req, async (u) => json({ items: await models.compare(u) }));
