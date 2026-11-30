// Prueba de humo: subida firmada (PUT), lectura firmada (GET) y mensaje en la cola de PDFs.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { urlLectura, urlSubida } from "../lib/storage";
import { enviar, PDF_QUEUE } from "../lib/queue";

const user_id = "smoke-user";
const document_id = randomUUID(); // shortcut: v4 en el smoke; la app usará UUIDv7 del cliente
const s3_key = `pdfs/${user_id}/${document_id}.pdf`;
const pdf = Buffer.from("%PDF-1.4\n% prueba de humo\n%%EOF\n");

const put = await fetch(await urlSubida(s3_key, "application/pdf"), {
  method: "PUT",
  headers: { "Content-Type": "application/pdf" },
  body: pdf,
});
assert.equal(put.status, 200, `PUT respondió ${put.status}`);

const get = await fetch(await urlLectura(s3_key));
assert.equal(get.status, 200, `GET respondió ${get.status}`);
assert.deepEqual(Buffer.from(await get.arrayBuffer()), pdf, "el archivo leído no coincide");

await enviar(PDF_QUEUE, { document_id, user_id, s3_key });
console.log(`smoke ok: PUT 200, GET 200 con el mismo contenido, mensaje en ${PDF_QUEUE} (${document_id})`);
