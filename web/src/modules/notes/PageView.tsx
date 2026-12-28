import { mediaUrl } from "../../core/session";
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api, type ApiError } from "../../core/api";
import { proposeCards } from "../../core/cards";
import { useSubjects } from "../../core/subjects";
import { Button, Dialog, Notice } from "../../ui";
import { RowProperties } from "./database/RowProperties";
import { EmojiPicker, PageIcon } from "./EmojiPicker";
import { History } from "./History";
import { pageMenu } from "./pageMenu";
import { type Anchor, anchorOf, type Item, Menu, Popup, PopupButton } from "./popup";
import type { PageSaver } from "./saver";
import { keepInHistory, openPage, type PagePatch, patchPage, readPage, restorePage, showName, uploadFile, useNews, usePageRef, useTree } from "./store";
import { type Page, pageHref, titleOf, UNTITLED } from "./types";

const Editor = lazy(() => import("./editor/Editor"));
const DatabaseView = lazy(() => import("./database/Database").then((m) => ({ default: m.DatabaseView })));

interface Props {
  id: number;
  target?: string;
  /** Side preview: without cover or breadcrumb. */
  peek?: boolean;
  onOpen: (id: number) => void;
  onSearch: () => void;
  onGone?: () => void;
}

export function PageView({ id, target, peek, onOpen, onSearch, onGone }: Props) {
  const [open, setOpen] = useState<{ page: Page; saver: PageSaver; turn: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [panel, setPanel] = useState<"history" | null>(null);
  const [cards, setCards] = useState<string | null>(null);
  const focusText = useRef<() => void>(() => {});

  const load = useCallback(async () => {
    try {
      const { page, saver } = await openPage(id);
      setOpen((old) => ({ page, saver, turn: (old?.turn ?? 0) + 1 }));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  // Another tab saved: the page reloads, unless some text is waiting here.
  const news = useCallback((n: Parameters<Parameters<typeof useNews>[0]>[0]) => {
    if (n.kind === "page" && n.id === id && open && n.rev > open.saver.rev && !open.saver.busy) void load();
  }, [id, open, load]);
  useNews(news);
  useEffect(() => {
    if (!open) return;
    const check = async () => {
      if (document.visibilityState !== "visible" || open.saver.busy) return;
      const now = await readPage(id).catch(() => null);
      if (now && !open.saver.busy && now.rev !== open.saver.rev) void load();
    };
    addEventListener("focus", check);
    return () => removeEventListener("focus", check);
  }, [id, open, load]);

  const { pages: tree } = useTree();
  const attempt = useCallback(async (fn: () => Promise<unknown>) => {
    setProblem(null);
    try {
      await fn();
    } catch (e) {
      setProblem((e as Error).message);
    }
  }, []);
  const refresh = useCallback(async () => {
    const page = await readPage(id);
    setOpen((old) => old && { ...old, page: { ...page, title: old.page.title, content: old.page.content } });
  }, [id]);

  if (error) {
    return <div className="notes-paper"><Notice kind="error" action={<Button small look="dark" onClick={load}>Try again</Button>}>{error}</Notice></div>;
  }
  if (!open) return <p className="notes-loading notes-first">Opening…</p>;
  const { page, saver, turn } = open;
  const readOnly = page.trashed;
  const patch = (change: PagePatch) => attempt(async () => {
    setOpen((old) => old && { ...old, page: { ...old.page, ...change } });
    await patchPage(id, change);
  });
  const askCards = (text: string) => setCards(text);
  const parent = page.path.at(-1);
  // The tree follows moves; subpages of a database item are not in it.
  const children = tree?.some((p) => p.id === id) ? tree.filter((p) => p.parent_id === id) : page.children;
  const unlisted = children.filter((c) => !JSON.stringify(page.content).includes(`"pageId":${c.id}`) && !JSON.stringify(page.content).includes(`"databaseId":${c.id}`));

  return (
    <article className={`notes-page ${page.full_width || page.kind === "database" ? "full" : ""} ${peek ? "peek" : ""}`}>
      <div className="notes-bar">
        {!peek && <Crumbs page={page} />}
        {peek && <Button small look="dark" onClick={() => onOpen(id)}>Open full page</Button>}
        <span className="notes-spacer" />
        {!readOnly && <SaveMark saver={saver} />}
        {!readOnly && (
          <>
            <button type="button" className="notes-tool" aria-pressed={page.favourite} aria-label={page.favourite ? "Remove from favourites" : "Add to favourites"} onClick={() => patch({ favourite: !page.favourite })}>{page.favourite ? "★" : "☆"}</button>
            <PopupButton className="notes-tool" aria-label="Page menu" content={(anchor, close) => (
              <Menu anchor={anchor} onClose={close} label="Page menu" width={270} items={[
                ...(page.kind === "page" ? [
                  { key: "full", label: "Full width", icon: "↔", checked: page.full_width, stay: true, run: () => patch({ full_width: !page.full_width }) },
                  { key: "small", label: "Small text", icon: "aA", checked: page.small_text, stay: true, run: () => patch({ small_text: !page.small_text }) },
                  { key: "cards", label: "Create cards", icon: "★", run: () => askCards("") },
                  { key: "history", label: "History", icon: "↺", run: () => setPanel("history") }] as Item[] : []),
                ...pageMenu(page, attempt, () => (void refresh().catch(() => {}), onGone?.())).filter((i) => i.key !== "favourite"),
              ]} />)}>⋯</PopupButton>
          </>
        )}
      </div>
      {readOnly && (
        <Notice kind="info" action={<span className="notes-choices"><Button small look="dark" onClick={() => attempt(async () => (await restorePage(id), load()))}>Restore</Button></span>}>
          This page is in the trash.
        </Notice>
      )}
      <Conflict saver={saver} onDone={load} attempt={attempt} />
      {problem && <Notice kind="error">{problem}</Notice>}
      {!peek && page.cover && <Cover page={page} readOnly={readOnly} onChange={(cover) => patch({ cover })} />}
      <header className="notes-head">
        <div className="notes-head-tools">
          {!readOnly && <IconButton page={page} onPick={(icon) => patch({ icon })} />}
          {!readOnly && !page.cover && !peek && <PopupButton className="notes-ghost" content={(anchor, close) => <CoverPicker anchor={anchor} onClose={close} onPick={(cover) => patch({ cover })} />}>Add a cover</PopupButton>}
          {!readOnly && !parent && page.kind === "page" && <SubjectPicker value={page.subject_id} onChange={(subject_id) => patch({ subject_id })} />}
        </div>
        <Title key={turn} page={page} saver={saver} readOnly={readOnly} onDown={() => focusText.current()} />
      </header>
      {page.path.at(-1)?.kind === "database" && <RowProperties page={page} databaseId={parent!.id} readOnly={readOnly} onChange={(props) => setOpen({ ...open, page: { ...page, props } })} />}
      <Suspense fallback={<p className="notes-loading">Loading…</p>}>
        {page.kind === "database" ? <DatabaseView id={id} readOnly={readOnly} /> : (
          <Editor key={`${id}:${turn}`} pageId={id} initial={page.content} readOnly={readOnly} small={page.small_text} target={target} onOpenPage={onOpen} onSearch={onSearch} onCards={askCards}
            onChange={(content) => saver.change({ content })} onLeave={() => (saver.freeze(), saver.keepDraft())} onReady={(focus) => void (focusText.current = focus)} />
        )}
      </Suspense>
      {page.kind === "page" && <Links title="Subpages" pages={unlisted} onOpen={onOpen} />}
      <Links title="Pages linking here" pages={page.backlinks} onOpen={onOpen} />
      {panel === "history" && <History page={page} saver={saver} onClose={() => setPanel(null)} onRestored={() => (setPanel(null), void load())} />}
      <CardsDialog page={page} saver={saver} text={cards} onClose={() => setCards(null)} />
    </article>
  );
}

function Crumbs({ page }: { page: Page }) {
  const list = page.path.length > 4 ? [page.path[0]!, null, ...page.path.slice(-2)] : page.path;
  return (
    <nav className="notes-crumbs" aria-label="Breadcrumb">
      {list.map((p) => (p ? <a key={p.id} href={`#${pageHref(p.id)}`}><CrumbName id={p.id} title={titleOf(p)} /></a> : <span key="more" title={page.path.map(titleOf).join(" / ")}>…</span>))}
      <span aria-current="page"><CrumbName id={page.id} title={titleOf(page)} /></span>
    </nav>
  );
}
function CrumbName({ id, title }: { id: number; title: string }) {
  const ref = usePageRef(id);
  return <>{ref ? titleOf(ref) : title}</>;
}

const WORDS = { saved: "Saved", dirty: "Edited", saving: "Saving…", offline: "Offline: kept on this device", conflict: "Conflict", refused: "Refused" };

function useSaver(saver: PageSaver) {
  return useSyncExternalStore(saver.subscribe, () => `${saver.state}|${saver.safe}`);
}

function SaveMark({ saver }: { saver: PageSaver }) {
  useSaver(saver);
  const bad = !saver.safe && saver.busy;
  return (
    <span className="notes-save" data-state={bad ? "refused" : saver.state} role="status" title={saver.message || undefined}>
      {bad ? "No local copy: keep this tab open" : WORDS[saver.state]}
      {(saver.state === "offline" || saver.state === "refused") && <button type="button" onClick={() => saver.flush()}>Try again</button>}
    </span>
  );
}

/** The text here and the server's have diverged: nothing is overwritten without a choice. */
function Conflict({ saver, onDone, attempt }: { saver: PageSaver; onDone: () => void; attempt: (fn: () => Promise<unknown>) => Promise<void> }) {
  useSaver(saver);
  if (saver.state !== "conflict") return null;
  return (
    <div className="notes-conflict" role="alert">
      <p><b>This page changed elsewhere.</b> The text shown here is not saved yet. Choose which one stays: the other goes to the history.</p>
      <span className="notes-choices">
        <Button small onClick={() => attempt(async () => (await saver.keepMine(), onDone()))}>Keep my text</Button>
        <Button small look="quiet" onClick={() => attempt(async () => {
          const mine = saver.unsaved(), now = await readPage(saver.page);
          await keepInHistory(saver.page, mine.title ?? now.title, mine.content ?? now.content);
          saver.dropMine(now.rev);
          onDone();
        })}>Take the other version</Button>
      </span>
    </div>
  );
}

function Title({ page, saver, readOnly, onDown }: { page: Page; saver: PageSaver; readOnly: boolean; onDown: () => void }) {
  const [text, setText] = useState(page.title);
  const [renamed, setRenamed] = useState(page.title);
  const ref = useRef<HTMLTextAreaElement>(null);
  // Renamed from the sidebar or a table.
  const known = usePageRef(page.id)?.title;
  if (known !== undefined && known !== renamed) {
    setRenamed(known);
    if (known !== text) setText(known);
  }
  useEffect(() => {
    if (!page.title && !readOnly) ref.current?.focus({ preventScroll: true });
  }, [page.title, readOnly]);
  return (
    <div className="notes-title" data-text={text || UNTITLED}>
      <textarea ref={ref} rows={1} value={text} placeholder={UNTITLED} aria-label="Page title" readOnly={readOnly} maxLength={2000}
        onChange={(e) => {
          const title = e.target.value.replace(/\n/g, " ");
          setText(title);
          setRenamed(title);
          showName(page.id, { title });
          saver.change({ title });
        }}
        onKeyDown={(e) => {
          const end = e.currentTarget.selectionStart === text.length;
          if ((e.key === "Enter" && !e.nativeEvent.isComposing) || (e.key === "ArrowDown" && end)) {
            e.preventDefault();
            onDown();
          }
        }} />
    </div>
  );
}

function IconButton({ page, onPick }: { page: Page; onPick: (icon: string | null) => void }) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  return (
    <>
      <button type="button" className={page.icon ? "notes-bigicon" : "notes-ghost"} aria-label={page.icon ? "Change icon" : undefined} onClick={(e) => setAnchor(anchorOf(e.currentTarget))}>
        {page.icon ? <PageIcon icon={page.icon} /> : "Add an icon"}
      </button>
      {anchor && <EmojiPicker anchor={anchor} images onPick={onPick} onClose={() => setAnchor(null)} />}
    </>
  );
}

function Cover({ page, readOnly, onChange }: { page: Page; readOnly: boolean; onChange: (cover: string | null) => void }) {
  return (
    <div className="notes-cover" style={{ backgroundImage: `url("${mediaUrl(page.cover ?? "")}")` }}>
      {!readOnly && (
        <div>
          <PopupButton className="notes-ghost dark" content={(anchor, close) => <CoverPicker anchor={anchor} onClose={close} onPick={onChange} />}>Change</PopupButton>
          <button type="button" className="notes-ghost dark" onClick={() => onChange(null)}>Remove</button>
        </div>
      )}
    </div>
  );
}

function CoverPicker({ anchor, onPick, onClose }: { anchor: Anchor; onPick: (cover: string) => void; onClose: () => void }) {
  const [images, setImages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void api.get<string[]>("/theme").then(setImages, (e: Error) => setError(e.message)), []);
  const pick = (url: string) => (onClose(), onPick(url));
  return (
    <Popup anchor={anchor} onClose={onClose} label="Choose a cover" width={380}>
      <div className="notes-covers">
        {images.map((name) => <button type="button" key={name} aria-label={name.replace(/\.[^.]+$/, "")} style={{ backgroundImage: `url("${mediaUrl(`/theme/${encodeURIComponent(name)}`)}")` }} onClick={() => pick(`/theme/${encodeURIComponent(name)}`)} />)}
      </div>
      {error && <p className="notes-none" role="alert">{error}</p>}
      <div className="notes-popup-foot">
        <label className="notes-file">Upload an image<input type="file" accept="image/*" onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) uploadFile(file).then((f) => pick(f.url), (err: Error) => setError(err.message));
        }} /></label>
      </div>
    </Popup>
  );
}

function SubjectPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const subjects = useSubjects();
  if (!subjects.length && value === null) return null;
  const current = subjects.find((s) => s.id === value);
  return (
    <PopupButton className="notes-ghost" content={(anchor, close) => (
      <Menu anchor={anchor} onClose={close} label="Subject" width={220} items={[
        { key: "none", label: "No subject", checked: value === null, run: () => onChange(null) },
        ...subjects.map((s) => ({ key: String(s.id), label: s.name, checked: s.id === value, run: () => onChange(s.id) }))]} />)}>
      {current ? `Subject: ${current.name}` : value === null ? "Subject" : "Archived subject"}
    </PopupButton>
  );
}

function Links({ title, pages, onOpen }: { title: string; pages: Page["children"]; onOpen: (id: number) => void }) {
  if (!pages.length) return null;
  return (
    <section className="notes-links">
      <h2>{title}</h2>
      <ul>{pages.map((p) => (
        <li key={p.id}><a href={`#${pageHref(p.id)}`} onClick={(e) => (e.metaKey || e.ctrlKey || (e.preventDefault(), onOpen(p.id)))}><PageIcon icon={p.icon} kind={p.kind} /><span>{titleOf(p)}</span></a></li>
      ))}</ul>
    </section>
  );
}

/** Empty `text`: the whole page. */
function CardsDialog({ page, saver, text, onClose }: { page: Page; saver: PageSaver; text: string | null; onClose: () => void }) {
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: number }>({});
  const [count, setCount] = useState(8);
  const close = () => (setState({}), onClose());
  const run = async () => {
    setState({ busy: true });
    try {
      await saver.flush();
      const source = text || (await api.get<{ text: string }>(`/notes/pages/${page.id}/markdown`)).text;
      if (!source.trim()) return setState({ error: "This page is empty: write something first." });
      const { proposed } = await proposeCards(source, { title: titleOf(page), href: pageHref(page.id) }, count);
      setState({ done: proposed });
    } catch (e) {
      const { status, message } = e as ApiError;
      setState({ error: status === 404 || status === 405 ? "The Cards module is not installed: cards cannot be created." : message });
    }
  };
  return (
    <Dialog open={text !== null} title="Create cards" onClose={close}>
      <p>{text ? "From the selected text:" : "From the whole page."} The local model suggests cards; they wait for your approval in Cards.</p>
      {text && <blockquote className="notes-extract">{text.slice(0, 400)}{text.length > 400 && "…"}</blockquote>}
      <label className="field notes-count"><span>Number of cards</span><input className="input" type="number" min={1} max={30} value={count} onChange={(e) => setCount(Math.min(30, Math.max(1, Number(e.target.value))))} /></label>
      {state.error && <Notice kind="error">{state.error}</Notice>}
      {state.done !== undefined && <Notice kind="ok">{state.done} card{state.done === 1 ? "" : "s"} suggested. Review them in Cards.</Notice>}
      <div className="actions">
        {state.done === undefined && <Button disabled={state.busy} onClick={run}>{state.busy ? "The model is writing…" : "Suggest"}</Button>}
        <Button look="quiet" onClick={close}>Close</Button>
      </div>
    </Dialog>
  );
}
