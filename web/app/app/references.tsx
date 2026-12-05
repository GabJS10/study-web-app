"use client";

// Panel «Referencias» (backlinks, fase 5): qué páginas, notas y subrayados enlazan a uno o varios elementos.
// Lo usan la página del editor, el lector (el documento y sus subrayados) y la nota.
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import type { Backlink, EntityType, Id } from "@/lib/api-types";

/** Dónde se abre un elemento. Subrayados y notas pasan por /app/go, que busca su documento y salta al lugar. */
export const hrefFor = (type: EntityType, id: Id) =>
  type === "page" ? `/app/p/${id}` : type === "document" ? `/app/d/${id}` : `/app/go/${type}/${id}`;

const MAX_TARGETS = 200;
const KIND: Record<EntityType, string> = { page: "Página", note: "Nota", highlight: "Subrayado", document: "Documento" };

export function References({ targets, empty = "Todavía nada enlaza aquí." }: { targets: { type: EntityType; id: Id }[]; empty?: string }) {
  const [items, setItems] = useState<Backlink[] | null>(null);
  const [error, setError] = useState("");
  const key = targets.map((t) => `${t.type}:${t.id}`).join(",");

  useEffect(() => {
    let live = true;
    // Destinos nuevos: se olvida el error y lo cargado antes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setError("");
    setItems(null);
    // Una llamada por cada 200 destinos (el máximo de GET /backlinks).
    const chunks = Array.from({ length: Math.ceil(targets.length / MAX_TARGETS) }, (_, i) => targets.slice(i * MAX_TARGETS, (i + 1) * MAX_TARGETS));
    Promise.all(chunks.map((c) => api.listBacklinks(c).then((r) => r.items))).then(
      (lists) => live && setItems([...new Map(lists.flat().map((b) => [b.link_id, b])).values()]),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key resume los destinos
  }, [key]);

  if (error) return <p role="alert" className="text-sm text-focus-ink">{error}</p>;
  if (!items) return <p className="text-sm text-muted">Cargando referencias…</p>;
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul aria-label="Referencias" className="flex flex-col gap-1">
      {items.map((b) => (
        <li key={b.link_id}>
          <Link
            href={hrefFor(b.source_type, b.source_id)}
            className="block rounded-control p-1.5 text-sm hover:bg-app focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted">{KIND[b.source_type]}</span>
              <span className="truncate font-medium text-ink">{b.source_title}</span>
              {/* broken: el destino estuvo en la papelera; el enlace se conserva pero ya no apunta a algo vivo */}
              {b.broken && <span className="font-mono text-[11px] text-focus-ink">enlace roto</span>}
            </span>
            {b.snippet && <span className="line-clamp-2 text-ink-2">{b.snippet}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
