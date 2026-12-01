import { handle, json, readJson } from "@/lib/http";
import * as readings from "@/lib/readings";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await readings.list(u, Object.fromEntries(new URL(req.url).searchParams))));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { reading, created } = await readings.create(u, await readJson(req));
    return json(reading, created ? 201 : 200);
  });
