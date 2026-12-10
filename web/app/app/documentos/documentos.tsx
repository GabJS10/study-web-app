"use client";

// Documentos PDF de una materia (fases 3 y 4): subir, ver el estado del procesamiento, abrir, reintentar y papelera.
// Cada PDF listo se abre en el lector con subrayado (/app/d/{id}, fase 5); uno sin procesar o con error, en el visor del navegador.
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, uploadDocument } from "@/lib/api-client";
import type { Document, DocumentStatus, Id, Subject } from "@/lib/api-types";

const STATUS: Record<DocumentStatus, string> = {
  uploading: "Subiendo",
  processing: "Procesando",
  ready: "Listo",
  error: "Error",
};
const POLL_MS = 3000; // 00.2: la app consulta cada 3 s mientras hay algo procesando

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function Documentos() {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [subjectId, setSubjectId] = useState<Id | "">("");
  const [docs, setDocs] = useState<Document[]>([]);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    api.listSubjects().then(
      (r) => {
        setSubjects(r.items);
        setSubjectId((cur) => cur || r.items[0]?.id || "");
      },
      (e: Error) => setError(e.message),
    );
  }, []);

  const load = useCallback(async () => {
    if (!subjectId) return;
    try {
      setDocs((await api.listDocuments(subjectId)).items);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [subjectId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  // Mientras haya algo subiendo o procesando, se consulta cada 3 s hasta que quede listo o con error.
  const pending = docs.some((d) => d.status === "uploading" || d.status === "processing");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(load, POLL_MS);
    return () => clearInterval(t);
  }, [pending, load]);

  async function upload(file: File) {
    if (!subjectId) return;
    setUploading(true);
    setError("");
    try {
      await uploadDocument(file, subjectId);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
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

  return (
    <section aria-label="Documentos" className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Documentos</h1>
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Materia
          <select
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
            className="rounded-control border border-line bg-sheet px-2 py-1 text-ink"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </header>

      {!subjects.length && <p className="text-muted">Crea una materia para subir sus PDFs.</p>}

      {subjectId && (
        <label className="flex w-fit cursor-pointer items-center gap-2 rounded-control bg-accent px-3 py-1.5 text-sm font-medium text-on-accent focus-within:outline-2 focus-within:outline-accent">
          {uploading ? "Subiendo…" : "Subir PDF"}
          <input
            type="file"
            accept="application/pdf"
            disabled={uploading}
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) upload(f);
            }}
          />
        </label>
      )}

      {error && (
        <p role="alert" className="rounded-control border border-focus-line bg-focus-bg px-3 py-2 text-sm text-focus-ink">
          {error}
        </p>
      )}

      <ul aria-label="PDFs de la materia" className="flex flex-col gap-2">
        {docs.map((d) => (
          <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded-block border border-line bg-sheet p-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="truncate font-medium">{d.title}</span>
              <span className="font-mono text-xs text-muted">
                {d.file_name} · {mb(d.bytes)}
                {d.page_count !== null && ` · ${d.page_count} páginas`}
              </span>
              {d.status === "error" && d.error_message && <span className="text-sm text-focus-ink">{d.error_message}</span>}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span
                role={d.status === "processing" || d.status === "uploading" ? "status" : undefined}
                className={`rounded-control px-2 py-0.5 text-xs ${d.status === "ready" ? "bg-accent-soft text-accent-ink" : d.status === "error" ? "bg-focus-bg text-focus-ink" : "bg-app text-ink-2"}`}
              >
                {STATUS[d.status]}
              </span>
              {d.status === "ready" && (
                <Link href={`/app/d/${d.id}`} className="rounded-control border border-line px-2 py-1 text-ink-2">
                  Abrir
                </Link>
              )}
              {(d.status === "processing" || d.status === "error") && (
                <a href={`/api/v1/documents/${d.id}/file`} target="_blank" rel="noreferrer" className="rounded-control border border-line px-2 py-1 text-ink-2">
                  Abrir
                </a>
              )}
              {/* Si la confirmación falló después de subir (red, cola o copia local), se confirma desde aquí con el mismo
                  id, sin elegir el PDF otra vez. Si el archivo no llegó, la API lo dice (409). */}
              {d.status === "uploading" && !uploading && (
                <button onClick={() => act(() => api.completeDocument(d.id))} className="rounded-control border border-line px-2 py-1 text-ink-2">
                  Confirmar subida
                </button>
              )}
              {d.status === "error" && (
                <button onClick={() => act(() => api.retryDocument(d.id))} className="rounded-control border border-line px-2 py-1 text-ink-2">
                  Reintentar
                </button>
              )}
              <button
                onClick={() => act(() => api.deleteDocument(d.id))}
                aria-label={`Mandar ${d.title} a la papelera`}
                className="rounded-control border border-line px-2 py-1 text-ink-2"
              >
                Papelera
              </button>
            </div>
          </li>
        ))}
      </ul>
      {subjectId && !docs.length && <p className="text-muted">Esta materia todavía no tiene PDFs.</p>}
    </section>
  );
}
