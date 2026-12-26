import { api } from "./api";

/** Where a suggested card comes from. `href` reopens the source, e.g. "/library/doc/3/p/12". */
export interface CardSource {
  title: string;
  href: string;
}

/**
 * Ask the local model for cards from a text. They land in the Inbox of the Cards module:
 * nothing enters a deck without the user's approval.
 */
export const proposeCards = (text: string, source: CardSource, count = 8) =>
  api.post<{ proposed: number }>("/cards/proposals/generate", { text, source, count });
