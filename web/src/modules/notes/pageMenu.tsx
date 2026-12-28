import { mediaUrl } from "../../core/session";
import { navigate } from "../../core/router";
import type { Item } from "./popup";
import { duplicatePage, patchPage, trashPage } from "./store";
import { pageHref, type PageRef } from "./types";

/** Actions shared by the sidebar and the page. */
export function pageMenu(page: PageRef & { favourite: boolean }, attempt: (fn: () => Promise<unknown>) => Promise<void>, after?: () => void): Item[] {
  return [
    { key: "favourite", label: page.favourite ? "Remove from favourites" : "Add to favourites", icon: "★",
      run: () => attempt(async () => (await patchPage(page.id, { favourite: !page.favourite }), after?.())) },
    { key: "duplicate", label: "Duplicate", icon: "⧉", run: () => attempt(async () => navigate(pageHref(await duplicatePage(page.id)))) },
    { key: "link", label: "Copy link", icon: "↗", run: () => attempt(() => navigator.clipboard.writeText(`${location.origin}${location.pathname}#${pageHref(page.id)}`)) },
    { key: "export", label: "Export as Markdown", icon: "↓", run: () => void location.assign(mediaUrl(`/api/notes/pages/${page.id}/export`)) },
    { key: "trash", label: "Move to trash", icon: "✕", danger: true, run: () => attempt(async () => (await trashPage(page.id), after?.())) },
  ];
}
