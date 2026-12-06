import { handle, json, readJson } from "@/lib/http";
import * as memories from "@/lib/memories";

export const GET = (req: Request) => handle(req, async (u) => json(await memories.list(u)));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { memory, created } = await memories.create(u, await readJson(req));
    return json(memory, created ? 201 : 200);
  });
