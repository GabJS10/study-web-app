import * as highlights from "@/lib/highlights";
import { handle, json, readJson } from "@/lib/http";

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { highlight, created } = await highlights.create(u, await readJson(req));
    return json(highlight, created ? 201 : 200);
  });
