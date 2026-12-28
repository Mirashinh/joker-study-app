import { mediaUrl } from "./session";
import { useSyncExternalStore } from "react";
import { api } from "./api";

let images: Map<string, string> = new Map();
const listeners = new Set<() => void>();

export async function loadTheme() {
  const names = await api.get<string[]>("/theme");
  images = new Map(names.map((n) => [n.replace(/\.[^.]+$/, ""), mediaUrl(`/theme/${encodeURIComponent(n)}`)]));
  listeners.forEach((fn) => fn());
}

/** Address of an image or video in theme/ from its name without extension; undefined if missing. */
export const useThemeImage = (name: string) =>
  useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), () => images.get(name));
