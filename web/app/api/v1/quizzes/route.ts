import { handle, json, readJson } from "@/lib/http";
import * as quizzes from "@/lib/quizzes";

export const GET = (req: Request) =>
  handle(req, async (u) => json(await quizzes.list(u, Object.fromEntries(new URL(req.url).searchParams))));

export const POST = (req: Request) =>
  handle(req, async (u) => {
    const { quiz, created } = await quizzes.create(u, await readJson(req));
    return json(quiz, created ? 201 : 200);
  });
