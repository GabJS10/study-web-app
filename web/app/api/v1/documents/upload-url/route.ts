import * as documents from "@/lib/documents";
import { handle, json, readJson } from "@/lib/http";

export const POST = (req: Request) => handle(req, async (u) => json(await documents.createUpload(u, await readJson(req))));
