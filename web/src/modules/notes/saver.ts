import type { StoredBlock } from "./types";

export type SaveState = "saved" | "dirty" | "saving" | "offline" | "conflict" | "refused";

export interface Body {
  title?: string;
  content?: StoredBlock[];
}

export interface Draft extends Body {
  page: number;
  rev: number;
  at: string;
}

export interface SaverLinks {
  send: (page: number, body: Body & { rev: number; keep?: boolean }) => Promise<{ rev: number }>;
  read: (page: number) => Promise<{ rev: number; title: string; content: StoredBlock[] }>;
  writeDraft: (draft: Draft) => boolean;
  clearDraft: (page: number) => void;
  onSaved?: (page: number, rev: number) => void;
}

const DRAFT_AFTER = 250;
const SEND_AFTER = 700;
const SEND_AT_MOST = 3000;
const RETRY = [2000, 4000, 8000, 15000];

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Save a page as you type. Unsaved text is always in a local copy,
 * and never overwrites a version from elsewhere: the server refuses an outdated revision number.
 */
export class PageSaver {
  state: SaveState = "saved";
  message = "";
  /** False if the browser refused the local copy (no space left). */
  safe = true;
  private waiting: { title?: string; content?: () => StoredBlock[] } = {};
  private sending: Body | null = null;
  private draftTimer: ReturnType<typeof setTimeout> | undefined;
  private sendTimer: ReturnType<typeof setTimeout> | undefined;
  private since = 0;
  private failures = 0;
  private listeners = new Set<() => void>();

  constructor(readonly page: number, public rev: number, private links: SaverLinks) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  get busy() {
    return this.sending !== null || this.waiting.title !== undefined || this.waiting.content !== undefined;
  }

  /** `content` is read at the last moment: typing does not copy the whole page on every key. */
  change(patch: { title?: string; content?: () => StoredBlock[] }) {
    if (!this.busy) this.since = Date.now();
    Object.assign(this.waiting, patch);
    if (this.state === "saved" || this.state === "refused") this.set("dirty");
    this.draftTimer ??= setTimeout(() => this.keepDraft(), DRAFT_AFTER);
    if (this.state !== "conflict" && this.state !== "offline") this.plan(Math.min(SEND_AFTER, Math.max(0, this.since + SEND_AT_MOST - Date.now())));
  }

  /** Freeze the pending content before the editor goes away. */
  freeze() {
    if (this.waiting.content) {
      const content = this.waiting.content();
      this.waiting.content = () => content;
    }
  }

  /** Write the local copy at once (tab closing). */
  keepDraft() {
    clearTimeout(this.draftTimer);
    this.draftTimer = undefined;
    if (!this.busy) return;
    const safe = this.links.writeDraft({ page: this.page, rev: this.rev, at: new Date().toISOString(), ...this.unsaved() });
    if (safe !== this.safe) {
      this.safe = safe;
      this.tell();
    }
  }

  /** Everything not yet on the server. */
  unsaved(): Body {
    const out: Body = { ...this.sending };
    if (this.waiting.title !== undefined) out.title = this.waiting.title;
    if (this.waiting.content) out.content = this.waiting.content();
    return out;
  }

  async flush(keep = false): Promise<void> {
    clearTimeout(this.sendTimer);
    if (this.sending || !this.busy || this.state === "conflict") return;
    const body = this.unsaved();
    this.waiting = {};
    this.sending = body;
    this.since = Date.now();
    if (this.state !== "offline") this.set("saving");
    try {
      const { rev } = await this.links.send(this.page, { rev: this.rev, ...body, ...(keep ? { keep } : {}) });
      this.done(rev);
    } catch (e) {
      const { status = 0, message = "" } = e as { status?: number; message?: string };
      if (status === 409) {
        const now = await this.links.read(this.page).catch(() => null);
        // The reply to a successful send may be lost: the page then already has this text.
        if (now && (body.content === undefined || same(now.content, body.content)) && (body.title === undefined || now.title === body.title)) {
          return this.done(now.rev);
        }
      }
      this.putBack();
      this.message = message;
      if (status === 409) this.set("conflict");
      else if (status === 0 || status >= 500) {
        this.set("offline");
        this.plan(RETRY[Math.min(this.failures++, RETRY.length - 1)]!);
      } else this.set("refused");
      this.keepDraft();
    }
  }

  /** Conflict settled by keeping this text; the other version goes to the history. */
  async keepMine() {
    const now = await this.links.read(this.page);
    this.rev = now.rev;
    this.state = "dirty";
    await this.flush(true);
  }

  /** Conflict settled by keeping the other version. */
  dropMine(rev: number) {
    clearTimeout(this.sendTimer);
    clearTimeout(this.draftTimer);
    this.draftTimer = undefined;
    this.waiting = {};
    this.rev = rev;
    this.links.clearDraft(this.page);
    this.set("saved");
  }

  private done(rev: number) {
    this.sending = null;
    this.rev = rev;
    this.failures = 0;
    this.message = "";
    this.links.onSaved?.(this.page, rev);
    if (this.busy) {
      this.since = Date.now();
      this.keepDraft();
      this.set("dirty");
      this.plan(SEND_AFTER);
    } else {
      clearTimeout(this.draftTimer);
      this.draftTimer = undefined;
      this.links.clearDraft(this.page);
      this.set("saved");
    }
  }

  private putBack() {
    const { title, content } = this.sending ?? {};
    this.sending = null;
    if (title !== undefined) this.waiting.title ??= title;
    if (content !== undefined) this.waiting.content ??= () => content;
  }

  private plan(ms: number) {
    clearTimeout(this.sendTimer);
    this.sendTimer = setTimeout(() => void this.flush(), ms);
  }

  private set(state: SaveState) {
    this.state = state;
    this.tell();
  }

  private tell() {
    this.listeners.forEach((fn) => fn());
  }
}
