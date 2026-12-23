import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatComposer } from "@/components/usta/chat-composer";
import type { SpeechRecognizer } from "@/hooks/use-voice-dictation";

class MockRecognition implements SpeechRecognizer {
  static current: MockRecognition;
  lang = "";
  continuous = false;
  interimResults = false;
  onresult: SpeechRecognizer["onresult"] = null;
  onerror: SpeechRecognizer["onerror"] = null;
  onend: SpeechRecognizer["onend"] = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  abort = vi.fn();
  constructor() {
    MockRecognition.current = this;
  }
  result(...texts: string[]) {
    this.onresult?.({ results: texts.map((transcript) => ({ 0: { transcript } })) });
  }
}

function composer() {
  const onSend = vi.fn();
  render(
    <ChatComposer
      threadId="test"
      status="idle"
      model="gpt-6.2-sol"
      onSend={onSend}
      onStop={vi.fn()}
    />,
  );
  return { onSend, input: screen.getByRole("textbox", { name: "Message Usta Personal AI" }) };
}

beforeEach(() => {
  Object.defineProperty(window, "SpeechRecognition", {
    configurable: true,
    value: MockRecognition,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "SpeechRecognition");
});

describe("image attachments", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:test-image"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  it("shows a selected image preview and removes it without sending", async () => {
    const { onSend } = composer();
    const file = new File(["test image"], "test.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: [file] } });

    expect(await screen.findByRole("img", { name: "test.png" })).toBeVisible();
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove image" }));
    expect(screen.queryByRole("img", { name: "test.png" })).not.toBeInTheDocument();
  });

  it("sends edited text and the temporary image together", async () => {
    const file = new File(["test image"], "test.png", { type: "image/png" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ blob: async () => file })),
    );
    const { input, onSend } = composer();
    fireEvent.change(screen.getByLabelText("Upload files"), { target: { files: [file] } });
    fireEvent.change(input, { target: { value: "Describe this image" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith("Describe this image", [
        {
          kind: "image",
          name: "test.png",
          detail: "low",
          dataUrl: expect.stringMatching(/^data:image\/png;base64,/),
        },
      ]),
    );
  });
});

describe("voice dictation", () => {
  it("inserts Turkish speech beside existing text without sending, then allows editing and manual sending", async () => {
    const { input, onSend } = composer();
    fireEvent.change(input, { target: { value: "Draft:" } });
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    expect(MockRecognition.current.lang).toBe("tr-TR");
    act(() => MockRecognition.current.result("Merhaba"));
    expect(input).toHaveValue("Draft: Merhaba");
    act(() => MockRecognition.current.result("Merhaba dünya"));
    expect(input).toHaveValue("Draft: Merhaba dünya");
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("Draft: Merhaba dünya");
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(MockRecognition.current.stop).toHaveBeenCalledOnce();
    fireEvent.change(input, { target: { value: "Edited message" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(onSend).toHaveBeenCalledWith("Edited message"));
  });

  it("supports English selection and final results after stopping without automatic sending", () => {
    const { input, onSend } = composer();
    fireEvent.change(screen.getByRole("combobox", { name: "Dictation language" }), {
      target: { value: "en-US" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    expect(MockRecognition.current.lang).toBe("en-US");
    act(() => MockRecognition.current.result("Hello", "world"));
    fireEvent.click(screen.getByRole("button", { name: "Stop recording" }));
    expect(input).toHaveValue("Hello world");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("reports microphone denial without losing typed text", () => {
    const { input, onSend } = composer();
    fireEvent.change(input, { target: { value: "Keep this" } });
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    act(() => {
      MockRecognition.current.onerror?.({ error: "not-allowed" });
      MockRecognition.current.onend?.();
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Microphone access was denied");
    expect(input).toHaveValue("Keep this");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("explains unsupported browsers without sending", () => {
    Reflect.deleteProperty(window, "SpeechRecognition");
    const { onSend } = composer();
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Voice input is unavailable");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("stops the microphone on leaving the composer", () => {
    composer();
    fireEvent.click(screen.getByRole("button", { name: "Start voice input" }));
    cleanup();
    expect(MockRecognition.current.abort).toHaveBeenCalledOnce();
    expect(MockRecognition.current.onresult).toBeNull();
  });
});
