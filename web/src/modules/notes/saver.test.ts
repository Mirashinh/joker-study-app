import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Body, type Draft, PageSaver } from "./saver";

const text = (t: string) => [{ type: "paragraph", content: [{ type: "text", text: t, styles: {} }] }];
const fail = (status: number) => Object.assign(new Error("non"), { status });

function setup() {
  const server = { rev: 1, title: "A", content: text(""), down: false, lost: false, sent: [] as (Body & { rev: number })[] };
  let draft: Draft | null = null;
  const links = {
    send: async (_: number, body: Body & { rev: number; keep?: boolean }) => {
      if (server.down) throw fail(0);
      if (body.rev !== server.rev) throw fail(409);
      server.sent.push(body);
      server.rev++;
      Object.assign(server, body.title === undefined ? {} : { title: body.title }, body.content ? { content: body.content } : {});
      if (server.lost) throw fail(0);
      return { rev: server.rev };
    },
    read: async () => {
      if (server.down) throw fail(0);
      return { rev: server.rev, title: server.title, content: server.content };
    },
    writeDraft: (d: Draft) => ((draft = structuredClone(d)), true),
    clearDraft: () => void (draft = null),
  };
  return { server, saver: new PageSaver(1, 1, links), draft: () => draft };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("continuous saving", () => {
  it("groups typing into one send and clears the local copy", async () => {
    const { saver, server, draft } = setup();
    saver.change({ content: () => text("a") });
    saver.change({ content: () => text("ab") });
    expect(saver.state).toBe("dirty");
    await vi.advanceTimersByTimeAsync(300);
    expect(draft()?.content).toEqual(text("ab"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.sent).toHaveLength(1);
    expect([saver.state, saver.rev, draft()]).toEqual(["saved", 2, null]);
  });

  it("sends at least every 3 seconds during long typing", async () => {
    const { saver, server } = setup();
    for (let i = 0; i < 20; i++) {
      saver.change({ content: () => text(String(i)) });
      await vi.advanceTimersByTimeAsync(300);
    }
    expect(server.sent.length).toBeGreaterThanOrEqual(1);
  });

  it("keeps the text when the server is down, then sends it", async () => {
    const { saver, server, draft } = setup();
    server.down = true;
    saver.change({ content: () => text("un") });
    await vi.advanceTimersByTimeAsync(1000);
    expect(saver.state).toBe("offline");
    saver.change({ title: "T", content: () => text("un deux") });
    await vi.advanceTimersByTimeAsync(300);
    expect(draft()).toMatchObject({ rev: 1, title: "T", content: text("un deux") });
    server.down = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect([saver.state, server.title, server.content, draft()]).toEqual(["saved", "T", text("un deux"), null]);
  });

  it("does not overwrite another version, and lets you choose", async () => {
    const { saver, server, draft } = setup();
    Object.assign(server, { rev: 5, content: text("autre") });
    saver.change({ content: () => text("mien") });
    await vi.advanceTimersByTimeAsync(1000);
    expect([saver.state, server.content]).toEqual(["conflict", text("autre")]);
    expect(draft()?.content).toEqual(text("mien"));
    saver.change({ content: () => text("mien encore") });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(server.content).toEqual(text("autre"));
    await saver.keepMine();
    expect([saver.state, server.content, server.sent.at(-1)]).toMatchObject(["saved", text("mien encore"), { keep: true, rev: 5 }]);
  });

  it("can take the other version", async () => {
    const { saver, server, draft } = setup();
    server.rev = 5;
    saver.change({ content: () => text("mien") });
    await vi.advanceTimersByTimeAsync(1000);
    saver.dropMine(5);
    await vi.advanceTimersByTimeAsync(5000);
    expect([saver.state, saver.busy, draft(), server.sent.length]).toEqual(["saved", false, null, 0]);
  });

  it("recognises its own send when the reply was lost", async () => {
    const { saver, server } = setup();
    server.lost = true;
    saver.change({ content: () => text("a") });
    await vi.advanceTimersByTimeAsync(1000);
    expect(saver.state).toBe("offline");
    server.lost = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect([saver.state, saver.rev]).toEqual(["saved", 2]);
  });

  it("keeps what is typed during a send", async () => {
    const { saver, server, draft } = setup();
    saver.change({ content: () => text("a") });
    const sending = saver.flush();
    saver.change({ content: () => text("ab") });
    saver.keepDraft();
    expect(draft()?.content).toEqual(text("ab"));
    await sending;
    expect(saver.state).toBe("dirty");
    await vi.advanceTimersByTimeAsync(1000);
    expect([saver.state, server.content]).toEqual(["saved", text("ab")]);
  });

  it("says when the server refuses the text, without losing it", async () => {
    const { saver, draft } = setup();
    (saver as unknown as { links: { send: () => Promise<never> } }).links.send = async () => { throw fail(422); };
    saver.change({ content: () => text("a") });
    await vi.advanceTimersByTimeAsync(1000);
    expect([saver.state, draft()?.content]).toEqual(["refused", text("a")]);
  });

  it("freezes the text before the editor goes away", async () => {
    const { saver, server } = setup();
    let live = text("a");
    saver.change({ content: () => live });
    saver.freeze();
    live = text("vide");
    await vi.advanceTimersByTimeAsync(1000);
    expect(server.content).toEqual(text("a"));
  });
});
