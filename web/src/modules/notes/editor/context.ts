import { createContext, useContext } from "react";

/** What blocks need to know about the page that holds them. */
export interface Host {
  pageId: number;
  /** Preview of an earlier version: nothing can be edited. */
  readOnly: boolean;
  openPage: (id: number) => void;
}

export const HostContext = createContext<Host>({ pageId: 0, readOnly: true, openPage: () => {} });
export const useHost = () => useContext(HostContext);
