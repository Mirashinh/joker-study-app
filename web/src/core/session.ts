const SESSION_KEY = "joker-session";
const MEDIA_KEY = "joker-media";
const PROFILE_KEY = "joker-profile";

if (typeof window !== "undefined" && location.hash.startsWith("#session=")) {
  const launch = new URLSearchParams(location.hash.slice(1));
  const token = launch.get("session");
  const media = launch.get("media");
  const profile = launch.get("profile");
  if (token && media && profile) {
    sessionStorage.setItem(SESSION_KEY, token);
    sessionStorage.setItem(MEDIA_KEY, media);
    sessionStorage.setItem(PROFILE_KEY, profile);
  }
  history.replaceState(null, "", location.pathname + location.search);
}

export function localFetch(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  const token = sessionStorage.getItem(SESSION_KEY);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(path, { ...init, headers });
}

/** Use only at render time. Attachments and covers keep their original URLs on disk. */
export function mediaUrl(path: string): string {
  if (!path.startsWith("/api/") && !path.startsWith("/theme/")) return path;
  const media = sessionStorage.getItem(MEDIA_KEY);
  if (!media) return path;
  const url = new URL(path, location.origin);
  if (url.origin !== location.origin) return path;
  url.searchParams.set("media", media);
  return url.pathname + url.search + url.hash;
}

export const hasLocalSession = () => Boolean(sessionStorage.getItem(SESSION_KEY));

export function profileKey(key: string): string {
  const profile = typeof window === "undefined" ? null : sessionStorage.getItem(PROFILE_KEY);
  return `${profile ?? "unconnected"}:${key}`;
}
