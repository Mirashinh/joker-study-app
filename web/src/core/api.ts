import { localFetch } from "./session";

/** Error whose message is readable and can be shown as is. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function request(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await localFetch(`/api${path}`, init);
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new ApiError("The app is not responding. Check that the launch window is open.", 0);
  }
  if (!res.ok) {
    const detail = await res.json().then((b) => b.detail, () => null);
    const unclear = res.status >= 500 ? "The app ran into a problem. Try again." : "This value is not accepted.";
    throw new ApiError(typeof detail === "string" ? detail : unclear, res.status);
  }
  return res;
}

const send = (method: string) => async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await request(path, {
    method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.status === 204 ? (undefined as T) : res.json();
};

export const api = {
  get: async <T>(path: string, signal?: AbortSignal): Promise<T> => (await request(path, { signal })).json(),
  post: send("POST"),
  put: send("PUT"),
  patch: send("PATCH"),
  delete: send("DELETE"),
  /** File upload. */
  upload: async <T>(path: string, form: FormData): Promise<T> =>
    (await request(path, { method: "POST", body: form })).json(),
  /** Streamed response: one JSON value per line. */
  async *stream<T>(path: string, body: unknown, signal?: AbortSignal): AsyncGenerator<T> {
    const res = await request(path, {
      method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let rest = "";
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (rest + (value ?? "")).split("\n");
      rest = done ? "" : lines.pop()!;
      for (const line of lines) if (line.trim()) yield JSON.parse(line) as T;
      if (done) return;
    }
  },
};
