import { describe, expect, it } from "vitest";
import { clock, duration, elapsed, justEnded, phase, remaining, type Timed } from "./time";

const T0 = Date.parse("2026-12-26T09:00:00.000+00:00");
const min = 60_000;
const session = (over: Partial<Timed> = {}): Timed => ({
  kind: "focus", state: "running", planned_s: 3000, started_at: "2026-12-26T09:00:00.000+00:00",
  ended_at: null, paused_since: null, paused_s: 0, ...over,
});

describe("elapsed time", () => {
  it("comes from the recorded times", () => {
    expect(elapsed(session(), T0 + 10 * min)).toBe(600);
    expect(elapsed(session({ paused_s: 120 }), T0 + 10 * min)).toBe(480);
  });
  it("freezes while paused and after the end", () => {
    const at = (m: number) => new Date(T0 + m * min).toISOString();
    expect(elapsed(session({ paused_since: at(4) }), T0 + 90 * min)).toBe(240);
    expect(elapsed(session({ ended_at: at(7) }), T0 + 90 * min)).toBe(420);
  });
  it("is never negative if the Mac's clock goes back", () => {
    expect(elapsed(session(), T0 - min)).toBe(0);
  });
});

describe("affichage", () => {
  it("counts down, then switches to +mm:ss", () => {
    expect(clock(3000)).toBe("50:00");
    expect(clock(0.2)).toBe("00:01");
    expect(clock(0)).toBe("+00:00");
    expect(clock(-267.9)).toBe("+04:27");
  });
  it("switches to hours from 100 minutes", () => {
    expect(clock(99 * 60 + 59)).toBe("99:59");
    expect(clock(100 * 60)).toBe("1:40:00");
    expect(clock(-(13 * 3600 + 5))).toBe("+13:00:05");
  });
  it("writes durations in words", () => {
    expect(duration(0)).toBe("0 min");
    expect(duration(40)).toBe("1 min");
    expect(duration(3000)).toBe("50 min");
    expect(duration(3600)).toBe("1 h");
    expect(duration(7500)).toBe("2 h 05");
    expect(duration(7170)).toBe("2 h");
  });
});

describe("phase", () => {
  it("follows the session", () => {
    expect(phase(null, T0)).toBe("ready");
    expect(phase(session(), T0 + min)).toBe("focus");
    expect(phase(session(), T0 + 50 * min)).toBe("over");
    expect(phase(session({ state: "review" }), T0)).toBe("review");
    expect(phase(session({ kind: "break", planned_s: 600 }), T0 + min)).toBe("break");
    expect(phase(session({ kind: "break", planned_s: 600 }), T0 + 11 * min)).toBe("break-over");
  });
});

describe("sound signal", () => {
  it("rings once, when crossing zero", () => {
    expect(justEnded(0.4, -0.1)).toBe(true);
    expect(justEnded(-0.1, -0.6)).toBe(false);
    expect(justEnded(10, 9)).toBe(false);
  });
  it("does not ring late: Mac asleep or reload", () => {
    expect(justEnded(600, -1800)).toBe(false);
    expect(justEnded(null, -1)).toBe(false);
  });
  it("tolerates a small delay of a background tab", () => {
    expect(justEnded(1, -2)).toBe(true);
  });
});

it("the remainder follows the planned duration", () => expect(remaining(session(), T0 + 49 * min)).toBe(60));
