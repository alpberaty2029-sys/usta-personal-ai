import { speechSynthesisSupported } from "@/lib/speech-player";

/** Browser speech recognition used by voice conversations (free, runs in the browser). */
export interface RecognitionResult {
  readonly isFinal?: boolean;
  readonly 0: { transcript: string };
}

export interface Recognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<RecognitionResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type RecognitionConstructor = new () => Recognizer;

export function getRecognition(): RecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as unknown as {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

export function voiceModeSupported(): boolean {
  return Boolean(getRecognition()) && speechSynthesisSupported();
}
