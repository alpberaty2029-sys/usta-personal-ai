import { queryOptions } from "@tanstack/react-query";

import {
  getConversation,
  listConversations,
  searchConversations,
} from "@/lib/conversations.functions";
import { listMemories } from "@/lib/memories.functions";
import { getNote, listNotes } from "@/lib/notes.functions";

export const conversationListQueryOptions = queryOptions({
  queryKey: ["conversations"],
  queryFn: () => listConversations(),
});

export function conversationQueryOptions(threadId: string) {
  return queryOptions({
    queryKey: ["conversation", threadId],
    queryFn: () => getConversation({ data: threadId }),
  });
}

export function conversationSearchQueryOptions(query: string) {
  return queryOptions({
    queryKey: ["conversation-search", query],
    queryFn: () => searchConversations({ data: query }),
    staleTime: 30_000,
  });
}

export const memoriesQueryOptions = queryOptions({
  queryKey: ["memories"],
  queryFn: () => listMemories(),
});

export function notesListQueryOptions(query: string) {
  return queryOptions({
    queryKey: ["notes", query],
    queryFn: () => listNotes({ data: query ? { query } : undefined }),
    placeholderData: (previous) => previous,
  });
}

export function noteQueryOptions(noteId: string) {
  return queryOptions({
    queryKey: ["note", noteId],
    queryFn: () => getNote({ data: noteId }),
  });
}
