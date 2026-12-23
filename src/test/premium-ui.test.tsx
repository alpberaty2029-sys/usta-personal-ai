import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatComposer } from "@/components/usta/chat-composer";
import { VoiceMode, type VoiceReplyHandlers } from "@/components/usta/voice-mode";
import { DEFAULT_SETTINGS } from "@/lib/chat-types";

class MockRecognition {
  static instances: MockRecognition[] = [];
  lang = "";
  continuous = true;
  interimResults = false;
  onresult: ((event: { results: unknown }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() {
    MockRecognition.instances.push(this);
  }
  say(text: string, isFinal = true) {
    this.onresult?.({ results: [{ isFinal, 0: { transcript: text } }] });
  }
}

class MockUtterance {
  lang = "";
  rate = 1;
  volume = 1;
  voice: unknown = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onboundary: (() => void) | null = null;
  constructor(public text: string) {}
}

const speechSynthesisMock = {
  speak: vi.fn(),
  cancel: vi.fn(),
  getVoices: () => [],
};

beforeEach(() => {
  MockRecognition.instances = [];
  speechSynthesisMock.speak.mockReset();
  speechSynthesisMock.cancel.mockReset();
  Object.defineProperty(window, "SpeechRecognition", {
    configurable: true,
    value: MockRecognition,
  });
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: speechSynthesisMock,
  });
  vi.stubGlobal("SpeechSynthesisUtterance", MockUtterance);
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:x"),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "SpeechRecognition");
  Reflect.deleteProperty(window, "speechSynthesis");
  window.sessionStorage.clear();
});

function renderComposer(extra: Partial<Parameters<typeof ChatComposer>[0]> = {}) {
  const onSend = vi.fn();
  render(
    <ChatComposer
      threadId="thread-1"
      status="idle"
      model="gpt-6.2-sol"
      onSend={onSend}
      onStop={vi.fn()}
      {...extra}
    />,
  );
  return { onSend, input: screen.getByRole("textbox", { name: "Message Usta Personal AI" }) };
}

describe("document attachments", () => {
  it("previews a PDF and removes it before sending", async () => {
    const { onSend } = renderComposer();
    const pdf = new File(["%PDF-1.4"], "report.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: [pdf] } });
    expect(await screen.findByText("report.pdf")).toBeVisible();
    expect(screen.getByText("PDF document")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Remove report.pdf" }));
    expect(screen.queryByText("report.pdf")).not.toBeInTheDocument();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends a text document without a message and reads its contents", async () => {
    const file = new File(["Meeting notes: launch on Friday"], "notes.txt", {
      type: "text/plain",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ blob: async () => file })),
    );
    const { onSend } = renderComposer();
    fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: [file] } });
    await screen.findByText("notes.txt");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("", [
        { kind: "text", name: "notes.txt", text: "Meeting notes: launch on Friday" },
      ]),
    );
  });

  it("rejects unsupported file types with a clear message", async () => {
    renderComposer();
    const zip = new File(["PK"], "archive.zip", { type: "application/zip" });
    fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: [zip] } });
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose an image");
  });
});

describe("composer", () => {
  it("offers voice conversation when empty and send once there is text", () => {
    const onVoiceMode = vi.fn();
    const { input } = renderComposer({ onVoiceMode });
    fireEvent.click(screen.getByRole("button", { name: "Start voice conversation" }));
    expect(onVoiceMode).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { value: "Hello" } });
    expect(screen.queryByRole("button", { name: "Start voice conversation" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeEnabled();
  });

  it("keeps an unsent draft per conversation", () => {
    const { input } = renderComposer();
    fireEvent.change(input, { target: { value: "Half-written thought" } });
    cleanup();
    renderComposer();
    expect(screen.getByRole("textbox", { name: "Message Usta Personal AI" })).toHaveValue(
      "Half-written thought",
    );
  });
});

describe("voice conversation", () => {
  it("listens, sends what was said, speaks the reply and can be interrupted", async () => {
    let handlers: VoiceReplyHandlers | null = null;
    const onUtterance = vi.fn((_text: string, received: VoiceReplyHandlers) => {
      handlers = received;
    });
    const onInterrupt = vi.fn();
    render(
      <VoiceMode
        settings={DEFAULT_SETTINGS}
        onClose={vi.fn()}
        onLanguageChange={vi.fn()}
        onUtterance={onUtterance}
        onInterrupt={onInterrupt}
      />,
    );

    const recognizer = MockRecognition.instances[0]!;
    expect(recognizer.lang).toBe("tr-TR");
    expect(recognizer.continuous).toBe(false);
    expect(recognizer.start).toHaveBeenCalled();

    act(() => {
      recognizer.say("Bugün hava nasıl");
      recognizer.onend?.();
    });
    expect(onUtterance).toHaveBeenCalledWith("Bugün hava nasıl", expect.any(Object));
    expect(screen.getByText("Düşünüyorum…")).toBeVisible();

    act(() => handlers!.onDelta("Bugün İstanbul'da hava güneşli ve ılık. "));
    await waitFor(() => expect(speechSynthesisMock.speak).toHaveBeenCalled());
    const spoken = speechSynthesisMock.speak.mock.calls[0]![0] as MockUtterance;
    expect(spoken.text).toBe("Bugün İstanbul'da hava güneşli ve ılık.");
    expect(spoken.lang).toBe("tr-TR");

    fireEvent.click(screen.getByRole("button", { name: "Konuşuyor — durdurmak için dokunun" }));
    expect(speechSynthesisMock.cancel).toHaveBeenCalled();
    expect(onInterrupt).toHaveBeenCalledOnce();
    expect(MockRecognition.instances).toHaveLength(2);
  });

  it("switches language and can return to text chat", () => {
    const onLanguageChange = vi.fn();
    const onClose = vi.fn();
    render(
      <VoiceMode
        settings={DEFAULT_SETTINGS}
        onClose={onClose}
        onLanguageChange={onLanguageChange}
        onUtterance={vi.fn()}
        onInterrupt={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    expect(onLanguageChange).toHaveBeenCalledWith("en-US");
    fireEvent.click(screen.getByRole("button", { name: "Switch to text" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("stops the microphone and speech when closed", () => {
    const { unmount } = render(
      <VoiceMode
        settings={DEFAULT_SETTINGS}
        onClose={vi.fn()}
        onLanguageChange={vi.fn()}
        onUtterance={vi.fn()}
        onInterrupt={vi.fn()}
      />,
    );
    unmount();
    expect(MockRecognition.instances[0]!.abort).toHaveBeenCalled();
    expect(speechSynthesisMock.cancel).toHaveBeenCalled();
  });
});
