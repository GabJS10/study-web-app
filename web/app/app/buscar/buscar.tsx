"use client";

// Búsqueda (fase 5b): páginas, notas, subrayados y texto de los PDFs, en español e inglés (GET /search).
// Busca 300 ms después de la última tecla; q y la materia quedan en la URL para que «atrás» vuelva aquí.
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api-client";
import type { EntityType, SearchResult, Subject } from "@/lib/api-types";
import { hrefFor } from "../references";

const DELAY_MS = 300;
const GROUPS: [EntityType, string][] = [
  ["page", "Páginas"],
  ["note", "Notas"],
  ["highlight", "Subrayados"],
  ["document", "En tus PDFs"],
];

const hrefOf = (r: SearchResult) => (r.type === "document" ? `/app/d/${r.document_id ?? r.id}?page=${r.page_number ?? 1}` : hrefFor(r.type, r.id));

/** El fragmento marca las coincidencias entre \u0001 y \u0002; se pinta como texto, nunca como HTML. */
function Snippet({ text }: { text: string }) {
  const [head, ...rest] = text.split("\u0001");
  return (
    <>
      {head.replaceAll("\u0002", "")}
      {rest.map((part, i) => {
        const [hit, after = ""] = part.split("\u0002");
        return (
          <Fragment key={i}>
            <mark className="bg-transparent font-semibold text-ink">{hit}</mark>
            {after}
          </Fragment>
        );
      })}
    </>
  );
}

/** q y la materia en la URL sin navegar: un router.replace tardío pisaría el clic en un resultado. Next lo refleja en
 * useSearchParams. Solo si seguimos en la búsqueda. */
function setUrl(q: string, materia: string) {
  if (location.pathname !== "/app/buscar") return;
  const qs = new URLSearchParams({ ...(q && { q }), ...(materia && { materia }) }).toString();
  const url = `/app/buscar${qs ? `?${qs}` : ""}`;
  if (location.pathname + location.search !== url) window.history.replaceState(null, "", url);
}

export function Buscar() {
  const params = useSearchParams();
  const [q, setQ] = useState(() => params.get("q") ?? "");
  const [subjectId, setSubjectId] = useState(() => params.get("materia") ?? "");
  const [subjects, setSubjects] = useState<Subject[]>([]);
  // Con la búsqueda que los trajo: mientras llega la nueva no se muestran los de la anterior.
  const [found, setFound] = useState<{ key: string; items: SearchResult[] } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);

  const input = useRef<HTMLInputElement>(null);
  // Foco al abrir y también al volver desde la caché de Next (Activity repite los efectos; autoFocus no).
  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    api.listSubjects().then((r) => {
      setSubjects(r.items);
      // Una materia de la URL que ya no existe: el selector mostraría «Todas» pero se seguiría filtrando por ella.
      setSubjectId((id) => (id && !r.items.some((x) => x.id === id) ? "" : id));
    }, () => {}); // sin materias se busca en todas
  }, []);

  const text = q.trim();
  const key = `${text}|${subjectId}`;
  const results = found?.key === key ? found.items : null;
  useEffect(() => {
    if (!text) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- campo vacío: no hay búsqueda
      setFound(null);
      setError("");
      const t = setTimeout(() => setUrl("", subjectId), DELAY_MS);
      return () => clearTimeout(t);
    }
    let live = true; // solo la última búsqueda pinta: una respuesta vieja no pisa a la nueva
    const t = setTimeout(() => {
      setUrl(text, subjectId);
      api.search(text, subjectId ? { subject_id: subjectId } : {}).then(
        (r) => live && (setFound({ key: `${text}|${subjectId}`, items: r.items }), setError("")),
        (e: Error) => live && setError(e.message),
      );
    }, DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text, subjectId, retry]);

  return (
    <section aria-label="Búsqueda" className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-8 py-6">
      <h1 className="font-display text-3xl font-medium">Buscar</h1>
      <div className="flex flex-wrap items-center gap-3 rounded-sheet border border-line bg-sheet p-2 shadow-sheet">
        <label className="sr-only" htmlFor="buscar-q">
          Buscar
        </label>
        <input
          id="buscar-q"
          ref={input}
          type="search"
          value={q}
          maxLength={200}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Páginas, notas, subrayados y PDFs…"
          className="min-w-0 flex-1 rounded-control bg-transparent px-2 py-1.5 text-base text-ink placeholder:text-muted focus-visible:outline-2 focus-visible:outline-accent"
        />
        <label className="flex items-center gap-2 text-sm text-ink-2">
          Materia
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className="h-[30px] rounded-control border border-line bg-sheet px-2 text-ink">
            <option value="">Todas</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p aria-live="polite" className="cifra text-xs text-muted">
        {!text
          ? "Escribe para buscar."
          : !results && !error
            ? "Buscando…"
            : results && !error
              ? results.length
                ? `${results.length} ${results.length === 1 ? "resultado" : "resultados"} para «${text}»`
                : `Sin resultados para «${text}».`
              : ""}
      </p>

      {error && text && (
        <p role="alert" className="rounded-control bg-err-soft px-3 py-2 text-sm text-err">
          {error}{" "}
          <button type="button" onClick={() => (setError(""), setRetry((n) => n + 1))} className="underline">
            Reintentar
          </button>
        </p>
      )}

      {text &&
        !error &&
        results &&
        GROUPS.map(([type, label]) => {
          const items = results.filter((r) => r.type === type);
          if (!items.length) return null;
          return (
            <section key={type} aria-label={label} className="flex flex-col gap-1">
              <h2 className="etiqueta px-3">{label}</h2>
              <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-sheet border border-line bg-sheet">
                {items.map((r) => (
                  <li key={`${r.type}:${r.id}:${r.page_number ?? ""}`}>
                    <Link
                      href={hrefOf(r)}
                      className="flex flex-col gap-0.5 px-4 py-2.5 transition-colors duration-(--dur-1) hover:bg-accent-soft focus-visible:bg-accent-soft focus-visible:outline-none"
                    >
                      <span className="font-medium">
                        {r.title}
                        {r.type === "document" && r.page_number && <span className="cifra ml-2 text-xs text-accent-ink">pág. {r.page_number}</span>}
                      </span>
                      <span className="line-clamp-3 font-read text-sm leading-relaxed text-ink-2">
                        <Snippet text={r.snippet} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
    </section>
  );
}
