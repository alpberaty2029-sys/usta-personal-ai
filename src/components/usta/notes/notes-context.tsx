import { createContext, useContext } from "react";

export interface NotesContextValue {
  folders: string[];
  createNote: (draft?: { title?: string; content?: string; folder?: string }) => Promise<void>;
  refreshList: () => void;
  creating: boolean;
}

export const NotesContext = createContext<NotesContextValue | null>(null);

export function useNotesContext(): NotesContextValue {
  const value = useContext(NotesContext);
  if (!value) throw new Error("useNotesContext must be used inside the Notes layout.");
  return value;
}
