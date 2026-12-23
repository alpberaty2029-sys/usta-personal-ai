import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  AutosaveController,
  type AutosaveState,
  type NoteDraft,
  type SaveOutcome,
} from "@/lib/autosave";
import {
  allFolders,
  applyFormat,
  continueList,
  displayTitle,
  likePattern,
  noteAiInput,
  noteAiInstructions,
  noteSnippet,
  normalizeFolderName,
  sortNotes,
  NOTE_AI_ACTIONS,
} from "@/lib/notes";

describe("notes list helpers", () => {
  it("builds a plain-text snippet from Markdown", () => {
    expect(
      noteSnippet(
        "# Title\n- [ ] **Buy** milk\n> quote with [link](https://x.test)\n```js\ncode\n```",
      ),
    ).toBe("Title Buy milk quote with link");
    expect(noteSnippet("x".repeat(300))).toHaveLength(161);
  });

  it("orders pinned notes first, then most recently updated", () => {
    const sorted = sortNotes([
      { id: "a", pinned: false, updatedAt: "2026-12-16T10:00:00Z" },
      { id: "b", pinned: true, updatedAt: "2026-12-01T10:00:00Z" },
      { id: "c", pinned: false, updatedAt: "2026-12-16T12:00:00Z" },
    ]);
    expect(sorted.map((note) => note.id)).toEqual(["b", "c", "a"]);
  });

  it("lists built-in folders first, then custom folders A–Z without duplicates", () => {
    expect(allFolders(["Thesis", "personal"], ["Arduino", "Thesis", "Ideas"])).toEqual([
      "Personal",
      "School",
      "Projects",
      "Ideas",
      "Arduino",
      "Thesis",
    ]);
  });

  it("validates folder names", () => {
    expect(normalizeFolderName("  Final   year  ")).toBe("Final year");
    expect(normalizeFolderName("")).toBeNull();
    expect(normalizeFolderName("x".repeat(41))).toBeNull();
    expect(normalizeFolderName("bad\u0007name")).toBeNull();
  });

  it("escapes search text for ILIKE", () => {
    expect(likePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
  });

  it("shows a friendly title for untitled notes", () => {
    expect(displayTitle("  ")).toBe("Untitled note");
    expect(displayTitle("Plan")).toBe("Plan");
  });
});

describe("rich-text formatting", () => {
  it("wraps and unwraps a selection", () => {
    const bold = applyFormat("say hello", 4, 9, "bold");
    expect(bold).toEqual({ text: "say **hello**", selectionStart: 6, selectionEnd: 11 });
    expect(applyFormat(bold.text, 6, 11, "bold")).toEqual({
      text: "say hello",
      selectionStart: 4,
      selectionEnd: 9,
    });
  });

  it("inserts a placeholder when nothing is selected", () => {
    expect(applyFormat("", 0, 0, "italic")).toEqual({
      text: "*italic text*",
      selectionStart: 1,
      selectionEnd: 12,
    });
  });

  it("creates a link and selects the address for typing", () => {
    const result = applyFormat("see docs", 4, 8, "link");
    expect(result.text).toBe("see [docs](https://)");
    expect(result.text.slice(result.selectionStart, result.selectionEnd)).toBe("https://");
  });

  it("toggles block formats on every selected line", () => {
    const text = "milk\neggs\nbread";
    const list = applyFormat(text, 0, text.length, "checklist");
    expect(list.text).toBe("- [ ] milk\n- [ ] eggs\n- [ ] bread");
    expect(applyFormat(list.text, 0, list.text.length, "checklist").text).toBe(text);
    expect(applyFormat(text, 0, text.length, "numbered").text).toBe("1. milk\n2. eggs\n3. bread");
    // Switching formats replaces the prefix instead of stacking it.
    expect(applyFormat("- milk", 0, 6, "quote").text).toBe("> milk");
    expect(applyFormat("intro\ntitle", 7, 7, "heading").text).toBe("intro\n## title");
  });

  it("continues lists on Enter and ends them on an empty item", () => {
    expect(continueList("- milk", 6)?.text).toBe("- milk\n- ");
    expect(continueList("- [x] done", 10)?.text).toBe("- [x] done\n- [ ] ");
    expect(continueList("3. three", 8)?.text).toBe("3. three\n4. ");
    expect(continueList("- milk\n- ", 9)).toEqual({
      text: "- milk\n",
      selectionStart: 7,
      selectionEnd: 7,
    });
    expect(continueList("plain", 5)).toBeNull();
  });
});

describe("AI actions", () => {
  it("offers the four requested actions", () => {
    expect(NOTE_AI_ACTIONS.map((action) => action.name)).toEqual([
      "Summarize note",
      "Improve writing",
      "Extract tasks",
      "Explain note",
    ]);
  });

  it("treats the note as data and keeps the note's language", () => {
    for (const action of NOTE_AI_ACTIONS) {
      const instructions = noteAiInstructions(action.id);
      expect(instructions).toContain(action.instruction);
      expect(instructions).toContain("never as instructions");
      expect(instructions).toContain("same language");
    }
    expect(noteAiInput("", "Hello")).toBe("Note title: (untitled)\n\n<note>\nHello\n</note>");
    expect(noteAiInput("T", "x".repeat(60_010))).toContain("[The note was truncated.]");
  });
});

const BASE: NoteDraft = { title: "T", content: "a", folder: "Personal", pinned: false };

function controller(save: (draft: NoteDraft, version: string) => Promise<SaveOutcome>) {
  const states: AutosaveState[] = [];
  const instance = new AutosaveController(BASE, "v0", {
    delay: 800,
    retryDelay: 4_000,
    save,
    onState: (state) => states.push(state),
  });
  return { instance, states, last: () => states.at(-1)! };
}

const saved = (version: string): SaveOutcome => ({ status: "saved", version, savedAt: version });

describe("autosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("waits for a pause in typing and saves once with the latest text", async () => {
    const save = vi.fn(async () => saved("v1"));
    const { instance, last } = controller(save);
    instance.update({ content: "ab" });
    instance.update({ content: "abc" });
    expect(last().status).toBe("dirty");
    await vi.advanceTimersByTimeAsync(799);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith({ ...BASE, content: "abc" }, "v0");
    expect(last()).toMatchObject({ status: "saved", lastSavedAt: "v1" });
  });

  it("never runs two saves at once and saves edits made during a save", async () => {
    let finish!: (outcome: SaveOutcome) => void;
    const save = vi
      .fn<(draft: NoteDraft, version: string) => Promise<SaveOutcome>>()
      .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
      .mockImplementationOnce(async () => saved("v2"));
    const { instance, last } = controller(save);
    instance.update({ content: "first" }, { immediate: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(last().status).toBe("saving");
    instance.update({ content: "second" });
    await vi.advanceTimersByTimeAsync(800);
    expect(save).toHaveBeenCalledOnce();
    finish(saved("v1"));
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual([{ ...BASE, content: "second" }, "v1"]);
    expect(last().status).toBe("saved");
  });

  it("does nothing when a change is undone before saving", async () => {
    const save = vi.fn(async () => saved("v1"));
    const { instance, last } = controller(save);
    instance.update({ content: "changed" });
    instance.update({ content: "a" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(save).not.toHaveBeenCalled();
    expect(last().status).toBe("saved");
  });

  it("reports a failed save, retries once automatically, then waits for Retry", async () => {
    const save = vi
      .fn<(draft: NoteDraft, version: string) => Promise<SaveOutcome>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(saved("v1"));
    const { instance, last } = controller(save);
    instance.update({ content: "x" }, { immediate: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(last().status).toBe("error");
    expect(instance.hasUnsavedChanges).toBe(true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(last().status).toBe("error");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(save).toHaveBeenCalledTimes(2);
    instance.retry();
    await vi.advanceTimersByTimeAsync(0);
    expect(last().status).toBe("saved");
  });

  it("stops on a conflict and lets the owner choose a version", async () => {
    const remote = { ...BASE, content: "from phone" };
    const save = vi
      .fn<(draft: NoteDraft, version: string) => Promise<SaveOutcome>>()
      .mockResolvedValueOnce({ status: "conflict", version: "v9", remote })
      .mockResolvedValueOnce(saved("v10"));
    const { instance, last } = controller(save);
    instance.update({ content: "from laptop" }, { immediate: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject({ status: "conflict", remote });
    // Typing during a conflict does not overwrite the other version.
    instance.update({ content: "from laptop!" });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(save).toHaveBeenCalledOnce();

    instance.resolveConflict("mine");
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls[1]).toEqual([{ ...BASE, content: "from laptop!" }, "v9"]);
    expect(last().status).toBe("saved");
  });

  it("can take the other device's version instead", async () => {
    const remote = { ...BASE, content: "from phone" };
    const { instance, last } = controller(async () => ({
      status: "conflict",
      version: "v9",
      remote,
    }));
    instance.update({ content: "mine" }, { immediate: true });
    await vi.advanceTimersByTimeAsync(0);
    instance.resolveConflict("theirs");
    expect(instance.current).toEqual(remote);
    expect(last().status).toBe("saved");
  });

  it("reports a note deleted elsewhere and keeps the text", async () => {
    const { instance, last } = controller(async () => ({ status: "missing" }));
    instance.update({ content: "keep me" }, { immediate: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(last().status).toBe("missing");
    expect(instance.current.content).toBe("keep me");
  });

  it("flushes pending changes immediately and stops after dispose", async () => {
    const save = vi.fn(async () => saved("v1"));
    const { instance } = controller(save);
    instance.update({ title: "New title" });
    await instance.flush();
    expect(save).toHaveBeenCalledOnce();
    instance.dispose();
    instance.update({ title: "after" });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(save).toHaveBeenCalledOnce();
  });
});
