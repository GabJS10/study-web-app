// API de documentos PDF (fases 3 y 4), contra study_test como study_app y el AWS Emulator (`make test`).
import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import * as documents from "../../lib/documents";
import * as readings from "../../lib/readings";
import * as subjects from "../../lib/subjects";

const id = () => randomUUID();
afterAll(() => db.$client.end());

async function usuario() {
  const { user } = await auth.api.signUpEmail({
    body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
  });
  return user.id;
}
const materia = async (u: string) => (await subjects.create(u, { id: id(), name: "Costos", position: "a0" })).subject;
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
const apiErr = (status: number, code?: string) =>
  expect.objectContaining({ ok: false, e: expect.objectContaining({ status, ...(code && { code }) }) });

const PDF = Buffer.from("%PDF-1.4\n% prueba\n%%EOF\n");
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const cuerpo = (subject_id: string, extra: object = {}) => ({
  id: id(),
  subject_id,
  title: "Capítulo 4",
  file_name: "cap4.pdf",
  bytes: PDF.length,
  sha256: sha(PDF),
  ...extra,
});
/** La API devuelve la URL por el proxy /_s3; las pruebas suben directo al emulador. */
const directa = (url: string) => (url.startsWith("/_s3") ? process.env.AWS_ENDPOINT_URL + url.slice(4) : url);
const subir = (url: string, body: Buffer, type = "application/pdf") =>
  fetch(directa(url), { method: "PUT", headers: { "Content-Type": type }, body: new Uint8Array(body) });

describe("subida", () => {
  it("POST idempotente: mismo id y archivo → mismo enlace, aunque cambie el título; otro archivo → id_conflict", async () => {
    const u = await usuario();
    const s = await materia(u);
    const body = cuerpo(s.id);
    const a = await documents.createUpload(u, body);
    const b = await documents.createUpload(u, body);
    expect(new URL(directa(b.upload_url)).pathname).toBe(new URL(directa(a.upload_url)).pathname);
    expect(a.headers).toEqual({ "Content-Type": "application/pdf" });
    await readings.update(u, body.id, { title: "Renombrado" });
    expect((await settle(documents.createUpload(u, body))).ok).toBe(true);
    expect(await settle(documents.createUpload(u, { ...body, sha256: "0".repeat(64) }))).toEqual(apiErr(409, "id_conflict"));
    const [doc] = await documents.list(u, s.id);
    expect(doc).toMatchObject({ id: body.id, title: "Renombrado", status: "uploading", page_count: null, processed_at: null });
  });

  it("más de 100 MB → 413; sha256 o campos inválidos → 400; materia ajena → 404", async () => {
    const u = await usuario();
    const s = await materia(u);
    expect(await settle(documents.createUpload(u, cuerpo(s.id, { bytes: 100 * 1024 * 1024 + 1 })))).toEqual(apiErr(413, "too_large"));
    for (const extra of [{ sha256: "ABC" }, { sha256: "G".repeat(64) }, { title: "" }, { bytes: -1 }, { bytes: 1.5 }, { file_name: "a\u0000b" }])
      expect(await settle(documents.createUpload(u, cuerpo(s.id, extra))), JSON.stringify(extra)).toEqual(apiErr(400));
    const otro = await usuario();
    expect(await settle(documents.createUpload(otro, cuerpo(s.id)))).toEqual(apiErr(404));
  });

  it("complete: sin subir → 409; PDF bien subido → processing; otra vez → 409 invalid_state", async () => {
    const u = await usuario();
    const s = await materia(u);
    const body = cuerpo(s.id);
    const up = await documents.createUpload(u, body);
    expect(await settle(documents.complete(u, body.id))).toEqual(apiErr(409, "invalid_state"));
    expect((await subir(up.upload_url, PDF)).ok).toBe(true);
    expect(await documents.complete(u, body.id)).toEqual({ status: "processing" });
    expect((await documents.get(u, body.id)).status).toBe("processing");
    expect(await settle(documents.complete(u, body.id))).toEqual(apiErr(409, "invalid_state"));
  });

  it("complete rechaza un archivo con otro tipo (400) o más grande de lo declarado (413), y sigue en uploading", async () => {
    const u = await usuario();
    const s = await materia(u);
    const a = cuerpo(s.id);
    const upA = await documents.createUpload(u, a);
    await subir(upA.upload_url, PDF, "text/html");
    expect(await settle(documents.complete(u, a.id))).toEqual(apiErr(400, "validation_error"));
    const b = cuerpo(s.id, { bytes: 5 });
    const upB = await documents.createUpload(u, b);
    await subir(upB.upload_url, PDF);
    expect(await settle(documents.complete(u, b.id))).toEqual(apiErr(413, "too_large"));
    expect((await documents.get(u, b.id)).status).toBe("uploading");
  });
});

describe("estado, archivo, reintento y papelera", () => {
  it("retry solo desde error; file en uploading → 409; DELETE manda a la papelera", async () => {
    const u = await usuario();
    const s = await materia(u);
    const body = cuerpo(s.id);
    const up = await documents.createUpload(u, body);
    expect(await settle(documents.fileUrl(u, body.id))).toEqual(apiErr(409, "invalid_state"));
    expect(await settle(documents.retry(u, body.id))).toEqual(apiErr(409, "invalid_state"));
    await subir(up.upload_url, PDF);
    await documents.complete(u, body.id);
    expect(await documents.fileUrl(u, body.id)).toContain(`pdfs/${u}/${body.id}.pdf`);
    await documents.remove(u, body.id);
    expect(await documents.list(u, s.id)).toEqual([]);
    expect(await settle(documents.get(u, body.id))).toEqual(apiErr(404));
  });

  it("todo lo de otro usuario → 404", async () => {
    const a = await usuario();
    const b = await usuario();
    const s = await materia(a);
    const body = cuerpo(s.id);
    await documents.createUpload(a, body);
    const ops: ((u: string, id: string) => Promise<unknown>)[] = [documents.get, documents.complete, documents.fileUrl, documents.retry, documents.remove];
    for (const op of ops) expect(await settle(op(b, body.id)), op.name).toEqual(apiErr(404));
    expect(await settle(documents.list(b, s.id))).toEqual(apiErr(404));
  });
});

describe("espejo local de S3 (solo desarrollo)", () => {
  it("complete copia el PDF al espejo con su tipo; si la copia falla, no confirma y se puede confirmar otra vez", async () => {
    const { mkdtemp, readFile, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const dir = await mkdtemp(path.join(tmpdir(), "espejo-"));
    const prev = process.env.S3_LOCAL_MIRROR;
    try {
      const u = await usuario();
      const s = await materia(u);
      const body = cuerpo(s.id);
      const up = await documents.createUpload(u, body);
      expect((await subir(up.upload_url, PDF)).ok).toBe(true);

      // Un archivo donde iría una carpeta: la copia falla.
      await writeFile(path.join(dir, "pdfs"), "no soy una carpeta");
      process.env.S3_LOCAL_MIRROR = dir;
      expect(await settle(documents.complete(u, body.id))).toEqual(apiErr(500, "internal_error"));
      expect((await documents.get(u, body.id)).status).toBe("uploading"); // la transacción se deshizo

      await rm(path.join(dir, "pdfs"));
      expect(await documents.complete(u, body.id)).toEqual({ status: "processing" }); // no es un 409: no se había confirmado
      const key = `pdfs/${u}/${body.id}.pdf`;
      expect(await readFile(path.join(dir, key))).toEqual(PDF);
      expect(await readFile(path.join(dir, key + ".content-type"), "utf8")).toBe("application/pdf");
    } finally {
      process.env.S3_LOCAL_MIRROR = prev;
      await rm(dir, { recursive: true, force: true });
    }
  });
});
