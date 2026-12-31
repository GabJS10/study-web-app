import * as documents from "@/lib/documents";
import { handle, json } from "@/lib/http";

export const GET = (req: Request) => handle(req, async (u) => json({ items: await documents.list(u) }));
