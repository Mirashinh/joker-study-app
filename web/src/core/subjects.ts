import { useSyncExternalStore } from "react";
import { api } from "./api";

/** Subjects shared by every module. A module only stores `subject_id`. */
export interface Subject {
  id: number;
  name: string;
}

let subjects: Subject[] = [];
const listeners = new Set<() => void>();

export async function loadSubjects() {
  subjects = await api.get<Subject[]>("/subjects");
  listeners.forEach((fn) => fn());
}

export async function addSubject(name: string): Promise<Subject> {
  const s = await api.post<Subject>("/subjects", { name });
  await loadSubjects();
  return s;
}

export async function editSubject(id: number, change: { name?: string; archived?: boolean }) {
  await api.patch(`/subjects/${id}`, change);
  await loadSubjects();
}

export const useSubjects = () =>
  useSyncExternalStore((fn) => (listeners.add(fn), () => void listeners.delete(fn)), () => subjects);
