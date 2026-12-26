import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../core/api";
import { useData } from "../../core/useData";
import { Bubble, Button, Notice, Portrait } from "../../ui";
import { parse } from "./address";
import { chat, type Doc, type Folder, follow, jump, progress, type Scope } from "./data";
import { Rich } from "./rich";

interface Source { document_id: number; title: string; page: number; href: string | null }
interface Message { id: number; role: "user" | "assistant"; text: string; kind: "answer" | "missing" | "summary"; stopped: boolean; sources: Record<string, Source> }
interface Thread { id: number; title: string; messages: Message[] }
type Event =
  | { type: "question"; message: Message | null } | { type: "done"; message: Message | null }
  | { type: "step"; text: string } | { type: "text"; text: string } | { type: "error"; text: string }
  | { type: "progress"; done: number; total: number };
interface Live { text: string; step: string; progress: [number, number] | null }

const asQuery = (s: Scope) => (s.document ? `?document=${s.document}` : s.folder ? `?folder=${s.folder}` : "");

export function ChatButton({ small }: { small: boolean }) {
  const { open } = chat.use();
  const { meaning, reading } = progress.use();
  if (open || (!meaning.total && !reading.length)) return null; // nothing to ask
  return (
    <button className={`library-call ${small ? "small" : ""}`} aria-label="Ask my documents" title="Ask my documents" onClick={() => chat.set((c) => ({ ...c, open: true }))}>
      <Portrait image="mascot" alt="" size={small ? 54 : 74} /><span>Ask me</span>
    </button>
  );
}

export function ChatPanel({ doc }: { doc?: number }) {
  const { scope } = chat.use();
  const current = useData<Doc>(doc ? `/library/documents/${doc}` : null).data;
  const folders = useData<Folder[]>("/library/folders").data ?? [];
  const folderId = scope.folder ?? current?.folder_id ?? null;
  const folder = folders.find((f) => f.id === folderId);
  const choose = (v: string) => {
    const [kind, id] = v.split(":");
    chat.set((c) => ({ ...c, scope: kind === "all" ? {} : { [kind!]: Number(id) } }));
  };
  const value = scope.document ? `document:${scope.document}` : scope.folder ? `folder:${scope.folder}` : "all";
  return (
    <section className="library-chat on-ink" aria-label="Chat with Pip">
      <header>
        <Portrait image="mascot" alt="Pip" size={64} />
        <div>
          <h2>Pip</h2>
          <label><span className="sr">Search in</span>
            <select value={value} onChange={(e) => choose(e.target.value)}>
              {(doc ?? scope.document) && <option value={`document:${doc ?? scope.document}`}>This document</option>}
              {folder && <option value={`folder:${folder.id}`}>Folder “{folder.name}”</option>}
              <option value="all">Whole library</option>
            </select>
          </label>
        </div>
        <button className="library-close" aria-label="Close chat" onClick={() => chat.set((c) => ({ ...c, open: false }))}>✕</button>
      </header>
      <Talk key={value} scope={scope} pages={scope.document === doc ? current?.pages : undefined} />
    </section>
  );
}

function Talk({ scope, pages }: { scope: Scope; pages?: number }) {
  const threads = useData<{ id: number; title: string }[]>(`/library/threads${asQuery(scope)}`);
  const [id, setId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [summing, setSumming] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const talk = useRef<HTMLDivElement>(null);
  const near = useRef(true);

  // resume the last chat
  const latest = threads.data?.[0]?.id;
  const begun = useRef(false);
  useEffect(() => {
    if (begun.current || latest === undefined) return;
    begun.current = true;
    setId(latest);
    api.get<Thread>(`/library/threads/${latest}`).then((t) => setMessages(t.messages), (e: Error) => setError(e.message));
  }, [latest]);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (near.current && talk.current) talk.current.scrollTop = talk.current.scrollHeight;
  }, [messages, live]);

  const open = async (thread: number) => {
    setError(null);
    setId(thread);
    try {
      setMessages((await api.get<Thread>(`/library/threads/${thread}`)).messages);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const fresh = () => {
    begun.current = true;
    setId(null);
    setMessages([]);
    setError(null);
  };
  const forget = async () => {
    if (id === null || !confirm("Delete this chat?")) return;
    try {
      await api.delete(`/library/threads/${id}`);
      fresh();
      await threads.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const run = useCallback(async (what: "messages" | "summary", body: unknown) => {
    setError(null);
    setSumming(false);
    near.current = true;
    begun.current = true;
    setLive({ text: "", step: "One moment…", progress: null });
    const stop = (abort.current = new AbortController());
    let written = "";
    try {
      const thread = id ?? (await api.post<Thread>("/library/threads", scope)).id;
      setId(thread);
      for await (const e of api.stream<Event>(`/library/threads/${thread}/${what}`, body, stop.signal)) {
        if (e.type === "question") setMessages((m) => (e.message && m.at(-1)?.id !== e.message.id ? [...m, e.message] : m));
        else if (e.type === "done") {
          if (e.message) setMessages((m) => [...m, e.message!]);
        } else if (e.type === "error") setError(e.text);
        else if (e.type === "text") setLive({ text: (written += e.text), step: "", progress: null });
        else if (e.type === "step") setLive((l) => l && { ...l, step: e.text, progress: null });
        else setLive({ text: "", step: "Reading the whole document…", progress: [e.done, e.total] });
      }
    } catch (e) {
      if (!stop.signal.aborted) setError((e as Error).message);
    } finally {
      if (abort.current === stop && !stop.signal.aborted) {
        abort.current = null;
        setLive(null);
        void threads.reload();
        void follow();
      }
    }
  }, [id, scope, threads]);
  const stop = () => id !== null && void api.post(`/library/threads/${id}/stop`).catch(() => abort.current?.abort());

  const unanswered = !live && messages.at(-1)?.role === "user";
  return (
    <>
      <div className="library-threads">
        <select aria-label="Chat" value={id ?? ""} disabled={!!live} onChange={(e) => (e.target.value ? void open(Number(e.target.value)) : fresh())}>
          <option value="">New chat</option>
          {id !== null && !threads.data?.some((t) => t.id === id) && <option value={id}>Current chat</option>}
          {threads.data?.map((t) => <option key={t.id} value={t.id}>{t.title || "Untitled"}</option>)}
        </select>
        <button disabled={!!live || !messages.length} onClick={fresh}>New</button>
        <button disabled={!!live || id === null} onClick={() => void forget()}>Delete</button>
      </div>
      <div ref={talk} className="library-talk" onScroll={(e) => {
        const b = e.currentTarget;
        near.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
      }}>
        {!messages.length && !live && (
          <div className="library-hello">
            <Bubble>Ask your question, in English or French. I answer from your documents and show you the page.</Bubble>
            {scope.document && <Button small look="quiet" onClick={() => setSumming(true)}>Summarise this document</Button>}
          </div>
        )}
        {messages.map((m) => <Said key={m.id} m={m} several={!scope.document} />)}
        {live && (
          <div className="library-said">
            {live.text ? <Bubble><Rich text={live.text} cite={(n, key) => <sup key={key}>[{n}]</sup>} /></Bubble>
              : <Bubble><p className="library-think" role="status">{live.step}{live.progress && ` Part ${Math.min(live.progress[0] + 1, live.progress[1])} of ${live.progress[1]}.`}</p>
                {live.progress && <progress max={live.progress[1]} value={live.progress[0]} aria-label="Summary progress" />}</Bubble>}
          </div>
        )}
        {error && <Notice kind="error" action={unanswered ? <Button small look="dark" onClick={() => void run("messages", { text: null })}>Try again</Button> : undefined}>{error}</Notice>}
        {!error && unanswered && <Notice action={<Button small look="dark" onClick={() => void run("messages", { text: null })}>Answer</Button>}>This question was left unanswered.</Notice>}
      </div>
      {summing && scope.document && pages && <SummaryForm pages={pages} close={() => setSumming(false)} run={(b) => void run("summary", b)} />}
      <Ask busy={!!live} stop={stop} send={(text) => void run("messages", { text })} summary={scope.document && messages.length > 0 ? () => setSumming(true) : undefined} />
      <Meaning />
    </>
  );
}

function Said({ m, several }: { m: Message; several: boolean }) {
  if (m.role === "user") return <div className="library-asked"><p>{m.text}</p></div>;
  const cite = (n: number, key: string) => {
    const s = m.sources[n];
    if (!s) return null;
    const label = several ? `${s.title.length > 22 ? `${s.title.slice(0, 21)}…` : s.title}, p. ${s.page}` : `p. ${s.page}`;
    if (!s.href) return <s key={key} className="library-cite" title="This document was deleted">{label}</s>;
    return <a key={key} className="library-cite" href={`#${s.href}`} title={`Open ${s.title}, page ${s.page}`} onClick={() => {
      const at = parse(location.hash.split("/").slice(2));
      const elsewhere = at.kind !== "doc" || at.id !== s.document_id;
      chat.set((c) => ({ ...c, keep: elsewhere, open: c.open && innerWidth > 800 }));
      jump.set((j) => j + 1);
    }}>{label}</a>;
  };
  const loose = m.kind !== "missing" && !m.stopped && !Object.keys(m.sources).length;
  return (
    <div className="library-said">
      <Bubble>
        <Rich text={m.text} cite={cite} />
        {m.stopped && <p className="library-foot">Answer stopped.</p>}
        {loose && <p className="library-foot">No passage cited: check before relying on it.</p>}
      </Bubble>
    </div>
  );
}

function Ask({ busy, stop, send, summary }: { busy: boolean; stop: () => void; send: (text: string) => void; summary?: () => void }) {
  const [text, setText] = useState("");
  const { quote } = chat.use();
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!quote) return;
    setText(`Explain this passage: “${quote.replace(/\s+/g, " ").slice(0, 1200)}”`);
    chat.set((c) => ({ ...c, quote: "" }));
    field.current?.focus();
  }, [quote]);
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || !text.trim()) return;
    send(text.trim());
    setText("");
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
    e.preventDefault();
    submit();
  };
  return (
    <form className="library-ask" onSubmit={submit}>
      <textarea ref={field} className="input" rows={2} maxLength={4000} aria-label="Your question" placeholder="Your question" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys} />
      <div>
        {summary && !busy && <Button small look="quiet" onClick={summary}>Summarise</Button>}
        {busy ? <Button look="quiet" onClick={stop}>Stop</Button> : <Button type="submit" disabled={!text.trim()}>Ask</Button>}
      </div>
    </form>
  );
}

function SummaryForm({ pages, close, run }: { pages: number; close: () => void; run: (body: { first: number; last: number; language: string }) => void }) {
  const [first, setFirst] = useState(1);
  const [last, setLast] = useState(pages);
  const [language, setLanguage] = useState("en");
  const long = last - first > 60;
  return (
    <form className="library-sum" onSubmit={(e) => (e.preventDefault(), run({ first, last, language }))}>
      <div>
        <label>From page <input type="number" min={1} max={last} value={first} onChange={(e) => setFirst(e.target.valueAsNumber || 1)} /></label>
        <label>à <input type="number" min={first} max={pages} value={last} onChange={(e) => setLast(e.target.valueAsNumber || pages)} /></label>
        <label><span className="sr">Language</span><select value={language} onChange={(e) => setLanguage(e.target.value)}><option value="fr">In French</option><option value="en">In English</option></select></label>
      </div>
      {long && <p>{last - first + 1} pages is long. One chapter at a time gives a better summary.</p>}
      <div><Button small type="submit">Summarise</Button><Button small look="quiet" onClick={close}>Cancel</Button></div>
    </form>
  );
}

/** Quietly says whether search by meaning is available. */
function Meaning() {
  const { meaning, reading } = progress.use();
  if (reading.length) return <p className="library-meaning">Still reading {reading.length} document{reading.length === 1 ? "" : "s"}.</p>;
  if (!meaning.total) return null;
  if (!meaning.model) return <p className="library-meaning">Word search. A search model in Ollama would also find by meaning.</p>;
  return meaning.done < meaning.total ? <p className="library-meaning">Search by meaning, preparing: {Math.floor((100 * meaning.done) / meaning.total)} %.</p> : null;
}
