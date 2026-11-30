"use client";

import { createReactBlockSpec, type ReactCustomBlockRenderProps } from "@blocknote/react";
import katex from "katex";
import { useEffect, useId, useState } from "react";

// Bloques propios: guardan su texto en props (Notion 00.1/09) y se dibujan en el navegador.
// Un texto inválido muestra el error dentro del bloque y nunca rompe la página.

function SourceEditor(props: { label: string; value: string; rows: number; onSave: (v: string) => void; onClose: () => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-mono text-[11px] text-muted">
        {props.label}
      </label>
      <textarea
        id={id}
        autoFocus
        rows={props.rows}
        defaultValue={props.value}
        spellCheck={false}
        // El editor de BlockNote no debe procesar las teclas de este campo.
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") props.onClose();
        }}
        onBlur={(e) => {
          props.onSave(e.currentTarget.value);
          props.onClose();
        }}
        className="w-full rounded-control border border-line bg-app p-2 font-mono text-[13px] text-ink"
      />
    </div>
  );
}

function BlockFrame(props: { title: string; editing: boolean; onEdit: () => void; children: React.ReactNode }) {
  return (
    <div contentEditable={false} className="my-1 w-full overflow-hidden rounded-block border border-line">
      <div className="flex items-center justify-between border-b border-line bg-app px-3.5 py-2 font-mono text-[11px] text-muted">
        <span>{props.title}</span>
        {!props.editing && (
          <button onClick={props.onEdit} className="text-[11px] text-muted hover:text-ink">
            Editar
          </button>
        )}
      </div>
      <div className="p-4">{props.children}</div>
    </div>
  );
}

function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="font-mono text-[12px] text-focus-ink">
      {children}
    </p>
  );
}

function MermaidView({ code }: { code: string }) {
  const id = useId().replace(/:/g, "");
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default; // ~1 MB: solo se carga si la página tiene este bloque
        const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "neutral" });
        const out = await mermaid.render(`mmd-${id}`, code);
        if (alive) {
          setSvg(out.svg);
          setError("");
        }
      } catch (e) {
        if (alive) setError((e as Error).message || "Diagrama inválido.");
      }
    })();
    return () => {
      alive = false;
    };
  }, [code, id]);
  if (error) return <ErrorText>Error en el diagrama: {error}</ErrorText>;
  // securityLevel "strict": Mermaid sanea el SVG (sin scripts ni HTML en las etiquetas).
  return <div className="flex justify-center overflow-x-auto" dangerouslySetInnerHTML={{ __html: svg }} />;
}

const mermaidConfig = {
  type: "mermaid",
  propSchema: { code: { default: "graph TD\n  A[Ventas] --> B[Margen de contribución]" } },
  content: "none",
} as const;

function MermaidRender({ block, editor }: ReactCustomBlockRenderProps<typeof mermaidConfig>) {
  const [editing, setEditing] = useState(false);
  return (
    <BlockFrame title="MERMAID" editing={editing} onEdit={() => setEditing(true)}>
      {editing ? (
        <SourceEditor
          label="Código del diagrama"
          value={block.props.code}
          rows={6}
          onSave={(code) => editor.updateBlock(block, { props: { code } })}
          onClose={() => setEditing(false)}
        />
      ) : (
        <div role="button" tabIndex={0} aria-label="Editar diagrama" onClick={() => setEditing(true)} onKeyDown={(e) => e.key === "Enter" && setEditing(true)}>
          <MermaidView code={block.props.code} />
        </div>
      )}
    </BlockFrame>
  );
}

export const MermaidBlock = createReactBlockSpec(mermaidConfig, { render: MermaidRender });

/** HTML de KaTeX para una fórmula, o el mensaje de error si el LaTeX es inválido. */
export function renderFormula(latex: string): { html: string } | { error: string } {
  try {
    return { html: katex.renderToString(latex, { displayMode: true, throwOnError: true, output: "html" }) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const formulaConfig = { type: "formula", propSchema: { latex: { default: "PE = \\frac{CF}{P - CV}" } }, content: "none" } as const;

function FormulaRender({ block, editor }: ReactCustomBlockRenderProps<typeof formulaConfig>) {
  const [editing, setEditing] = useState(false);
  const out = renderFormula(block.props.latex);
  return (
    <BlockFrame title="FÓRMULA · LaTeX" editing={editing} onEdit={() => setEditing(true)}>
      {editing ? (
        <SourceEditor
          label="Fórmula en LaTeX"
          value={block.props.latex}
          rows={2}
          onSave={(latex) => editor.updateBlock(block, { props: { latex } })}
          onClose={() => setEditing(false)}
        />
      ) : "error" in out ? (
        <ErrorText>Error en la fórmula: {out.error}</ErrorText>
      ) : (
        <div
          role="button"
          tabIndex={0}
          aria-label={`Fórmula: ${block.props.latex}. Editar`}
          onClick={() => setEditing(true)}
          onKeyDown={(e) => e.key === "Enter" && setEditing(true)}
          className="overflow-x-auto text-[1.15em]"
          // KaTeX escapa el texto de entrada; con trust desactivado (por defecto) no admite HTML ni enlaces.
          dangerouslySetInnerHTML={{ __html: out.html }}
        />
      )}
    </BlockFrame>
  );
}

export const FormulaBlock = createReactBlockSpec(formulaConfig, { render: FormulaRender });
