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
import {
  FormattingToolbar,
  FormattingToolbarController,
  getDefaultReactSlashMenuItems,
  getFormattingToolbarItems,
  SuggestionMenuController,
  useComponentsContext,
  useCreateBlockNote,
  usePortalElement,
} from "@blocknote/react";
import { codeBlockOptions, syntaxHighlighter } from "@blocknote/code-block";
import "@blocknote/ariakit/style.css";
import "katex/dist/katex.min.css";
import "./editor.css";
import { useEffect, useMemo } from "react";
import { useTemaEfectivo } from "@/lib/use-tema";
import { api, uploadImage } from "@/lib/api-client";
import type { CommandName, CommandSource, PageContent } from "@/lib/api-types";
import type { AnyEditor } from "./ai-insert";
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

const NONE: ReadonlySet<string> = new Set();

const IA_SELECCION: [string, CommandName][] = [
  ["Resumir", "summarize"],
  ["Explicar", "explain"],
  ["Mapa mental", "mindmap"],
  ["Mapa conceptual", "conceptmap"],
  ["Flashcards", "flashcards"],
  ["Quiz", "quiz"],
];

/** La barra que sale al seleccionar texto: la de BlockNote y, al final, los comandos con IA sobre lo seleccionado. */
function BarraConIA({ onCommand }: { onCommand: (c: CommandName) => void }) {
  const C = useComponentsContext()!;
  const portal = usePortalElement();
  // Un desplegable y no cinco botones: con todos, la barra no cabe en una pantalla de portátil.
  // El primer elemento, «IA», es solo el rótulo (marcado como elegido, la lista lo muestra cerrada).
  const items = [
    { text: "IA", icon: <span aria-hidden="true">✦</span>, onClick: () => {}, isSelected: true },
    ...IA_SELECCION.map(([text, command]) => ({ text, icon: null, onClick: () => onCommand(command), isSelected: false })),
  ];
  return (
    <FormattingToolbar>
      {getFormattingToolbarItems()}
      <C.FormattingToolbar.Select key="ia" items={items} portalElement={portal} />
    </FormattingToolbar>
  );
}

/** Comando pedido desde el menú «/»; `anchor` es el bloque bajo el que se inserta lo aceptado. */
export type AiCommand = { command: CommandName; source: CommandSource; anchor: string };

/** Editor de bloques de una página. Se monta de nuevo (key) al cargar otra versión del contenido. */
export default function Editor(props: {
  pageId: string;
  initialContent: PageContent;
  onChange: (content: PageContent) => void;
  broken?: ReadonlySet<string>;
  /** Comando con IA: la página muestra la vista previa (fuera del editor, que se monta de nuevo al recargar). */
  onCommand?: (c: AiCommand) => void;
  /** El editor montado, para insertar lo aceptado. */
  onReady?: (editor: AnyEditor) => void;
}) {
  const theme = useTemaEfectivo();
  const editor = useCreateBlockNote({
    schema,
    dictionary: es,
    extensions: [syntaxHighlighter],
    // Contenido guardado por esta misma app; una página nueva llega como [] y BlockNote pone un párrafo vacío.
    initialContent: props.initialContent.length ? (props.initialContent as never) : undefined,
    uploadFile: (file) => uploadImage(file, { page_id: props.pageId }),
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

  const { onReady } = props;
  useEffect(() => onReady?.(editor), [editor, onReady]);

  /** Origen: la página entera; «explicar», el bloque actual (o el anterior, si es el párrafo vacío del «/»). */
  function startCommand(command: CommandName) {
    const cur = editor.getTextCursorPosition().block;
    let ids: string[] | undefined;
    if (command === "explain") {
      const empty = Array.isArray(cur.content) && cur.content.length === 0;
      const b = empty ? editor.getPrevBlock(cur) : cur;
      ids = b ? [b.id] : undefined;
    }
    props.onCommand?.({ command, source: { type: "page", id: props.pageId, ...(ids && { block_ids: ids }) }, anchor: cur.id });
  }
  /** Desde la barra de selección: los bloques que toca la selección (enteros); lo aceptado va debajo del último. */
  function selectionCommand(command: CommandName) {
    const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
    props.onCommand?.({ command, source: { type: "page", id: props.pageId, block_ids: blocks.map((b) => b.id) }, anchor: blocks.at(-1)!.id });
  }
  const ai = (title: string, command: CommandName, subtext: string, aliases: string[]) => ({ title, subtext, aliases, group: "IA", onItemClick: () => startCommand(command) });

  return (
    <BrokenTargets.Provider value={props.broken ?? NONE}>
      <BlockNoteView editor={editor} theme={theme} slashMenu={false} formattingToolbar={false} onChange={() => props.onChange(editor.document as PageContent)} className="estudio-editor">
        <SuggestionMenuController
          triggerCharacter="/"
          getItems={async (query) =>
            filterSuggestionItems(
              [
                ...getDefaultReactSlashMenuItems(editor),
                {
                  title: "Diagrama",
                  subtext: "Se dibuja a partir de texto (Mermaid)",
                  aliases: ["mermaid", "diagrama", "flujo"],
                  group: "Bloques de estudio",
                  onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "mermaid" }),
                },
                {
                  title: "Fórmula",
                  subtext: "Ecuación en LaTeX",
                  aliases: ["formula", "fórmula", "latex", "katex", "ecuacion", "ecuación"],
                  group: "Bloques de estudio",
                  onItemClick: () => insertOrUpdateBlockForSlashMenu(editor, { type: "formula" }),
                },
                ai("Resumir", "summarize", "Resumen de la página en viñetas", ["resumir", "resumen", "summarize"]),
                ai("Explicar", "explain", "Explica el bloque en palabras simples", ["explicar", "explain"]),
                ai("Mapa mental", "mindmap", "Las ideas de la página en un árbol", ["mapa", "mental", "mindmap"]),
                ai("Mapa conceptual", "conceptmap", "Conceptos de la página y cómo se relacionan", ["mapa", "conceptual", "conceptos", "relaciones"]),
                ai("Tarjetas", "flashcards", "Preguntas y respuestas para repasar la página", ["flashcards", "tarjetas"]),
                ai("Quiz", "quiz", "Preguntas de opción múltiple de la página", ["quiz", "preguntas"]),
              ],
              query,
            )
          }
        />
        <FormattingToolbarController formattingToolbar={() => <BarraConIA onCommand={selectionCommand} />} />
        {/* `[[` no: BlockNote solo abre un menú con un carácter (triggerCharacter). */}
        <SuggestionMenuController triggerCharacter="@" getItems={searchMentions} />
      </BlockNoteView>
    </BrokenTargets.Provider>
  );
}
