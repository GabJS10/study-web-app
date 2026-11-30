// Corre con `make test` contra study_test, conectado como study_app (APP_DATABASE_URL).
import { randomUUID } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db, withUser } from "../../lib/db";
import { subjects } from "../schema";

async function nuevoUsuario() {
  const { user } = await auth.api.signUpEmail({
    body: { email: `${randomUUID()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
  });
  return user.id;
}

afterAll(() => db.$client.end());

it("withUser aísla los datos entre usuarios creados con Better Auth", async () => {
  const a = await nuevoUsuario();
  const b = await nuevoUsuario();
  await withUser(b, (tx) => tx.insert(subjects).values({ userId: b, name: "Materia de B", position: "a0" }));

  // A no ve nada de B.
  expect(await withUser(a, (tx) => tx.select().from(subjects))).toEqual([]);

  // A no puede insertar a nombre de B: lo rechaza la política de RLS.
  await expect(
    withUser(a, (tx) => tx.insert(subjects).values({ userId: b, name: "Intruso", position: "a1" })),
  ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/row-level security/) } });

  // B sí ve la suya, y solo la suya.
  const deB = await withUser(b, (tx) => tx.select().from(subjects));
  expect(deB.map((s) => s.name)).toEqual(["Materia de B"]);
});
