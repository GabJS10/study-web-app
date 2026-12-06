import { handle, json, readJson } from "@/lib/http";
import * as models from "@/lib/models";

export const GET = (req: Request) => handle(req, async (u) => json(await models.getSettings(u)));

export const PUT = (req: Request) => handle(req, async (u) => json(await models.putSettings(u, await readJson(req))));
