"use client";

// Menús flotantes del lector: al seleccionar texto (subrayar con un color) y al abrir un subrayado (cambiar color,
// nota, enlazar, papelera). Solo botones: se manejan con Tab/Enter y Escape los cierra (lo hace el visor).
import { useEffect, useRef } from "react";
import type { HighlightColor, HighlightLabels } from "@/lib/api-types";
import { COLOR_BG, COLORS } from "@/lib/highlight-colors";

type Extra = { label: string; onClick: () => void };

export function ColorMenu({ label, labels, current, onPick, extras }: { label: string; labels: HighlightLabels; current?: HighlightColor; onPick: (c: HighlightColor) => void; extras: Extra[] }) {
  const first = useRef<HTMLButtonElement>(null);
  // Foco al primer color sin desplazar la vista (autoFocus desplaza, eso dispara onScroll y el menú se cerraba).
  useEffect(() => first.current?.focus({ preventScroll: true }), []);
  return (
    <div role="toolbar" aria-label={label} className="flex flex-wrap items-center gap-1.5 rounded-control border border-line bg-sheet p-1.5 shadow-lg">
      {COLORS.map((c, i) => (
        <button
          key={c}
          type="button"
          ref={i === 0 ? first : undefined}
          aria-label={labels[c]}
          aria-pressed={current ? current === c : undefined}
          title={labels[c]}
          onClick={() => onPick(c)}
          className={`size-6 rounded-full border border-line ${COLOR_BG[c]} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${current === c ? "ring-2 ring-accent" : ""}`}
        />
      ))}
      {extras.map((x) => (
        <button
          key={x.label}
          type="button"
          onClick={x.onClick}
          className="rounded-control px-2 py-1 text-xs text-ink-2 hover:bg-app focus-visible:outline-2 focus-visible:outline-accent"
        >
          {x.label}
        </button>
      ))}
    </div>
  );
}
