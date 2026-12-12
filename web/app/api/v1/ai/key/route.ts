import * as aiKey from "@/lib/ai-key";
import * as documents from "@/lib/documents";
import { handle, json, readJson } from "@/lib/http";

export const GET = (req: Request) => handle(req, async (u) => json(await aiKey.ver(u)));

export const PUT = (req: Request) =>
  handle(req, async (u) => {
    const r = await aiKey.poner(u, await readJson(req));
    await documents.reanudarVectores(u); // los PDF que esperaban una clave terminan de prepararse
    return json(r);
  });

export const DELETE = (req: Request) => handle(req, async (u) => json(await aiKey.borrar(u)));
