import { handle, json, readJson } from "@/lib/http";
import * as subjects from "@/lib/subjects";

export const GET = (req: Request) => handle(req, async (u) => json({ items: await subjects.list(u) }));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { subject, created } = await subjects.create(u, await readJson(req));
    return json(subject, created ? 201 : 200);
  });
