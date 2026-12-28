import { profileKey } from "../../../core/session";
import {
  BlockNoteSchema, createBlockSpec, createCodeBlockSpec, createExtension, createQuoteBlockSpec, defaultBlockSpecs, defaultInlineContentSpecs,
  defaultProps, plainContentToString,
} from "@blocknote/core";
import {
  createReactBlockSpec, createReactInlineContentSpec, SourceBlockWithPreview, SourceInlineContentWithPreview,
} from "@blocknote/react";
import { showDay } from "../database/dates";
import type { StoredBlock } from "../types";
import { DatabaseBlock, PageBlock, PageLink, TableOfContents } from "./blocks";
import { useMath } from "./math";

export const LANGUAGES: Record<string, { name: string; aliases?: string[] }> = {
  text: { name: "Text" }, python: { name: "Python", aliases: ["py"] }, javascript: { name: "JavaScript", aliases: ["js"] },
  typescript: { name: "TypeScript", aliases: ["ts"] }, java: { name: "Java" }, c: { name: "C" }, cpp: { name: "C++", aliases: ["c++"] },
  csharp: { name: "C#", aliases: ["cs"] }, go: { name: "Go" }, rust: { name: "Rust", aliases: ["rs"] }, r: { name: "R" },
  julia: { name: "Julia" }, matlab: { name: "MATLAB" }, sql: { name: "SQL" }, bash: { name: "Shell", aliases: ["sh", "zsh", "shell"] },
  html: { name: "HTML" }, css: { name: "CSS" }, json: { name: "JSON" }, yaml: { name: "YAML", aliases: ["yml"] }, latex: { name: "LaTeX", aliases: ["tex"] },
  markdown: { name: "Markdown", aliases: ["md"] }, haskell: { name: "Haskell", aliases: ["hs"] }, mermaid: { name: "Mermaid" }, dataview: { name: "Dataview" },
};

/** A toggle created by typing is open: you write in it right away. */
export const openToggle = (blockId: string) => localStorage.setItem(profileKey(`toggle-${blockId}`), "true");

/** Enter on the last empty line of a toggle leaves it. */
function leavable<S extends { implementation: { experimental_keyboard?: unknown } }>(spec: S): S {
  const before = spec.implementation.experimental_keyboard;
  const keyboard = (block: unknown) => {
    const set = (typeof before === "function" ? before(block) : before ?? {}) as Record<string, unknown>;
    return set.emptyChildEnter === "stay" ? { ...set, emptyChildEnter: "exit-at-end" } : set;
  };
  return { ...spec, implementation: { ...spec.implementation, experimental_keyboard: keyboard } };
}

/** Quote: a quotation mark then a space. BlockNote's ">" goes to the toggle block. */
const quote = {
  ...createQuoteBlockSpec(),
  extensions: [createExtension({
    key: "notes-citation",
    inputRules: [
      { find: /^["“”«]\s$/u, replace: () => ({ type: "quote", props: {} }) },
      { find: /^>\s$/, replace: ({ editor }) => {
        const { block } = editor.getTextCursorPosition();
        openToggle(block.id);
        return block.type === "heading" ? { type: "heading", props: { isToggleable: true } } : { type: "toggleListItem", props: {} };
      } },
      { find: /\$([^$\s](?:[^$]*[^$\s])?)\$$/, replace: ({ match }) => [{ type: "inlineEquation", props: {}, content: match[1]! }] },
      { find: /^\$\$\s$/, replace: () => ({ type: "equation", props: {} }) },
      { find: /^!!\s$/, replace: () => ({ type: "callout", props: {} }) },
    ],
  })],
};

/** Click on a callout icon: the editor opens the emoji menu. */
export const ICON_EVENT = "notes-icone-encadre";

const callout = createBlockSpec(
  {
    type: "callout",
    propSchema: { icon: { default: "💡" }, backgroundColor: { default: "gray" }, textColor: defaultProps.textColor },
    content: "inline",
  },
  {
    meta: { dropsIntoChildren: () => true },
    experimental_keyboard: { enter: "into-children", splitKeepsChildren: true, emptyChildEnter: "outdent" },
    render: () => {
      const dom = document.createElement("p");
      return { dom, contentDOM: dom };
    },
    renderFrame: (block, editor) => {
      const dom = document.createElement("div");
      dom.className = "notes-callout";
      const icon = document.createElement("button");
      icon.type = "button";
      icon.className = "notes-callout-icon";
      icon.setAttribute("aria-label", "Change icon");
      icon.contentEditable = "false";
      icon.addEventListener("mousedown", (e) => e.preventDefault());
      icon.addEventListener("click", () => editor.isEditable
        && icon.dispatchEvent(new CustomEvent(ICON_EVENT, { bubbles: true, detail: { id: block.id } })));
      const slot = document.createElement("div");
      slot.className = "notes-callout-slot";
      dom.append(icon, slot);
      const show = (b: { props: { icon: string; backgroundColor: string } }) => {
        icon.textContent = b.props.icon;
        dom.dataset.color = b.props.backgroundColor;
        return true;
      };
      show(block);
      return { dom, slot, update: show };
    },
  },
)();

const equation = createReactBlockSpec(
  { type: "equation", propSchema: {}, content: "plain" },
  {
    meta: { hasPreview: true, code: true, selectable: true },
    render: ({ block, editor, contentRef }) => {
      const source = plainContentToString(block.content);
      return <SourceBlockWithPreview block={block} editor={editor} contentRef={contentRef} source={source} {...useMath(source, true)}
        emptySourcePlaceholder="Write an equation" errorPreview="Equation to fix" sourcePlaceholder="E = mc^2" />;
    },
  },
)();

const toc = createReactBlockSpec({ type: "toc", propSchema: {}, content: "none" }, { render: ({ editor }) => <TableOfContents editor={editor} /> })();

const pageBlock = createReactBlockSpec(
  { type: "pageBlock", propSchema: { pageId: { default: 0 } }, content: "none" },
  { render: ({ block }) => <PageBlock id={block.props.pageId} /> },
)();

const databaseBlock = createReactBlockSpec(
  { type: "databaseBlock", propSchema: { databaseId: { default: 0 }, viewId: { default: "" } }, content: "none" },
  { meta: { selectable: false }, render: ({ block, editor }) => (
    <DatabaseBlock id={block.props.databaseId} viewId={block.props.viewId} onView={(viewId) => editor.updateBlock(block, { props: { viewId } })} />) },
)();

const frame = (className: string) => {
  const dom = document.createElement("div");
  dom.className = className;
  return { dom, slot: dom };
};
const columnList = createBlockSpec(
  { type: "columnList", propSchema: {}, content: "none", layoutOnly: true, children: { allow: ["column"], min: 2 } },
  { renderFrame: () => frame("notes-columns") },
)();
const column = createBlockSpec(
  { type: "column", propSchema: {}, content: "none", layoutOnly: true, placeable: "namedOnly", children: { allow: "blocks", exclude: ["columnList"] } },
  { renderFrame: () => frame("notes-column") },
)();

const pageLink = createReactInlineContentSpec(
  { type: "pageLink", propSchema: { pageId: { default: 0 }, label: { default: "" } }, content: "none" },
  { render: ({ inlineContent }) => <PageLink id={inlineContent.props.pageId} label={inlineContent.props.label} /> },
);

const dateMention = createReactInlineContentSpec(
  { type: "dateMention", propSchema: { date: { default: "" } }, content: "none" },
  { render: ({ inlineContent: { props } }) => <span className="notes-date">@{/^\d{4}-\d\d-\d\d/.test(props.date) ? showDay(props.date) : props.date}</span> },
);

const inlineEquation = createReactInlineContentSpec(
  { type: "inlineEquation", propSchema: {}, content: "plain" },
  {
    meta: { hasPreview: true, code: true },
    render: ({ inlineContent, editor, contentRef, node, getPos }) => (
      <InlineEquation source={inlineContent.content} view={{ editor, contentRef, node, getPos }} />),
  },
);

function InlineEquation({ source, view }: { source: string; view: Omit<Parameters<typeof SourceInlineContentWithPreview>[0], "source"> }) {
  return <SourceInlineContentWithPreview {...view} source={source} {...useMath(source, false)}
    emptySourcePlaceholder="equation" errorPreview="equation to fix" sourcePlaceholder="x^2" />;
}

export const schema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    toggleListItem: leavable(defaultBlockSpecs.toggleListItem),
    heading: leavable(defaultBlockSpecs.heading),
    codeBlock: createCodeBlockSpec({ defaultLanguage: "text", supportedLanguages: LANGUAGES }),
    quote, callout, equation, toc, pageBlock, databaseBlock, columnList, column,
  },
  inlineContentSpecs: { ...defaultInlineContentSpecs, pageLink, dateMention, inlineEquation },
});

export type NotesEditor = typeof schema.BlockNoteEditor;
export type NotesBlock = typeof schema.Block;
export type NotesPartialBlock = typeof schema.PartialBlock;

/** A block unknown to this version of the app is shown as text, never silently erased. */
export function readable(blocks: StoredBlock[]): NotesPartialBlock[] {
  return blocks.map((b) => {
    const known = b.type in schema.blockSpecs;
    const children = readable(b.children ?? []);
    if (!known) return { id: b.id, type: "codeBlock", props: { language: "json" }, content: JSON.stringify({ ...b, children: undefined }), children };
    return { ...b, content: b.content ?? undefined, children } as NotesPartialBlock;
  });
}
