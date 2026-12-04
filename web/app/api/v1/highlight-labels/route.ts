import * as highlights from "@/lib/highlights";
import { handle, json, readJson } from "@/lib/http";

export const GET = (req: Request) => handle(req, async (u) => json(await highlights.getLabels(u)));

export const PUT = (req: Request) => handle(req, async (u) => json(await highlights.putLabels(u, await readJson(req))));
