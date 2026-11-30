import { handle, json, readJson } from "@/lib/http";
import * as images from "@/lib/images";

export const POST = (req: Request) => handle(req, async (u) => json(await images.createUpload(u, await readJson(req))));
