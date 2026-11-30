// Comprobación manual del flujo de imágenes contra el AWS Emulator (no corre en `make test`):
//   APP_DATABASE_URL=… <variables del emulador> pnpm exec tsx db/test/images-check.mts
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import * as images from "../../lib/images";
import * as pages from "../../lib/pages";
import * as subjects from "../../lib/subjects";

const { user } = await auth.api.signUpEmail({ body: { email: `${randomUUID()}@test.local`, password: "contraseña-123456", name: "x" } });
const { subject } = await subjects.create(user.id, { id: randomUUID(), name: "M", position: "a0" });
const { page } = await pages.create(user.id, { id: randomUUID(), subject_id: subject.id, position: "a0" });
const id = randomUUID();
const png = Buffer.from("89504e470d0a1a0a", "hex");

await assert.rejects(images.complete(user.id, randomUUID()), { status: 404 });
const up = await images.createUpload(user.id, { id, page_id: page.id, mime_type: "image/png", bytes: png.length });
await assert.rejects(images.complete(user.id, id), { status: 409, code: "invalid_state" }); // aún no subida
const put = await fetch(up.upload_url, { method: "PUT", headers: up.headers, body: png });
assert.equal(put.status, 200);
assert.deepEqual(await images.complete(user.id, id), { id, src: `/api/v1/images/${id}` });
const got = await fetch(await images.readUrl(user.id, id));
assert.deepEqual(Buffer.from(await got.arrayBuffer()), png);
await assert.rejects(images.createUpload(user.id, { id: randomUUID(), page_id: page.id, mime_type: "image/png", bytes: 11 * 1024 * 1024 }), { status: 413 });
await assert.rejects(images.createUpload(user.id, { id: randomUUID(), page_id: page.id, mime_type: "image/svg+xml", bytes: 10 }), { status: 400 });
console.log("imágenes ok: 404, 409 sin subir, PUT 200, complete, lectura firmada, 413 y 400");
await db.$client.end();
