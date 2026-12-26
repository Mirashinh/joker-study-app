import type { PageRef } from "../types";

export type PropertyType =
  | "text" | "number" | "select" | "multi_select" | "status" | "date" | "checkbox" | "url" | "email" | "phone" | "files"
  | "created_time" | "edited_time" | "unique_id";
export type ViewType = "table" | "board" | "calendar" | "gallery" | "list" | "timeline";

export interface Option {
  id: string;
  name: string;
  color: string;
  /** Status only. */
  group?: "todo" | "doing" | "done";
}

/** `config` depends on the type: a future type (relation, rollup, formula) keeps its own settings there. */
export interface Property {
  id: string;
  name: string;
  type: PropertyType;
  config: { options?: Option[]; format?: string; prefix?: string };
}

export interface Rule {
  prop: string;
  test: string;
  value?: unknown;
}

export interface Filter {
  op: "and" | "or";
  rules: (Rule | Filter)[];
}

export interface Sort {
  prop: string;
  dir: "asc" | "desc";
}

export interface ViewConfig {
  /** Shown properties, in order; absent: all. */
  shown?: string[];
  widths?: Record<string, number>;
  filter?: Filter;
  sorts?: Sort[];
  group?: string | null;
  collapsed?: string[];
  /** Date property of the calendar and the timeline. */
  date?: string | null;
  open?: "peek" | "page";
}

export interface View {
  id: string;
  name: string;
  type: ViewType;
  config: ViewConfig;
}

export interface Row {
  id: number;
  title: string;
  icon: string | null;
  cover: string | null;
  props: Record<string, unknown>;
  serial: number;
  created_at: string;
  updated_at: string;
}

export interface DateValue {
  start: string;
  end: string | null;
}

export interface FileValue {
  name: string;
  url: string;
}

export interface Database {
  id: number;
  title: string;
  icon: string | null;
  properties: Property[];
  views: View[];
  rows: Row[];
  templates: Pick<PageRef, "id" | "title" | "icon">[];
}

/** The item's name is filtered and sorted like a column. */
export const TITLE: Property = { id: "title", name: "Name", type: "text", config: {} };
export const AUTOMATIC: readonly PropertyType[] = ["created_time", "edited_time", "unique_id"];
export const DATES: readonly PropertyType[] = ["date", "created_time", "edited_time"];
export const GROUPABLE: readonly PropertyType[] = ["status", "select", "multi_select", "checkbox"];

export const TYPE_NAMES: Record<PropertyType, string> = {
  text: "Text", number: "Number", select: "Select", multi_select: "Multi-select", status: "Status", date: "Date",
  checkbox: "Checkbox", url: "Link", email: "E-mail", phone: "Phone", files: "Files",
  created_time: "Created", edited_time: "Last edited", unique_id: "Unique ID",
};
export const VIEW_NAMES: Record<ViewType, string> = {
  table: "Table", board: "Board", calendar: "Calendar", gallery: "Gallery", list: "List", timeline: "Timeline",
};
