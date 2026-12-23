import { useEffect, useRef, useState } from "react";

interface SpeechResult {
  readonly length: number;
  readonly [index: number]: { readonly 0: { transcript: string } };
}

export interface SpeechRecognizer {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: SpeechResult }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognizer;
  webkitSpeechRecognition?: new () => SpeechRecognizer;
};

export function useVoiceDictation(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const recognizerRef = useRef<SpeechRecognizer | null>(null);
  const onTextRef = useRef(onText);
  useEffect(() => {
    onTextRef.current = onText;
  }, [onText]);

  useEffect(() => {
    const browser = window as SpeechWindow;
    setSupported(Boolean(browser.SpeechRecognition ?? browser.webkitSpeechRecognition));
    return () => {
      const recognizer = recognizerRef.current;
      if (recognizer) {
        recognizer.onresult = null;
        recognizer.onerror = null;
        recognizer.onend = null;
        recognizer.abort();
      }
    };
  }, []);

  const start = (language: string, initialText: string) => {
    if (recognizerRef.current) return;
    const browser = window as SpeechWindow;
    const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Recognition) {
      setError(
        "Voice input is unavailable in this browser. Try Chrome or Safari, or type your message.",
      );
      return;
    }
    const recognizer = new Recognition();
    recognizerRef.current = recognizer;
    recognizer.lang = language;
    recognizer.continuous = true;
    recognizer.interimResults = true;
    recognizer.onresult = ({ results }) => {
      const words: string[] = [];
      for (let index = 0; index < results.length; index += 1) {
        const result = results[index];
        if (result) words.push(result[0].transcript);
      }
      const transcript = words.join(" ").trim();
      if (transcript)
        onTextRef.current(
          `${initialText}${initialText && !/\s$/.test(initialText) ? " " : ""}${transcript}`,
        );
    };
    recognizer.onerror = ({ error: reason }) => {
      setError(
        reason === "not-allowed" || reason === "service-not-allowed"
          ? "Microphone access was denied. Allow microphone access in your browser settings and try again."
          : reason === "no-speech"
            ? "No speech was detected. Please try again."
            : reason === "audio-capture"
              ? "No microphone is available. Connect a microphone and try again."
              : reason === "aborted"
                ? null
                : "Voice input could not connect. Check your connection and try again.",
      );
      setRecording(false);
    };
    recognizer.onend = () => {
      recognizerRef.current = null;
      setRecording(false);
    };
    setError(null);
    try {
      recognizer.start();
      setRecording(true);
    } catch {
      recognizerRef.current = null;
      setRecording(false);
      setError("Voice input could not start. Please try again.");
    }
  };

  const stop = () => {
    recognizerRef.current?.stop();
  };
  return { supported, recording, error, start, stop };
}
