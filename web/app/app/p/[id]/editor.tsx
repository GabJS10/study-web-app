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
import { useMemo, useSyncExternalStore } from "react";
import { api, uploadImage } from "@/lib/api-client";
import type { PageContent } from "@/lib/api-types";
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
export default function Editor(props: { pageId: string; initialContent: PageContent; onChange: (content: PageContent) => void; broken?: ReadonlySet<string> }) {
  const theme = useTheme();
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
              ],
              query,
            )
          }
        />
        {/* `[[` no: BlockNote solo abre un menú con un carácter (triggerCharacter). */}
        <SuggestionMenuController triggerCharacter="@" getItems={searchMentions} />
      </BlockNoteView>
    </BrokenTargets.Provider>
  );
}
