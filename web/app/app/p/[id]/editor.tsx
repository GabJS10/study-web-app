"use client";

import {
  BlockNoteSchema,
  createCodeBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  filterSuggestionItems,
  insertOrUpdateBlockForSlashMenu,
} from "@blocknote/core";
import { es } from "@blocknote/core/locales";
import { BlockNoteView } from "@blocknote/ariakit";
import { getDefaultReactSlashMenuItems, SuggestionMenuController, useCreateBlockNote } from "@blocknote/react";
import { codeBlockOptions, syntaxHighlighter } from "@blocknote/code-block";
import "@blocknote/ariakit/style.css";
import "katex/dist/katex.min.css";
import "./editor.css";
import { useMemo, useState, useSyncExternalStore } from "react";
import { v7 } from "uuid";
import { api, uploadImage } from "@/lib/api-client";
import type { CommandName, CommandSource, PageContent } from "@/lib/api-types";
import { AiPreview } from "../../ai-preview";
import { insertResult } from "./ai-insert";
import { FormulaBlock, MermaidBlock } from "./blocks";
import { BrokenTargets, latestOnly, Mention, mentionItems } from "./mention";

const MENTION_DELAY_MS = 200; // espera entre teclas del menú @ antes de buscar

const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    codeBlock: createCodeBlockSpec(codeBlockOptions),
    mermaid: MermaidBlock(),
    formula: FormulaBlock(),
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, mention: Mention },
});

function subscribeTheme(cb: () => void) {
  const mq = matchMedia("(prefers-color-scheme: dark)");
  mq.addEventListener("change", cb);
  const obs = new MutationObserver(cb);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => {
    mq.removeEventListener("change", cb);
    obs.disconnect();
  };
}

/** Tema efectivo: el que fija <html data-theme>, o el del sistema. */
function useTheme(): "light" | "dark" {
  return useSyncExternalStore(
    subscribeTheme,
    () => {
      const t = document.documentElement.dataset.theme;
      return t === "dark" || t === "light" ? t : matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    },
    () => "light",
  );
}

const NONE: ReadonlySet<string> = new Set();

/** Editor de bloques de una página. Se monta de nuevo (key) al cargar otra versión del contenido. */
export default function Editor(props: {
  pageId: string;
  initialContent: PageContent;
  onChange: (content: PageContent) => void;
  broken?: ReadonlySet<string>;
  /** Guarda lo pendiente antes de un comando con IA: el servidor lee el texto guardado. */
  beforeCommand?: () => Promise<unknown>;
}) {
  const theme = useTheme();
  const [cmd, setCmd] = useState<{ key: string; command: CommandName; source: CommandSource; anchor: string } | null>(null);
  const editor = useCreateBlockNote({
    schema,
    dictionary: es,
    extensions: [syntaxHighlighter],
    // Contenido guardado por esta misma app; una página nueva llega como [] y BlockNote pone un párrafo vacío.
    initialContent: props.initialContent.length ? (props.initialContent as never) : undefined,
    uploadFile: (file) => uploadImage(file, props.pageId),
  });
  // Estable: BlockNote la tiene entre las dependencias de su búsqueda; si cambia en cada render, vuelve a buscar.
  const searchMentions = useMemo(
    () =>
      latestOnly(async (query: string) => {
        if (!query.trim()) return [];
        const r = await api.searchMentions(query.trim().slice(0, 100)).catch(() => ({ items: [] }));
        return mentionItems(r.items, (m) => editor.insertInlineContent([{ type: "mention", props: { type: m.type, id: m.id, label: m.label } }, " "]));
      }, MENTION_DELAY_MS),
    [editor],
  );

  /** Origen: los bloques seleccionados; para «explicar», el bloque actual (o el anterior, si es el párrafo vacío del «/»); si no, la página. */
  function startCommand(command: CommandName) {
    const cur = editor.getTextCursorPosition().block;
    let ids = editor.getSelection()?.blocks.map((b) => b.id);
    if (!ids?.length && command === "explain") {
      const empty = Array.isArray(cur.content) && cur.content.length === 0;
      const b = empty ? editor.getPrevBlock(cur) : cur;
      ids = b ? [b.id] : undefined;
    }
    setCmd({ key: v7(), command, source: { type: "page", id: props.pageId, ...(ids?.length && { block_ids: ids }) }, anchor: cur.id });
  }
  const ai = (title: string, command: CommandName, subtext: string, aliases: string[]) => ({ title, subtext, aliases, group: "IA", onItemClick: () => startCommand(command) });

  return (
    <BrokenTargets.Provider value={props.broken ?? NONE}>
      <BlockNoteView editor={editor} theme={theme} slashMenu={false} onChange={() => props.onChange(editor.document as PageContent)} className="estudio-editor">
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) =>
            filterSuggestionItems(
              [
                ...getDefaultReactSlashMenuItems(editor),
                {
                  title: "Diagrama Mermaid",
                  subtext: "Diagrama a partir de texto",
                  aliases: ["mermaid", "diagrama", "flujo"],
                  group: "Bloques de estudio",
                  onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "mermaid" }),
                },
                {
                  title: "Fórmula",
                  subtext: "Ecuación en LaTeX (KaTeX)",
                  aliases: ["formula", "fórmula", "latex", "katex", "ecuacion", "ecuación"],
                  group: "Bloques de estudio",
                  onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "formula" }),
                },
                ai("Resumir", "summarize", "Resumen de la página en viñetas", ["resumir", "resumen", "summarize"]),
                ai("Explicar", "explain", "Explica el bloque en palabras simples", ["explicar", "explain"]),
                ai("Mapa conceptual", "mindmap", "Mapa de la página como diagrama", ["mapa", "mindmap"]),
                ai("Flashcards", "flashcards", "Tarjetas de repaso de la página", ["flashcards", "tarjetas"]),
                ai("Quiz", "quiz", "Preguntas de opción múltiple de la página", ["quiz", "preguntas"]),
              ],
              query,
            )
          }
        />
        {/* `[[` no: BlockNote solo abre un menú con un carácter (triggerCharacter). */}
        <SuggestionMenuController triggerCharacter="@" getItems={searchMentions} />
      </BlockNoteView>
      {cmd && (
        <div className="sticky bottom-3 z-10 mt-3">
          <AiPreview
            key={cmd.key}
            command={cmd.command}
            source={cmd.source}
            prepare={props.beforeCommand}
            onInsert={(r) => insertResult(editor, cmd.anchor, r)}
            onClose={() => setCmd(null)}
          />
        </div>
      )}
    </BrokenTargets.Provider>
  );
}
