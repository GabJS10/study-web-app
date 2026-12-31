"use client";

// Documentos PDF de una materia (fases 3 y 4): subir, ver el estado del procesamiento, abrir, reintentar y papelera.
// Un PDF se lee en cuanto tiene su texto; los vectores que usa el asistente llegan después, con la clave del estudiante.
// Cada PDF listo se abre en el lector con subrayado (/app/d/{id}, fase 5); uno sin procesar o con error, en el visor del navegador.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, uploadDocument } from "@/lib/api-client";
import type { Document, DocumentStatus, Id, Subject } from "@/lib/api-types";
import { CuadroMateria } from "../color-materia";

const STATUS: Record<DocumentStatus, string> = {
  uploading: "Subiendo",
  processing: "Procesando",
  ready: "Listo",
  error: "Error",
};
const POLL_MS = 3000; // 00.2: la app consulta cada 3 s mientras hay algo procesando

const preparando = (d: Document) => d.status === "ready" && d.vectors === "pending";
const sinAsistente = (d: Document) => d.status === "ready" && d.vectors === "error";

/** La barra de 4 px del lienzo. `tono`: la subida va en el acento; la preparación, en el color de «Procesando». */
function Barra({ valor, etiqueta, tono }: { valor: number; etiqueta: string; tono: "bg-accent" | "bg-warn" }) {
  return (
    <div role="progressbar" aria-label={etiqueta} aria-valuenow={valor} aria-valuemin={0} aria-valuemax={100} className="h-1 w-full overflow-hidden rounded-full bg-soft">
      <div className={`h-full origin-left rounded-full transition-transform duration-(--dur-3) ease-out ${tono}`} style={{ transform: `scaleX(${valor / 100})` }} />
    </div>
  );
}

export function Documentos() {
  const [subjects, setSubjects] = useState<Subject[] | null>(null);
  const [subjectId, setSubjectId] = useState<Id | "" | null>(null); // null: cargando; "": todos los PDF
  const [docs, setDocs] = useState<Document[] | null>(null);
  const [error, setError] = useState("");
  // `percent` null: todavía se calcula la huella.
  const [uploading, setUploading] = useState<{ name: string; percent: number | null } | null>(null);

  useEffect(() => {
    api.listSubjects().then(
      (r) => {
        setSubjects(r.items);
        setSubjectId((cur) => cur ?? r.items[0]?.id ?? "");
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  const load = useCallback(async () => {
    if (subjectId === null) return;
    try {
      setDocs((await api.listDocuments(subjectId || undefined)).items);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [subjectId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Mientras haya algo subiendo, procesando o preparándose para el asistente, se consulta cada 3 s.
  const pending = docs?.some((d) => d.status === "uploading" || d.status === "processing" || preparando(d));
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [pending, load]);

  async function upload(file: File) {
    if (subjectId === null) return;
    setUploading({ name: file.name, percent: null });
    setError("");
    try {
      await uploadDocument(file, subjectId || null, (percent) => setUploading({ name: file.name, percent }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(null);
      load();
    }
  }

  async function act(fn: () => Promise<unknown>) {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    load();
  }

  const chip = (st: DocumentStatus) =>
    st === "error" ? "bg-err-soft text-err" : st === "processing" ? "bg-warn-soft text-warn" : "border border-line text-ink-2";
  const accion = "relative z-10 rounded-control border border-line bg-sheet px-2 py-0.5 text-ink-2 hover:bg-soft";

  return (
    <section aria-label="Documentos" className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-8 py-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-3xl font-medium">Documentos</h1>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Materia
          {subjectId && <CuadroMateria id={subjectId} />}
          <select
            value={subjectId ?? ""}
            onChange={(e) => setSubjectId(e.target.value)}
            className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink"
          >
            <option value="">Todos los PDF</option>
            {subjects?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {subjectId !== null && (
        <div
          onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = [...e.dataTransfer.files].find((x) => x.type === "application/pdf");
            if (f && !uploading) upload(f);
          }}
          className="flex flex-wrap items-center gap-4 rounded-sheet border-[1.5px] border-dashed border-line bg-sheet px-5 py-4"
        >
          <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-block bg-accent-soft text-accent-ink">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
            </svg>
          </span>
          <div className="min-w-0 flex-1">
            {uploading ? (
              <div className="flex flex-col gap-1.5">
                <p className="truncate font-medium">{uploading.name}</p>
                <Barra valor={uploading.percent ?? 0} etiqueta={`Subida de ${uploading.name}`} tono="bg-accent" />
                <p className="cifra text-xs text-muted">
                  {uploading.percent === null ? "Preparando…" : uploading.percent < 100 ? `Subiendo ${uploading.percent} %` : "Confirmando…"}
                </p>
              </div>
            ) : (
              <>
                <p className="font-medium">Arrastra un PDF aquí</p>
                <p className="text-sm text-muted">Se prepara para el asistente en unos minutos.</p>
              </>
            )}
          </div>
          <label className="flex cursor-pointer items-center rounded-control bg-accent px-3 py-1 text-sm font-medium text-on-accent hover:opacity-90 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
            {uploading ? "Subiendo…" : "Subir PDF"}
            <input
              type="file"
              accept="application/pdf"
              disabled={!!uploading}
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) upload(f);
              }}
            />
          </label>
        </div>
      )}

      {error && (
        <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
          {error}
        </p>
      )}

      {docs && docs.length > 0 && (
        <div className="overflow-x-auto rounded-sheet border border-line bg-sheet">
          <table aria-label="PDF" className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
            <thead>
              <tr>
                <th scope="col" className="etiqueta w-[46%] border-b border-line px-4 py-2 text-left">Nombre</th>
                <th scope="col" className="etiqueta w-[12%] border-b border-line px-4 py-2 text-left">Páginas</th>
                <th scope="col" className="etiqueta w-[18%] border-b border-line px-4 py-2 text-left">Estado</th>
                <th scope="col" className="etiqueta border-b border-line px-4 py-2 text-left">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody className="[&>tr:last-child>*]:border-b-0">
              {docs.map((d) => (
                <tr key={d.id} className={d.status === "ready" ? "relative hover:bg-soft" : undefined}>
                  <th scope="row" className="border-b border-line px-4 py-2.5 text-left font-normal">
                    {d.status === "ready" ? (
                      // after: el enlace cubre toda la fila; los botones van por encima (z-10).
                      <Link href={`/app/d/${d.id}`} title={d.file_name} className="block truncate font-medium underline decoration-line underline-offset-3 after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent">
                        {d.title}
                      </Link>
                    ) : (
                      <span className="block truncate font-medium" title={d.file_name}>{d.title}</span>
                    )}
                    {(d.status === "error" || sinAsistente(d)) && d.error_message && <span className="mt-1 block text-xs text-err">{d.error_message}</span>}
                  </th>
                  <td className="cifra border-b border-line px-4 py-2.5 text-ink-2">{d.page_count ?? "—"}</td>
                  <td className="border-b border-line px-4 py-2.5">
                    {/* Listo es lo normal: solo se marca lo que falta o falló. */}
                    {d.status !== "ready" && <span
                      role={d.status === "processing" || d.status === "uploading" ? "status" : undefined}
                      className={`inline-block rounded-full px-2 py-0.5 text-xs transition-colors duration-(--dur-2) ${chip(d.status)}`}
                    >
                      {STATUS[d.status]}
                    </span>}
                    {/* Fuera del role="status": el lector de pantalla no anuncia cada cambio de porcentaje. */}
                    {d.status === "processing" && <span className="cifra mt-1.5 block text-xs text-muted">Leyendo el PDF…</span>}
                    {preparando(d) && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        <Barra valor={d.progress} etiqueta={`Preparación de ${d.title}`} tono="bg-warn" />
                        <span className="cifra text-xs text-muted">Preparando el asistente, {d.progress} %</span>
                      </div>
                    )}
                    {d.status === "ready" && d.vectors === "no_key" && (
                      <span className="mt-1.5 block text-xs text-muted">
                        Sin asistente.{" "}
                        <Link href="/app/perfil#clave" className="relative z-10 text-accent-ink underline">
                          Agrega tu clave
                        </Link>
                      </span>
                    )}
                    {sinAsistente(d) && <span className="mt-1.5 block text-xs text-err">El asistente falló</span>}
                  </td>
                  <td className="border-b border-line px-4 py-2.5">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {(d.status === "processing" || d.status === "error") && (
                        <a href={`/api/v1/documents/${d.id}/file`} target="_blank" rel="noreferrer" className={accion}>
                          Abrir
                        </a>
                      )}
                      {/* Si la confirmación falló después de subir (red, cola o copia local), se confirma desde aquí con el mismo
                          id, sin elegir el PDF otra vez. Si el archivo no llegó, la API lo dice (409). */}
                      {d.status === "uploading" && !uploading && (
                        <button onClick={() => act(() => api.completeDocument(d.id))} className={accion}>
                          Confirmar subida
                        </button>
                      )}
                      {(d.status === "error" || sinAsistente(d)) && (
                        <button onClick={() => act(() => api.retryDocument(d.id))} className={accion}>
                          Reintentar
                        </button>
                      )}
                      <button onClick={() => act(() => api.deleteDocument(d.id))} aria-label={`Mandar ${d.title} a la papelera`} className={accion}>
                        Papelera
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!error && (!subjects || !docs) && <p className="text-muted">Cargando…</p>}
      {docs?.length === 0 && <p className="text-muted">Todavía no hay PDF aquí.</p>}
    </section>
  );
}
