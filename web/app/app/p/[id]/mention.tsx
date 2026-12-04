"use client";

// Mención @ (fase 5): inline content de BlockNote con { type, id, label }. El servidor la lee al guardar la página
// (lib/links.ts, readMentions) y mantiene la tabla de enlaces; el chip abre el elemento en su lugar (/app/go).
import { createReactInlineContentSpec } from "@blocknote/react";
import Link from "next/link";
import type { EntityType, MentionResult } from "@/lib/api-types";
import { hrefFor } from "../../references";

export const MENTION_KIND: Record<EntityType, string> = { page: "Páginas", note: "Notas", highlight: "Subrayados", document: "Documentos" };

export const Mention = createReactInlineContentSpec(
  {
    type: "mention",
    propSchema: { type: { default: "page" }, id: { default: "" }, label: { default: "" } },
    content: "none",
  },
  {
    render: ({ inlineContent: { props } }) => (
      <Link
        href={hrefFor(props.type as EntityType, props.id)}
        className="rounded-control bg-accent-soft px-1 text-accent-ink no-underline hover:underline focus-visible:outline-2 focus-visible:outline-accent"
      >
        @{props.label}
      </Link>
    ),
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
