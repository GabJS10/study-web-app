"use client";

// Mención @ (fase 5): inline content de BlockNote con { type, id, label }. El servidor la lee al guardar la página
// (lib/links.ts, readMentions) y mantiene la tabla de enlaces; el chip abre el elemento en su lugar (/app/go).
import { createReactInlineContentSpec } from "@blocknote/react";
import Link from "next/link";
import { createContext, useContext } from "react";
import type { EntityType, MentionResult } from "@/lib/api-types";
import { hrefFor } from "../../references";

export const MENTION_KIND: Record<EntityType, string> = { page: "Páginas", note: "Notas", highlight: "Subrayados", document: "Documentos" };

/** Destinos de las menciones de la página que están en la papelera (los da GET /links de la página). */
export const BrokenTargets = createContext<ReadonlySet<string>>(new Set());

export function MentionChip({ type, id, label }: { type: EntityType; id: string; label: string }) {
  const broken = useContext(BrokenTargets).has(id.toLowerCase());
  return (
    <Link
      // Con "!": la regla de BlockNote para los <a> del editor está fuera de @layer y le gana a las utilidades.
      href={hrefFor(type, id)}
      className={`rounded-control bg-accent-soft px-1 text-accent-ink! focus-visible:outline-2 focus-visible:outline-accent ${broken ? "line-through! opacity-70" : "no-underline! hover:underline!"}`}
    >
      @{label}
      {broken && <span className="sr-only"> (en la papelera)</span>}
    </Link>
  );
}

export const Mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: { type: { default: "page" }, id: { default: "" }, label: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent: { props } }) => <MentionChip type={props.type as EntityType} id={props.id} label={props.label} />,
  },
);

/** Resultados del menú @ agrupados por tipo (BlockNote agrupa por `group` si vienen seguidos). */
export function mentionItems(results: MentionResult[], insert: (r: MentionResult) => void) {
  const order: EntityType[] = ["page", "note", "highlight", "document"];
  return order.flatMap((t) =>
    results
      .filter((r) => r.type === t)
      .map((r) => ({ title: r.label, subtext: r.snippet, group: MENTION_KIND[t], onItemClick: () => insert(r) })),
  );
}

/** Búsqueda del menú @: espera `ms` sin teclas nuevas y solo la última llama a `fn`; las anteriores devuelven []. */
export function latestOnly<T>(fn: (q: string) => Promise<T[]>, ms: number) {
  let seq = 0;
  return async (q: string): Promise<T[]> => {
    const n = ++seq;
    await new Promise((r) => setTimeout(r, ms));
    return n === seq ? fn(q) : [];
  };
}
