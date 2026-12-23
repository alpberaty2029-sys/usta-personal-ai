import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    ...props
  }: {
    children: React.ReactNode;
    className?: string;
    "aria-label"?: string;
  }) => (
    <a className={props.className} aria-label={props["aria-label"]}>
      {children}
    </a>
  ),
}));
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal("ResizeObserver", ResizeObserverStub);

import { NoteEditor } from "@/components/usta/notes/note-editor";
import { NotesListPane, type FolderFilter } from "@/components/usta/notes/notes-list-pane";
import type { NoteDraft, SaveOutcome } from "@/lib/autosave";
import { BUILT_IN_FOLDERS, type Note, type NoteSummary } from "@/lib/notes";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const summary = (overrides: Partial<NoteSummary>): NoteSummary => ({
  id: "n1",
  title: "Physics",
  snippet: "Newton's laws",
  folder: "School",
  pinned: false,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-16T10:00:00Z",
  ...overrides,
});

function pane(overrides: Partial<Parameters<typeof NotesListPane>[0]> = {}) {
  const props = {
    notes: [
      summary({ id: "a", title: "Physics", folder: "School" }),
      summary({ id: "b", title: "Startup idea", folder: "Ideas", pinned: true }),
      summary({ id: "c", title: "", snippet: "", folder: "Thesis" }),
    ],
    customFolders: ["Thesis"],
    available: true,
    loading: false,
    error: null,
    searching: false,
    query: "",
    onQueryChange: vi.fn(),
    filter: { kind: "all" } as FolderFilter,
    onFilterChange: vi.fn(),
    activeNoteId: null,
    creating: false,
    onCreate: vi.fn(),
    onRetry: vi.fn(),
    onCreateFolder: vi.fn(async () => undefined),
    onRenameFolder: vi.fn(async () => undefined),
    onDeleteFolder: vi.fn(async () => undefined),
    ...overrides,
  };
  render(<NotesListPane {...props} />);
  return props;
}

describe("notes list", () => {
  it("shows pinned notes first, untitled notes clearly, and all folders", () => {
    pane();
    const items = screen.getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(items[0]).toContain("Startup idea");
    expect(
      items.some((text) => text.includes("Untitled note") && text.includes("No content yet")),
    ).toBe(true);
    const folders = within(screen.getByRole("group", { name: "Folders" }));
    for (const name of [...BUILT_IN_FOLDERS, "Thesis"])
      expect(folders.getByRole("button", { name })).toBeVisible();
  });

  it("filters by folder and by pinned", () => {
    const { onFilterChange } = pane({ filter: { kind: "folder", name: "School" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Pinned" }));
    expect(onFilterChange).toHaveBeenCalledWith({ kind: "pinned" });
  });

  it("passes search text up and clears it with Escape", () => {
    const { onQueryChange } = pane();
    const input = screen.getByRole("textbox", { name: "Search notes" });
    fireEvent.change(input, { target: { value: "newton" } });
    expect(onQueryChange).toHaveBeenCalledWith("newton");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onQueryChange).toHaveBeenLastCalledWith("");
  });

  it("shows loading, error, setup and empty states", () => {
    pane({ loading: true });
    expect(screen.getByLabelText("Loading notes")).toBeVisible();
    cleanup();
    const { onRetry } = pane({ error: "Network error" });
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /Try again/ }));
    expect(onRetry).toHaveBeenCalled();
    cleanup();
    pane({ available: false });
    expect(screen.getByText("Notes need a one-time database update")).toBeVisible();
    expect(screen.getByRole("button", { name: "New note" })).toBeDisabled();
    cleanup();
    const { onCreate } = pane({ notes: [] });
    expect(screen.getByText("No notes yet")).toBeVisible();
    fireEvent.click(screen.getAllByRole("button", { name: /New note/ }).at(-1)!);
    expect(onCreate).toHaveBeenCalled();
    cleanup();
    pane({ notes: [], query: "zzz" });
    expect(screen.getByText("No notes match your search")).toBeVisible();
  });

  it("creates a custom folder with validation", async () => {
    const { onCreateFolder } = pane();
    fireEvent.click(screen.getByRole("button", { name: "New folder" }));
    const input = await screen.findByRole("textbox", { name: "Folder name" });
    fireEvent.change(input, { target: { value: "  Robotics  " } });
    fireEvent.click(screen.getByRole("button", { name: "Create folder" }));
    await waitFor(() => expect(onCreateFolder).toHaveBeenCalledWith("Robotics"));
  });
});

const NOTE: Note = {
  id: "n1",
  title: "Physics",
  content: "Newton",
  folder: "School",
  pinned: false,
  createdAt: "2026-12-01T10:00:00Z",
  updatedAt: "2026-12-16T10:00:00.123456+00:00",
};

function editor(overrides: Partial<Parameters<typeof NoteEditor>[0]> = {}) {
  let version = 1;
  const props = {
    note: NOTE,
    folders: [...BUILT_IN_FOLDERS],
    save: vi.fn(async (_draft: NoteDraft, _version: string): Promise<SaveOutcome> => ({
      status: "saved",
      version: `v${version++}`,
      savedAt: "2026-12-16T12:00:00Z",
    })),
    onDelete: vi.fn(async () => undefined),
    onSaveAsNew: vi.fn(async () => undefined),
    onSaved: vi.fn(),
    runAi: vi.fn(async (_request, onDelta: (text: string) => void) => {
      onDelta("- Key point");
      return "- Key point";
    }),
    ...overrides,
  };
  render(<NoteEditor {...props} />);
  return {
    props,
    content: screen.getByRole("textbox", { name: "Note content" }) as HTMLTextAreaElement,
    title: screen.getByRole("textbox", { name: "Note title" }),
  };
}

function openMenu(name: string) {
  const trigger = screen.getByRole("button", { name });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.keyDown(trigger, { key: "Enter" });
}

describe("note editor", () => {
  it("autosaves after a pause and shows the save status", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { props, content, title } = editor();
    fireEvent.change(title, { target: { value: "Physics notes" } });
    fireEvent.change(content, { target: { value: "Newton's first law" } });
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Unsaved changes");
    await act(() => vi.advanceTimersByTimeAsync(799));
    expect(props.save).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("Saved");
    expect(props.save).toHaveBeenCalledOnce();
    expect(props.save).toHaveBeenCalledWith(
      { title: "Physics notes", content: "Newton's first law", folder: "School", pinned: false },
      NOTE.updatedAt,
    );
    expect(props.onSaved).toHaveBeenCalled();
  });

  it("formats selected text from the toolbar", async () => {
    const { content } = editor();
    content.setSelectionRange(0, 6);
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    expect(content).toHaveValue("**Newton**");
    fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
    expect(content.value.startsWith("- [ ] ")).toBe(true);
  });

  it("pins immediately", async () => {
    const { props } = editor();
    fireEvent.click(screen.getByRole("button", { name: "Pin note" }));
    await waitFor(() =>
      expect(props.save).toHaveBeenCalledWith(
        expect.objectContaining({ pinned: true }),
        NOTE.updatedAt,
      ),
    );
    expect(screen.getByRole("button", { name: "Unpin note" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows a failed save with Retry", async () => {
    const save = vi.fn().mockRejectedValue(new Error("offline"));
    editor({ save });
    fireEvent.click(screen.getByRole("button", { name: "Pin note" }));
    await waitFor(() =>
      expect(screen.getAllByRole("status")[0]).toHaveTextContent("Couldn't save"),
    );
    expect(screen.getAllByRole("button", { name: "Retry" })[0]).toBeVisible();
  });

  it("asks which version to keep when the note changed on another device", async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({
        status: "conflict",
        version: "v-remote",
        remote: { title: "Physics", content: "Edited on phone", folder: "School", pinned: false },
      })
      .mockResolvedValue({ status: "saved", version: "v-new", savedAt: "2026-12-16T12:00:00Z" });
    const { content } = editor({ save });
    fireEvent.change(content, { target: { value: "Edited on laptop" } });
    fireEvent.click(screen.getByRole("button", { name: "Pin note" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("changed on another device");
    expect(content).toHaveAttribute("readonly");
    fireEvent.click(within(alert).getByRole("button", { name: "Keep my version" }));
    await waitFor(() =>
      expect(save).toHaveBeenLastCalledWith(
        expect.objectContaining({ content: "Edited on laptop" }),
        "v-remote",
      ),
    );
  });

  it("offers to save the text as a new note if it was deleted elsewhere", async () => {
    const { props, content } = editor({
      save: vi.fn(async () => ({ status: "missing" }) as SaveOutcome),
    });
    fireEvent.change(content, { target: { value: "Keep this" } });
    fireEvent.click(screen.getByRole("button", { name: "Pin note" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save as a new note" }));
    expect(props.onSaveAsNew).toHaveBeenCalledWith({
      title: "Physics",
      content: "Keep this",
      folder: "School",
    });
  });

  it("runs an AI action and adds the result to the note", async () => {
    const { props, content } = editor();
    openMenu("AI actions");
    fireEvent.click(await screen.findByText("Summarize note"));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Key point");
    expect(props.runAi).toHaveBeenCalledWith(
      { action: "summarize", title: "Physics", content: "Newton" },
      expect.any(Function),
      expect.any(AbortSignal),
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Add to top of note" }));
    expect(content).toHaveValue("- Key point\n\nNewton");
    await waitFor(() =>
      expect(props.save).toHaveBeenCalledWith(
        expect.objectContaining({ content: "- Key point\n\nNewton" }),
        NOTE.updatedAt,
      ),
    );
  });

  it("disables AI for an empty note", () => {
    editor({ note: { ...NOTE, content: "" } });
    expect(screen.getByRole("button", { name: "AI actions" })).toBeDisabled();
  });

  it("confirms before deleting", async () => {
    const { props } = editor();
    openMenu("More note actions");
    fireEvent.click(await screen.findByText("Delete note"));
    const confirm = await screen.findByRole("alertdialog");
    expect(confirm).toHaveTextContent("permanently deleted");
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete note" }));
    await waitFor(() => expect(props.onDelete).toHaveBeenCalledOnce());
  });
});
