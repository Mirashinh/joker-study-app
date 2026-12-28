import { mediaUrl } from "../../../core/session";
import { en } from "@blocknote/core/locales";
import { SideMenuExtension, SourceBlockWithPreviewExtension, SuggestionMenu } from "@blocknote/core/extensions";
import { BlockNoteView } from "@blocknote/mantine";
import "@blocknote/mantine/style.css";
import {
  AddBlockButton, FormattingToolbar, FormattingToolbarController, getFormattingToolbarItems, SideMenu, SideMenuController, SuggestionMenuController,
  type SuggestionMenuProps, useBlockNoteEditor, useComponentsContext, useCreateBlockNote, useExtension, useExtensionState,
} from "@blocknote/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../../core/api";
import { navigate } from "../../../core/router";
import { addDays, showDay, today } from "../database/dates";
import { EmojiPicker, PageIcon } from "../EmojiPicker";
import { type Anchor, anchorOf, filterItems, fold, type Item, Menu } from "../popup";
import { createPage, treePages, uploadFile } from "../store";
import { type Hit, pageHref, type PageRef, type StoredBlock, titleOf } from "../types";
import { goToBlock } from "./blocks";
import { HostContext, useHost } from "./context";
import { colorItems, insertEquation, type SlashActions, slashItems, TEXT_TYPES, turnInto } from "./items";
import { ICON_EVENT, type NotesBlock, type NotesEditor, type NotesPartialBlock, readable, schema } from "./schema";

const dictionary = {
  ...en,
  placeholders: {
    ...en.placeholders, default: "Write, or type / to choose a block", heading: "Heading", toggleListItem: "Toggle", bulletListItem: "List", numberedListItem: "List",
    checkListItem: "To-do", callout: "Write in the callout", quote: "Quote",
  },
  // Clearer wording than the default for an upload.
  file_panel: {
    ...en.file_panel,
    upload: { ...en.file_panel.upload, title: "Import", file_placeholder: { image: "Choose an image", video: "Choose a video", audio: "Choose a sound", file: "Choose a file" } },
    embed: { ...en.file_panel.embed, title: "Link" },
  },
  side_menu: { add_block_label: "Add a block", drag_handle_label: "Drag, or click for the menu" },
};

export interface EditorProps {
  pageId: number;
  initial: StoredBlock[];
  readOnly?: boolean;
  small?: boolean;
  /** Block to show on opening (link to a block). */
  target?: string;
  onChange?: (read: () => StoredBlock[]) => void;
  onLeave?: () => void;
  onOpenPage: (id: number) => void;
  onSearch?: () => void;
  onCards?: (text: string) => void;
  /** Lets the page place the cursor in the text. */
  onReady?: (focus: () => void) => void;
}

export default function Editor(props: EditorProps) {
  const { pageId, initial, readOnly = false, small, target, onOpenPage } = props;
  const editor = useCreateBlockNote({
    schema, dictionary, initialContent: initial.length ? readable(initial) : undefined,
    uploadFile: async (file) => {
      const { url, name } = await uploadFile(file);
      return { props: { url, name } };
    },
    resolveFileUrl: async (url) => mediaUrl(url),
    tables: { splitCells: true, cellBackgroundColor: true, cellTextColor: true, headers: true },
    tabBehavior: "prefer-indent",
    links: {
      onClick: (e) => {
        const href = (e.target as Element).closest("a")?.getAttribute("href") ?? "";
        const inside = /#(\/notes\/\d+.*)$/.exec(href);
        if (inside && (href.startsWith("#") || href.startsWith(location.origin))) navigate(inside[1]!);
        else if (/^(https?|mailto|tel|obsidian|zotero):|^\/api\/notes\/files\//i.test(href)) window.open(mediaUrl(href), "_blank", "noopener,noreferrer");
        return true;
      },
    },
    sideMenu: { hoverMargin: 60 },
    domAttributes: { editor: { "aria-label": "Page text", spellcheck: "true", lang: "en" } },
  }, []) as unknown as NotesEditor;
  const latest = useRef(props);
  useEffect(() => void (latest.current = props));
  const [menu, setMenu] = useState<{ anchor: Anchor; blocks: string[] } | null>(null);
  const [icon, setIcon] = useState<{ anchor: Anchor; id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stop = editor.onChange(() => latest.current.onChange?.(() => editor.document as unknown as StoredBlock[]));
    latest.current.onReady?.(() => {
      const first = editor.document[0];
      if (first) editor.setTextCursorPosition(first.id, "start");
      editor.focus();
    });
    return () => {
      stop?.();
      latest.current.onLeave?.();
    };
  }, [editor]);

  useEffect(() => {
    if (!target) return;
    const timer = setTimeout(() => goToBlock(root.current, target), 250);
    return () => clearTimeout(timer);
  }, [target]);

  const host = useMemo(() => ({ pageId, readOnly, openPage: onOpenPage }), [pageId, readOnly, onOpenPage]);

  const attempt = useCallback(async (fn: () => Promise<void>) => {
    try {
      setError(null);
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const actions = useMemo<SlashActions>(() => {
    const at = () => editor.getTextCursorPosition().block.id;
    const put = (id: string, block: NotesPartialBlock) => {
      const b = editor.getBlock(id);
      if (!b) return;
      if (Array.isArray(b.content) && !b.content.length && b.type === "paragraph") editor.updateBlock(b, block);
      else editor.insertBlocks([block], b, "after");
    };
    const text = (t: string) => {
      editor.insertInlineContent(t);
      editor.focus();
    };
    return {
      subPage: () => {
        const id = at();
        void attempt(async () => {
          const page = await createPage({ parent_id: pageId });
          put(id, { type: "pageBlock", props: { pageId: page.id } });
          latest.current.onOpenPage(page.id);
        });
      },
      database: () => {
        const id = at();
        void attempt(async () => {
          const base = await createPage({ parent_id: pageId, kind: "database" });
          put(id, { type: "databaseBlock", props: { databaseId: base.id } });
        });
      },
      linkPage: () => text("[["),
      existingBase: () => text("[[base:"),
      today: () => editor.insertInlineContent([{ type: "dateMention", props: { date: today() } }, " "]),
      cards: () => latest.current.onCards?.(""),
    };
  }, [editor, pageId, attempt]);

  const selected = () => (editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block]) as NotesBlock[];
  const openMenu = (blocks: NotesBlock[], anchor?: Anchor) => {
    const el = root.current?.querySelector(`[data-id="${CSS.escape(blocks[0]!.id)}"]`);
    const place = anchor ?? (el ? { ...anchorOf(el), bottom: el.getBoundingClientRect().top + 28 } : undefined);
    if (place) setMenu({ anchor: place, blocks: blocks.map((b) => b.id) });
  };

  const duplicate = (blocks: NotesBlock[]) => {
    const copies = blocks.map(withoutIds);
    const [first] = editor.insertBlocks(copies, blocks.at(-1)!, "after");
    if (first && first.content !== undefined) editor.setTextCursorPosition(first.id, "end");
  };

  /** Notion-style shortcuts. Taken before the editor, which uses some of them differently. */
  const keys = (e: React.KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (readOnly || !editor.domElement?.contains(e.target as Node) || (e.target as Element).closest(".notes-inlinebase")) return;
    if (!mod && !e.shiftKey && e.key === "Enter" && !e.nativeEvent.isComposing) {
      // Enter ends the equation and continues on the next line.
      const { block, nextBlock } = editor.getTextCursorPosition();
      const source = editor.getExtension(SourceBlockWithPreviewExtension)?.store;
      if (block.type !== "equation" || source?.state.popupOpen !== block.id) return;
      e.preventDefault();
      e.stopPropagation();
      source.setState((s) => ({ ...s, popupOpen: undefined }));
      const next = nextBlock?.type === "paragraph" ? nextBlock : editor.insertBlocks([{ type: "paragraph" }], block, "after")[0]!;
      editor.setTextCursorPosition(next.id, "start");
      return;
    }
    if (!mod) return;
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
    const run = (fn: () => void) => {
      e.preventDefault();
      e.stopPropagation();
      fn();
    };
    if (e.altKey && digit) {
      const to = TEXT_TYPES.find((t) => t.digit === Number(digit));
      if (to) run(() => turnInto(editor, selected(), to));
    } else if (e.altKey) return;
    else if (e.key.toLowerCase() === "d" && !e.shiftKey) run(() => duplicate(selected()));
    else if (e.key === "/" || e.code === "Slash") run(() => openMenu(selected()));
    else if (e.key.toLowerCase() === "e" && e.shiftKey) run(() => insertEquation(editor));
    else if (e.key.toLowerCase() === "e") run(() => editor.toggleStyles({ code: true }));
    else if (e.key.toLowerCase() === "k" && editor.prosemirrorState.selection.empty) run(() => props.onSearch?.());
    else if (e.key === "Enter") {
      const { block } = editor.getTextCursorPosition();
      if (block.type === "checkListItem") run(() => editor.updateBlock(block, { props: { checked: !block.props.checked } }));
      else root.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(block.id)}"] .bn-toggle-button`)?.click();
    }
  };

  /** A click below the text continues the page. */
  const below = (e: React.MouseEvent) => {
    const last = editor.document.at(-1);
    const el = last && root.current?.querySelector(`[data-id="${CSS.escape(last.id)}"]`);
    if (readOnly || e.target !== editor.domElement || !last || !el || e.clientY <= el.getBoundingClientRect().bottom) return;
    e.preventDefault();
    const empty = last.type === "paragraph" && !last.content.length && !last.children.length;
    editor.setTextCursorPosition((empty ? last : editor.insertBlocks([{ type: "paragraph" }], last, "after")[0]!).id);
    editor.focus();
  };

  const blockItems = (ids: string[]): Item[] => {
    const blocks = ids.flatMap((id) => (editor.getBlock(id) as NotesBlock | undefined) ?? []);
    const one = blocks[0];
    if (!one) return [];
    const spec = editor.schema.blockSchema[one.type];
    const textual = blocks.some((b) => ["inline", "plain"].includes(editor.schema.blockSchema[b.type].content));
    const now = one.props as { textColor?: string; backgroundColor?: string };
    const accepted = Object.keys(spec.propSchema);
    const isNow = (t: (typeof TEXT_TYPES)[number]) => t.block.type === one.type && (one.type !== "heading"
      || (one.props.level === (t.block.props as { level: number }).level && !!(one.props as { isToggleable?: boolean }).isToggleable === (t.block.props as { isToggleable: boolean }).isToggleable));
    return [
      { key: "copy", label: "Duplicate", words: "duplicate copy", icon: "⧉", hint: "⌘D", group: "Actions", run: () => duplicate(blocks) },
      { key: "link", label: "Copy link to this block", words: "copy link url", icon: "↗", group: "Actions",
        run: () => void attempt(() => navigator.clipboard.writeText(`${location.origin}${location.pathname}#${pageHref(pageId)}/bloc/${one.id}`)) },
      { key: "up", label: "Move up", words: "move up", icon: "↑", hint: "⌘⇧↑", group: "Actions", run: () => editor.moveBlocksUp(one) },
      { key: "down", label: "Move down", words: "move down", icon: "↓", hint: "⌘⇧↓", group: "Actions", run: () => editor.moveBlocksDown(one) },
      ...(textual ? [{ key: "cards", label: "Create cards", words: "flashcards anki", icon: "★", group: "Actions", run: () => props.onCards?.(textOfBlocks(editor, blocks)) }] : []),
      { key: "delete", label: "Delete", words: "delete remove", icon: "✕", group: "Actions", danger: true, run: () => editor.removeBlocks(ids) },
      ...(textual ? TEXT_TYPES.map((t) => ({ key: t.key, label: t.label, words: `turn into ${t.words}`, icon: t.icon, group: "Turn into",
        hint: t.digit === undefined ? undefined : `⌘⌥${t.digit}`, checked: isNow(t), run: () => turnInto(editor, blocks, t) })) : []),
      ...colorItems((prop, color) => editor.transact(() => blocks.forEach((b) => prop in editor.schema.blockSchema[b.type].propSchema
        && editor.updateBlock(b, { props: { [prop]: color } } as NotesPartialBlock))), now).filter((i) => accepted.includes(i.key.split("-")[0]!)),
    ];
  };

  const slash = useMemo(() => slashItems(editor, actions), [editor, actions]);
  const pick = useCallback((item: Item) => item.run(), []);
  const getSlash = useCallback(async (query: string) => filterItems(slash, query), [slash]);
  const getLinks = useCallback((query: string) => linkItems(editor, query, pageId), [editor, pageId]);
  const getMentions = useCallback(async (query: string) => [...dateItems(editor, query), ...await linkItems(editor, query, pageId)], [editor, pageId]);

  useEffect(() => {
    const el = root.current!;
    const open = (e: Event) => setIcon({ anchor: anchorOf(e.target as Element), id: (e as CustomEvent<{ id: string }>).detail.id });
    el.addEventListener(ICON_EVENT, open);
    return () => el.removeEventListener(ICON_EVENT, open);
  }, []);

  return (
    <HostContext.Provider value={host}>
      <div ref={root} className={`notes-editorbox ${small ? "small" : ""}`} onKeyDownCapture={keys} onMouseDown={below}>
        {error && <p className="notes-error" role="alert">{error}</p>}
        <BlockNoteView editor={editor} editable={!readOnly} theme="light" className="notes-editor"
          slashMenu={false} sideMenu={false} formattingToolbar={false} emojiPicker={false}>
          <SuggestionMenuController triggerCharacter="/" getItems={getSlash} suggestionMenuComponent={Suggestions} onItemClick={pick}
            shouldOpen={(tr) => !tr.selection.$from.parent.type.isInGroup("tableContent") && !tr.selection.$from.parent.type.spec.code} />
          <SuggestionMenuController triggerCharacter="[[" getItems={getLinks} suggestionMenuComponent={Suggestions} onItemClick={pick} />
          <SuggestionMenuController triggerCharacter="@" getItems={getMentions} suggestionMenuComponent={Suggestions} onItemClick={pick} shouldOpen={afterSpace} />
          <SideMenuController sideMenu={() => <Handle onOpen={(id, anchor) => {
            const group = editor.getSelection()?.blocks as NotesBlock[] | undefined;
            const block = editor.getBlock(id) as NotesBlock | undefined;
            if (block) openMenu(group?.some((b) => b.id === id) ? group : [block], anchor);
          }} />} />
          <FormattingToolbarController formattingToolbar={() => <Toolbar onCards={props.onCards} />} />
        </BlockNoteView>
        {menu && <Menu anchor={menu.anchor} label="Block menu" width={300} placeholder="Search an action" items={blockItems(menu.blocks)}
          onClose={() => (setMenu(null), editor.focus())} />}
        {icon && <EmojiPicker anchor={icon.anchor} onClose={() => setIcon(null)} onPick={(emoji) => {
          const b = editor.getBlock(icon.id);
          if (b?.type === "callout") editor.updateBlock(b, { props: { icon: emoji ?? "💡" } });
        }} />}
      </div>
    </HostContext.Provider>
  );
}

/** "@" only opens the menu at the start of a word: an email address stays text. */
const afterSpace = (tr: { selection: { $from: { parent: { textBetween: (a: number, b: number, c?: string, d?: string) => string }; parentOffset: number } } }) => {
  const { parent, parentOffset } = tr.selection.$from;
  const before = parent.textBetween(Math.max(0, parentOffset - 2), parentOffset, undefined, " ").replace(/@$/, "").slice(-1);
  return !before || /[\s(«"']/.test(before);
};

function withoutIds(b: NotesBlock): NotesPartialBlock {
  return { type: b.type, props: b.props, content: b.content, children: b.children.map((c) => withoutIds(c as NotesBlock)) } as NotesPartialBlock;
}

const textOfBlocks = (editor: NotesEditor, blocks: NotesBlock[]) => editor.blocksToMarkdownLossy(blocks as NotesPartialBlock[]).trim();

function Suggestions({ items, selectedIndex, onItemClick, loadingState }: SuggestionMenuProps<Item>) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => void list.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" }), [selectedIndex]);
  let group: string | undefined;
  return (
    <div className="notes-popup notes-suggest notes-items" id="bn-suggestion-menu" role="listbox" ref={list}>
      {items.map((item, i) => {
        const head = item.group !== group && item.group;
        group = item.group;
        return (
          <div key={item.key} role="none">
            {head && <div className="notes-group">{head}</div>}
            <button type="button" role="option" id={`bn-suggestion-menu-item-${i}`} aria-selected={i === selectedIndex} data-active={i === selectedIndex || undefined} className="notes-item"
              onMouseDown={(e) => e.preventDefault()} onClick={() => onItemClick?.(item)}>
              <span className="notes-item-icon" aria-hidden>{item.icon}</span>
              <span className="notes-item-label">{item.label}</span>
              {item.hint && <span className="notes-hint">{item.hint}</span>}
            </button>
          </div>
        );
      })}
      {!items.length && <p className="notes-none">{loadingState === "loaded" ? "No results" : "Search…"}</p>}
    </div>
  );
}

function insertLink(editor: NotesEditor, id: number) {
  editor.insertInlineContent([{ type: "pageLink", props: { pageId: id, label: "" } }, " "]);
}

const RECENT = 6;

async function linkItems(editor: NotesEditor, query: string, here: number): Promise<Item[]> {
  const base = /^base:/i.test(query);
  const q = query.replace(/^base:/i, "").trim();
  let found: (PageRef & { parent?: string | null })[] = [];
  try {
    found = q ? await api.get<Hit[]>(`/notes/search?limit=30&q=${encodeURIComponent(q)}`) : await api.get<PageRef[]>(`/notes/recent?limit=${base ? 100 : RECENT + 1}`);
  } catch {
    found = treePages().filter((p) => fold(p.title).includes(fold(q)));
  }
  // A link is searched by page name, not by its text.
  const named = found.filter((p) => p.id !== here && (!base || p.kind === "database") && fold(q).split(/\s+/).every((w) => fold(p.title).includes(w))).slice(0, 8);
  const items: Item[] = named.map((p) => ({
    key: String(p.id), label: titleOf(p), icon: <PageIcon icon={p.icon} kind={p.kind} />, hint: p.parent, group: base ? "Databases" : "Pages",
    run: () => {
      if (base) {
        const { block } = editor.getTextCursorPosition();
        editor.insertBlocks([{ type: "databaseBlock", props: { databaseId: p.id } }], block, "after");
        if (Array.isArray(block.content) && !block.content.length) editor.removeBlocks([block]);
      } else insertLink(editor, p.id);
    },
  }));
  if (q && !base && !named.some((p) => fold(p.title) === fold(q))) {
    items.push({ key: "new", label: `Create “${q}”`, icon: "+", group: "New page", run: () => {
      void createPage({ title: q, parent_id: here }).then((p) => insertLink(editor, p.id)).catch(() => editor.insertInlineContent(q));
    } });
  }
  return items;
}

const DAYS: [string, string, number][] = [["Today", "today", 0], ["Tomorrow", "tomorrow", 1], ["Yesterday", "yesterday", -1]];

function dateItems(editor: NotesEditor, query: string): Item[] {
  const mention = (label: string, date: string): Item =>
    ({ key: `date-${label}`, label, hint: showDay(date), icon: "@", group: "Date", run: () => editor.insertInlineContent([{ type: "dateMention", props: { date } }, " "]) });
  const q = fold(query);
  const typed = /^(\d{1,2})[/.](\d{1,2})(?:[/.](\d{4}))?$/.exec(q);
  if (typed) {
    const date = `${typed[3] ?? today().slice(0, 4)}-${typed[2]!.padStart(2, "0")}-${typed[1]!.padStart(2, "0")}`;
    const real = !Number.isNaN(Date.parse(date)) && new Date(`${date}T12:00:00Z`).toISOString().startsWith(date);
    return real ? [mention(showDay(date), date)] : [];
  }
  return DAYS.filter(([, name]) => name.startsWith(q)).map(([label, , n]) => mention(label, addDays(today(), n)));
}

/** Handle: drag to move, click for the menu. */
function Handle({ onOpen }: { onOpen: (id: string, anchor: Anchor) => void }) {
  const Components = useComponentsContext()!;
  const side = useExtension(SideMenuExtension);
  const id = useExtensionState(SideMenuExtension, { selector: (s) => s?.blockId });
  const { readOnly } = useHost();
  if (!id || readOnly) return null;
  return (
    <SideMenu>
      <AddBlockButton />
      <Components.SideMenu.Button className="bn-side-menu-button" label={dictionary.side_menu.drag_handle_label} draggable
        onDragStart={(e) => side.blockDragStart(e, id)} onDragEnd={() => side.blockDragEnd()}
        icon={<span className="notes-handle" aria-hidden onClick={(e) => onOpen(id, anchorOf(e.currentTarget))}>⠿</span>} />
    </SideMenu>
  );
}

function Toolbar({ onCards }: { onCards?: (text: string) => void }) {
  const Components = useComponentsContext()!;
  const editor = useBlockNoteEditor() as unknown as NotesEditor;
  useExtension(SuggestionMenu);
  return (
    <FormattingToolbar>
      {getFormattingToolbarItems().filter((i) => !String(i.key).startsWith("textAlign"))}
      <Components.FormattingToolbar.Button key="math" className="bn-button" label="Equation" mainTooltip="Equation" secondaryTooltip="⌘⇧E" icon={<b>√x</b>} onClick={() => insertEquation(editor)} />
      {onCards && <Components.FormattingToolbar.Button key="cards" className="bn-button" label="Create cards" mainTooltip="Create cards" icon={<b>★</b>}
        onClick={() => onCards(editor.getSelectedText())} />}
    </FormattingToolbar>
  );
}
