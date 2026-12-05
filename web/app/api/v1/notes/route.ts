import { handle, json, readJson } from "@/lib/http";
import * as notes from "@/lib/notes";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await notes.list(u, Object.fromEntries(new URL(req.url).searchParams))));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { note, created } = await notes.create(u, await readJson(req));
    return json(note, created ? 201 : 200);
  });
