// Fallos aceptados de la revisión adversarial (revisores R1 y R2, 30 nov. 2026).
// Cada prueba FALLA hoy a propósito: documenta el bug hasta que se arregle. Contra study_test (`make test`).
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { POST as postSubjectsRoute } from "../../app/api/v1/subjects/route";
import { auth } from "../../lib/auth";
import { db } from "../../lib/db";
import { ApiErr } from "../../lib/http";
import * as images from "../../lib/images";
import * as pages from "../../lib/pages";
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
const pagina = async (u: string, subject_id: string, extra: object = {}) =>
  (await pages.create(u, { id: id(), subject_id, position: "a0", ...extra })).page;

/** Resultado de una promesa sin lanzar: el valor o el error. */
const settle = <T>(p: Promise<T>) => p.then((v) => ({ ok: true as const, v }), (e: unknown) => ({ ok: false as const, e }));
/** Un error "controlado" es un ApiErr con ese status; cualquier otra excepción sería un 500. */
const apiErr = (status: number) => expect.objectContaining({ ok: false, e: expect.objectContaining({ status }) });

/** La URL firmada que devuelve la API va por el proxy /_s3; las pruebas suben directo al emulador. */
const directa = (url: string) => (url.startsWith("/_s3") ? process.env.AWS_ENDPOINT_URL + url.slice(4) : url);

describe("imágenes", () => {
  it("[R1-1 / R2-1] complete rechaza un archivo subido con otro Content-Type (XSS en el origen de la app)", async () => {
    const u = await usuario();
    const p = await pagina(u, (await materia(u)).id);
    const img = id();
    const up = await images.createUpload(u, { id: img, page_id: p.id, mime_type: "image/png", bytes: 60 });
    const put = await fetch(directa(up.upload_url), {
      method: "PUT",
      headers: { "Content-Type": "text/html" },
      body: "<html><script>alert(document.domain)</script></html>",
    });
    expect(put.ok).toBe(true); // la subida pasa: el tipo no está firmado
    expect(await settle(images.complete(u, img))).toEqual(apiErr(400));
  });

  it("[R1-2 / R2-1] complete rechaza un archivo más grande que lo declarado (límite de 10 MB burlable)", async () => {
    const u = await usuario();
    const p = await pagina(u, (await materia(u)).id);
    const img = id();
    const up = await images.createUpload(u, { id: img, page_id: p.id, mime_type: "image/png", bytes: 10 });
    const put = await fetch(directa(up.upload_url), {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(200_000),
    });
    expect(put.ok).toBe(true);
    expect(await settle(images.complete(u, img))).toEqual(apiErr(413));
  });

  it("[R2-10] el mismo id en mayúsculas y minúsculas firma la misma clave de S3", async () => {
    const u = await usuario();
    const p = await pagina(u, (await materia(u)).id);
    const img = id();
    const body = { page_id: p.id, mime_type: "image/png", bytes: 10 };
    const a = await images.createUpload(u, { ...body, id: img.toUpperCase() });
    const b = await images.createUpload(u, { ...body, id: img });
    const clave = (url: string) => new URL(directa(url)).pathname;
    expect(clave(b.upload_url)).toBe(clave(a.upload_url));
  });
});

describe("concurrencia de páginas", () => {
  it("[R1-3 / R2-2] dos move cruzados en paralelo nunca dejan un ciclo", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let intento = 0; intento < 20; intento++) {
      const x = await pagina(u, s.id, { position: "a0" });
      const y = await pagina(u, s.id, { position: "a1" });
      await Promise.allSettled([
        pages.move(u, x.id, { parent_page_id: y.id, position: "a0" }),
        pages.move(u, y.id, { parent_page_id: x.id, position: "a0" }),
      ]);
      const [px, py] = await Promise.all([pages.get(u, x.id), pages.get(u, y.id)]);
      expect(px.parent_page_id === y.id && py.parent_page_id === x.id, `ciclo en el intento ${intento}`).toBe(false);
    }
  });

  it("[R2-3] borrar el padre mientras se crea una subpágina no deja una huérfana viva", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let intento = 0; intento < 20; intento++) {
      const padre = await pagina(u, s.id);
      const hija = id();
      await Promise.allSettled([
        pages.remove(u, padre.id),
        pages.create(u, { id: hija, subject_id: s.id, parent_page_id: padre.id, position: "a0" }),
      ]);
      const viva = await settle(pages.get(u, hija));
      expect(viva.ok, `huérfana viva en el intento ${intento}`).toBe(false);
    }
  });

  it("[R1-9] el 409 de PATCH concurrentes informa la versión actual real, no la que mandó el cliente", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (let intento = 0; intento < 10; intento++) {
      const p = await pagina(u, s.id);
      const res = await Promise.all(
        [1, 2, 3].map((n) => settle(pages.update(u, p.id, { base_version: 1, title: `t${n}` }))),
      );
      for (const r of res)
        if (!r.ok) expect((r.e as ApiErr).details?.current_version, `intento ${intento}`).toBeGreaterThan(1);
    }
  });
});

describe("validación de entradas", () => {
  it("[R1-4 / R2-6] contenido de menos de 2 MB de JSON que excede el límite de la base → 413, no 500", async () => {
    const u = await usuario();
    const p = await pagina(u, (await materia(u)).id);
    const content = Array.from({ length: 7700 }, (_, i) => ({
      id: `b${i}`,
      type: "paragraph",
      props: { textColor: "default", backgroundColor: "default", textAlignment: "left" },
      content: [{ type: "text", text: `Párrafo ${i} con texto de ejemplo para estudiar.`, styles: {} }],
      children: [],
    }));
    expect(JSON.stringify(content).length).toBeLessThan(2_000_000);
    expect(await settle(pages.update(u, p.id, { base_version: 1, content }))).toEqual(apiErr(413));
  });

  it("[R1-5 / R2-4] PATCH de materia con {} no da 500: 400 o sin cambios; y 404 si es de otro", async () => {
    const u = await usuario();
    const otro = await usuario();
    const s = await materia(u);
    const propio = await settle(subjects.update(u, s.id, {}));
    expect(propio.ok || (propio.e instanceof ApiErr && propio.e.status === 400)).toBe(true);
    expect(await settle(subjects.update(otro, s.id, {}))).toEqual(apiErr(404));
  });

  it("el color de una materia es #rrggbb o null", async () => {
    const u = await usuario();
    const s = await materia(u);
    expect((await subjects.update(u, s.id, { color: "#1d3f94" })).color).toBe("#1d3f94");
    for (const color of ["red", "#fff", "#1d3f94;", "url(https://x.test)", 7]) {
      expect(await settle(subjects.update(u, s.id, { color })), String(color)).toEqual(apiErr(400));
      expect(await settle(subjects.create(u, { id: id(), name: "X", position: "a1", color })), String(color)).toEqual(apiErr(400));
    }
    expect((await subjects.update(u, s.id, { color: null })).color).toBeNull();
  });

  it("[R1-6 / R2-8] el carácter NUL en textos → 400, no 500", async () => {
    const u = await usuario();
    const s = await materia(u);
    expect(await settle(subjects.create(u, { id: id(), name: "a\u0000b", position: "a1" }))).toEqual(apiErr(400));
    expect(await settle(pages.create(u, { id: id(), subject_id: s.id, position: "a0", title: "x\u0000y" }))).toEqual(apiErr(400));
    const p = await pagina(u, s.id);
    const content = [{ type: "paragraph", content: [{ type: "text", text: "a\u0000", styles: {} }] }];
    expect(await settle(pages.update(u, p.id, { base_version: 1, content }))).toEqual(apiErr(400));
  });

  it("[R1-7 / R2-5] content con bloques inválidos → 400 (null da 500 y basura se guarda)", async () => {
    const u = await usuario();
    const s = await materia(u);
    for (const content of [[null], [{ children: [null] }], [5, "x"], [{ type: "paragraph", content: 5 }]])
      expect(await settle(pages.create(u, { id: id(), subject_id: s.id, position: "a0", content })), JSON.stringify(content)).toEqual(apiErr(400));
    let hondo: Record<string, unknown> = { type: "paragraph" };
    for (let i = 0; i < 3000; i++) hondo = { type: "paragraph", children: [hondo] };
    expect(await settle(pages.create(u, { id: id(), subject_id: s.id, position: "a0", content: [hondo] }))).toEqual(apiErr(400));
  });

  it("[R1-8 / R2-7] posiciones que fractional-indexing no acepta → 400", async () => {
    const u = await usuario();
    for (const position of ["zzz", "a", "a00", "0"])
      expect(await settle(subjects.create(u, { id: id(), name: "X", position })), position).toEqual(apiErr(400));
  });

  it("[R1-12 / R2-13] move sin parent_page_id → 400, no mover a la raíz en silencio", async () => {
    const u = await usuario();
    const s = await materia(u);
    const padre = await pagina(u, s.id);
    const hija = await pagina(u, s.id, { parent_page_id: padre.id });
    expect(await settle(pages.move(u, hija.id, { position: "a3" }))).toEqual(apiErr(400));
  });

  it("[R2-11] un reintento idéntico con un surrogate suelto no da id_conflict", async () => {
    const u = await usuario();
    const body = { id: id(), name: "x\ud800y", position: "a0" };
    const primero = await settle(subjects.create(u, body));
    if (!primero.ok) return expect(primero).toEqual(apiErr(400)); // rechazarlo de entrada también vale
    expect((await settle(subjects.create(u, body))).ok).toBe(true);
  });
});

describe("contrato", () => {
  it("[R1-10 / R2-9] las fechas salen en ISO 8601 UTC", async () => {
    const s = await materia(await usuario());
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
    expect(s.created_at).toMatch(iso);
    expect(s.updated_at).toMatch(iso);
  });

  it("[R1-13] un POST desde otro origen (CSRF) se rechaza", async () => {
    const res = await auth.api.signUpEmail({
      body: { email: `${id()}@test.local`, password: "contraseña-de-prueba-123", name: "Prueba" },
      asResponse: true,
    });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const r = await postSubjectsRoute(
      new Request("http://localhost:3000/api/v1/subjects", {
        method: "POST",
        headers: { cookie, origin: "https://evil.example", "content-type": "text/plain" },
        body: JSON.stringify({ id: id(), name: "CSRF", position: "a0" }),
      }),
    );
    expect(r.status).toBe(403);
  });
});
