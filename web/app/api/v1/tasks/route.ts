import { handle, json, readJson } from "@/lib/http";
import * as tasks from "@/lib/tasks";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await tasks.list(u, Object.fromEntries(new URL(req.url).searchParams))));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { task, created } = await tasks.create(u, await readJson(req));
    return json(task, created ? 201 : 200);
  });
