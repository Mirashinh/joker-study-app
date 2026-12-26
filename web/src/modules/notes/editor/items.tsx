import { FilePanelExtension, insertOrUpdateBlockForSlashMenu, SourceBlockWithPreviewExtension } from "@blocknote/core/extensions";
import type { Item } from "../popup";
import type { NotesBlock, NotesEditor, NotesPartialBlock } from "./schema";
import { openToggle } from "./schema";

export interface TurnInto {
  key: string;
  label: string;
  words: string;
  icon: string;
  block: Pick<NotesPartialBlock, "type" | "props">;
  /** Digit of the cmd+option shortcut. */
  digit?: number;
}

/** Types a text can turn into. */
export const TEXT_TYPES: TurnInto[] = [
  { key: "text", label: "Text", words: "text paragraph plain", icon: "T", block: { type: "paragraph", props: {} }, digit: 0 },
  { key: "h1", label: "Heading 1", words: "heading 1 h1 # title", icon: "H1", block: { type: "heading", props: { level: 1, isToggleable: false } }, digit: 1 },
  { key: "h2", label: "Heading 2", words: "heading 2 h2 ## subtitle", icon: "H2", block: { type: "heading", props: { level: 2, isToggleable: false } }, digit: 2 },
  { key: "h3", label: "Heading 3", words: "heading 3 h3 ### subtitle", icon: "H3", block: { type: "heading", props: { level: 3, isToggleable: false } }, digit: 3 },
  { key: "todo", label: "To-do list", words: "to-do todo list checkbox checklist []", icon: "☑", block: { type: "checkListItem", props: {} }, digit: 4 },
  { key: "bullet", label: "Bulleted list", words: "bulleted list bullet unordered ul -", icon: "•", block: { type: "bulletListItem", props: {} }, digit: 5 },
  { key: "number", label: "Numbered list", words: "numbered list ordered ol 1.", icon: "1.", block: { type: "numberedListItem", props: {} }, digit: 6 },
  { key: "toggle", label: "Toggle list", words: "toggle list accordion > collapsible", icon: "▸", block: { type: "toggleListItem", props: {} }, digit: 7 },
  { key: "code", label: "Code", words: "code block snippet program ```", icon: "</>", block: { type: "codeBlock", props: {} }, digit: 8 },
  { key: "th1", label: "Toggle heading 1", words: "toggle heading 1 collapsible", icon: "▸1", block: { type: "heading", props: { level: 1, isToggleable: true } } },
  { key: "th2", label: "Toggle heading 2", words: "toggle heading 2 collapsible", icon: "▸2", block: { type: "heading", props: { level: 2, isToggleable: true } } },
  { key: "th3", label: "Toggle heading 3", words: "toggle heading 3 collapsible", icon: "▸3", block: { type: "heading", props: { level: 3, isToggleable: true } } },
  { key: "quote", label: "Quote", words: "quote blockquote excerpt", icon: "”", block: { type: "quote", props: {} } },
  { key: "callout", label: "Callout", words: "callout note info alert warning tip", icon: "!", block: { type: "callout", props: {} } },
  { key: "equation", label: "Equation", words: "block equation math latex katex formula $$ tex", icon: "∑", block: { type: "equation", props: {} } },
];

const isOpenable = (t: TurnInto) => t.block.type === "toggleListItem" || (t.block.props as { isToggleable?: boolean }).isToggleable === true;
const textIn = (content: unknown): string => Array.isArray(content)
  ? content.map((c: { text?: string; content?: unknown }) => c.text ?? textIn(c.content)).join("") : typeof content === "string" ? content : "";

/** Turn blocks into another type, keeping their text; blocks without text (image, table) stay as they are. */
export function turnInto(editor: NotesEditor, blocks: NotesBlock[], to: TurnInto) {
  editor.transact(() => {
    for (const b of blocks) {
      const from = editor.schema.blockSchema[b.type].content;
      if (from !== "inline" && from !== "plain") continue;
      if (isOpenable(to)) openToggle(b.id);
      const plain = editor.schema.blockSchema[to.block.type!].content === "plain";
      const change = { ...to.block, ...(plain !== (from === "plain") ? { content: textIn(b.content) } : {}) } as NotesPartialBlock;
      editor.updateBlock(b, change);
    }
  });
  if (to.key === "equation" && blocks.length === 1) writeEquation(editor, blocks[0]!.id);
}

export const COLORS: [string, string, string][] = [["default", "Default", "default"], ["gray", "Grey", "grey"], ["brown", "Brown", "brown"], ["orange", "Orange", "orange"],
  ["yellow", "Yellow", "yellow"], ["green", "Green", "green"], ["blue", "Blue", "blue"], ["purple", "Purple", "purple"], ["pink", "Pink", "pink"], ["red", "Red", "red"]];

export function colorItems(set: (prop: "textColor" | "backgroundColor", color: string) => void, now?: { textColor?: string; backgroundColor?: string }, onlySearch = false): Item[] {
  return (["textColor", "backgroundColor"] as const).flatMap((prop) => COLORS.map(([id, name, en]) => ({
    key: `${prop}-${id}`, label: prop === "textColor" ? name : `Background ${name.toLowerCase()}`, words: `colour color ${prop === "textColor" ? "text" : "background highlight"} ${en}`,
    icon: <span className="notes-color" data-kind={prop} data-color={id}>A</span>, group: prop === "textColor" ? "Text colour" : "Background colour",
    checked: now ? (now[prop] ?? "default") === id : undefined, onlySearch, run: () => set(prop, id),
  })));
}

/** Actions the editor asks of the page: they involve the server. */
export interface SlashActions {
  subPage: () => void;
  database: () => void;
  linkPage: () => void;
  existingBase: () => void;
  today: () => void;
  cards: () => void;
}

export function slashItems(editor: NotesEditor, actions: SlashActions): Item[] {
  const insert = (block: NotesPartialBlock) => insertOrUpdateBlockForSlashMenu(editor, block);
  const file = (type: "image" | "video" | "audio" | "file") => () => {
    const { id } = insert({ type });
    editor.getExtension(FilePanelExtension)?.showMenu(id);
  };
  const columns = (n: number) => () => {
    const { id } = insert({ type: "columnList", children: Array.from({ length: n }, () => ({ type: "column" as const, children: [{ type: "paragraph" as const }] })) } as NotesPartialBlock);
    const first = editor.getBlock(id)?.children[0]?.children[0];
    if (first) editor.setTextCursorPosition(first.id);
  };
  const table = () => {
    const { id } = insert({ type: "table", content: { type: "tableContent", headerRows: 1, rows: [{ cells: ["", "", ""] }, { cells: ["", "", ""] }, { cells: ["", "", ""] }] } });
    editor.setTextCursorPosition(id);
  };
  const base = TEXT_TYPES.map((t) => ({ key: t.key, label: t.label, words: t.words, icon: t.icon, group: "Basic blocks", hint: t.digit === undefined ? undefined : `⌘⌥${t.digit}`,
    run: () => {
      const b = insert(t.block as NotesPartialBlock);
      if (isOpenable(t)) openToggle(b.id);
      if (t.key === "equation") writeEquation(editor, b.id);
    } }));
  return [
    { key: "page", label: "Page", words: "sub-page subpage new page", icon: "▤", group: "Pages", run: actions.subPage },
    { key: "link", label: "Link to page", words: "link to page mention [[", icon: "↗", group: "Pages", run: actions.linkPage },
    ...base,
    { key: "divider", label: "Divider", words: "divider line hr --- horizontal", icon: "—", group: "Basic blocks", run: () => void insert({ type: "divider" }) },
    { key: "table", label: "Simple table", words: "table simple grid", icon: "▦", group: "Basic blocks", run: table },
    { key: "inline-equation", label: "Inline equation", words: "inline equation math latex formula $", icon: "√", group: "Inline", run: () => insertEquation(editor) },
    { key: "date", label: "Date", words: "date today mention day", icon: "@", group: "Inline", run: actions.today },
    { key: "image", label: "Image", words: "image picture photo img upload", icon: "▣", group: "Media", run: file("image") },
    { key: "file", label: "File", words: "file pdf attachment upload", icon: "⎘", group: "Media", run: file("file") },
    { key: "video", label: "Video", words: "video movie mp4", icon: "▶", group: "Media", run: file("video") },
    { key: "audio", label: "Audio", words: "audio sound mp3", icon: "♪", group: "Media", run: file("audio") },
    { key: "base", label: "Database", words: "database inline table board kanban calendar", icon: "▥", group: "Databases", run: actions.database },
    { key: "base-link", label: "Existing database", words: "linked database view existing", icon: "⧉", group: "Databases", run: actions.existingBase },
    { key: "toc", label: "Table of contents", words: "table of contents toc outline", icon: "≡", group: "Layout", run: () => void insert({ type: "toc" }) },
    { key: "col2", label: "2 columns", words: "columns two", icon: "▯▯", group: "Layout", run: columns(2) },
    { key: "col3", label: "3 columns", words: "columns three", icon: "▯▯▯", group: "Layout", run: columns(3) },
    { key: "cards", label: "Create cards", words: "flashcards anki cards review", icon: "★", group: "Review", run: actions.cards },
    ...colorItems((prop, color) => editor.updateBlock(editor.getTextCursorPosition().block, { props: { [prop]: color } } as NotesPartialBlock), undefined, true),
  ];
}

/** Open the equation input. */
export function writeEquation(editor: NotesEditor, id: string) {
  editor.setTextCursorPosition(id, "end");
  editor.getExtension(SourceBlockWithPreviewExtension)?.store.setState((s) => ({ ...s, popupOpen: id }));
}

/** Replace the selection with an equation, or open an empty one at the cursor. */
export function insertEquation(editor: NotesEditor) {
  const text = editor.getSelectedText();
  editor.insertInlineContent([{ type: "inlineEquation", props: {}, content: text }] as never, { updateSelection: true });
  // When empty it keeps the cursor: you write the formula right away.
  if (!text) editor._tiptapEditor.commands.setTextSelection(editor.prosemirrorState.selection.from - 1);
  editor.focus();
}
