import * as focus from "@/lib/focus";
import { handle, readJson } from "@/lib/http";

// 201 la primera vez; 200 si es un reintento idéntico (00.2). Sin cuerpo: el cliente ya tiene los datos.
export const POST = (req: Request) =>
  handle(req, async (u) => new Response(null, { status: (await focus.createSession(u, await readJson(req))).created ? 201 : 200 }));
