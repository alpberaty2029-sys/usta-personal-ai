import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Mic, Square, X } from "lucide-react";

import { UstaMark } from "@/components/usta/usta-mark";
import { VoiceWaveform, type WaveformMode } from "@/components/usta/voice-waveform";
import { Button } from "@/components/ui/button";
import { getAccessToken } from "@/lib/api-client";
import { VOICE_LANGUAGES, type UstaSettings, type VoiceLanguage } from "@/lib/chat-types";
import { SpeechPlayer, unlockAudio } from "@/lib/speech-player";
import { getRecognition, type Recognizer } from "@/lib/speech-recognition";
import { SentenceChunker, toSpeakableText } from "@/lib/speech-text";
import { cn } from "@/lib/utils";

export interface VoiceReplyHandlers {
  onDelta: (text: string) => void;
  onDone: (answer: string) => void;
  onError: (message: string) => void;
}

interface VoiceModeProps {
  settings: UstaSettings;
  onClose: () => void;
  onLanguageChange: (language: VoiceLanguage) => void;
  /** Send what the user said; the handlers receive the streamed reply. */
  onUtterance: (text: string, handlers: VoiceReplyHandlers) => void;
  /** Stop the reply that is being generated. */
  onInterrupt: () => void;
}

type Phase = "idle" | "listening" | "thinking" | "speaking" | "error";

const PHASE_LABEL: Record<Phase, string> = {
  idle: "Tap to talk",
  listening: "Listening…",
  thinking: "Thinking…",
  speaking: "Speaking — tap to interrupt",
  error: "Tap to try again",
};

const PHASE_LABEL_TR: Record<Phase, string> = {
  idle: "Konuşmak için dokunun",
  listening: "Dinliyorum…",
  thinking: "Düşünüyorum…",
  speaking: "Konuşuyor — durdurmak için dokunun",
  error: "Tekrar denemek için dokunun",
};

export function VoiceMode({
  settings,
  onClose,
  onLanguageChange,
  onUtterance,
  onInterrupt,
}: VoiceModeProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [transcript, setTranscript] = useState("");
  const [reply, setReply] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const levelRef = useRef(0);
  const recognizerRef = useRef<Recognizer | null>(null);
  const playerRef = useRef<SpeechPlayer | null>(null);
  const phaseRef = useRef<Phase>("idle");
  const turnRef = useRef(0);
  const openRef = useRef(true);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const updatePhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const stopRecognition = useCallback((abort = false) => {
    const recognizer = recognizerRef.current;
    if (!recognizer) return;
    if (abort) {
      recognizer.onresult = null;
      recognizer.onerror = null;
      recognizer.onend = null;
      recognizer.abort();
      recognizerRef.current = null;
    } else {
      recognizer.stop();
    }
  }, []);

  const submit = useCallback(
    (text: string) => {
      const turn = ++turnRef.current;
      const chunker = new SentenceChunker();
      const player = playerRef.current;
      setReply("");
      updatePhase("thinking");
      onUtterance(text, {
        onDelta: (delta) => {
          if (turn !== turnRef.current) return;
          setReply((current) => current + delta);
          for (const sentence of chunker.push(delta)) player?.enqueue(sentence);
        },
        onDone: () => {
          if (turn !== turnRef.current) return;
          for (const sentence of chunker.flush()) player?.enqueue(sentence);
          player?.finish();
        },
        onError: (message) => {
          if (turn !== turnRef.current) return;
          setNotice(message);
          updatePhase("error");
        },
      });
    },
    [onUtterance, updatePhase],
  );

  const startListening = useCallback(() => {
    if (!openRef.current || recognizerRef.current) return;
    const Recognition = getRecognition();
    if (!Recognition) {
      setNotice("Voice conversation needs speech recognition. Try Chrome, Edge or Safari.");
      updatePhase("error");
      return;
    }
    const recognizer = new Recognition();
    recognizerRef.current = recognizer;
    recognizer.lang = settingsRef.current.voiceLanguage;
    recognizer.continuous = false;
    recognizer.interimResults = true;
    let finalText = "";
    let interimText = "";
    let failed = false;
    recognizer.onresult = ({ results }) => {
      finalText = "";
      interimText = "";
      for (let index = 0; index < results.length; index += 1) {
        const result = results[index];
        if (!result) continue;
        if (result.isFinal) finalText += result[0].transcript;
        else interimText += result[0].transcript;
      }
      levelRef.current = 0.9;
      setTranscript(`${finalText}${interimText}`.trim());
    };
    recognizer.onerror = ({ error }) => {
      failed = true;
      if (error === "aborted") return;
      setNotice(
        error === "not-allowed" || error === "service-not-allowed"
          ? "Microphone access was denied. Allow it in your browser settings."
          : error === "no-speech"
            ? null
            : error === "audio-capture"
              ? "No microphone is available."
              : "Voice recognition could not connect. Check your connection.",
      );
      updatePhase(error === "no-speech" ? "idle" : "error");
    };
    recognizer.onend = () => {
      recognizerRef.current = null;
      const spoken = (finalText || interimText).trim();
      if (spoken && openRef.current) {
        submit(spoken);
      } else if (!failed && phaseRef.current === "listening") {
        updatePhase("idle");
      }
    };
    setTranscript("");
    setNotice(null);
    try {
      recognizer.start();
      updatePhase("listening");
    } catch {
      recognizerRef.current = null;
      setNotice("The microphone could not start. Please try again.");
      updatePhase("error");
    }
  }, [submit, updatePhase]);

  // One speech player for the whole session.
  useEffect(() => {
    openRef.current = true;
    const player = new SpeechPlayer({
      engine: settingsRef.current.voiceEngine,
      language: settingsRef.current.voiceLanguage,
      rate: settingsRef.current.speechRate,
      openaiVoice: settingsRef.current.openaiVoice,
      getToken: getAccessToken,
      onSpeakingChange: (speaking) => {
        if (speaking && phaseRef.current === "thinking") updatePhase("speaking");
      },
      onLevel: (level) => {
        levelRef.current = Math.max(levelRef.current, level);
      },
      onError: (message) => setNotice(message),
      onDrained: () => {
        if (!openRef.current) return;
        updatePhase("idle");
        // Keep the conversation going hands-free.
        window.setTimeout(() => {
          if (phaseRef.current === "idle") startListening();
        }, 250);
      },
    });
    playerRef.current = player;
    startListening();
    return () => {
      openRef.current = false;
      turnRef.current += 1;
      stopRecognition(true);
      player.dispose();
      playerRef.current = null;
    };
    // The session starts once; later settings changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    playerRef.current?.update({
      language: settings.voiceLanguage,
      rate: settings.speechRate,
      openaiVoice: settings.openaiVoice,
    });
  }, [settings.voiceLanguage, settings.speechRate, settings.openaiVoice]);

  const interrupt = () => {
    turnRef.current += 1;
    playerRef.current?.cancel();
    onInterrupt();
    updatePhase("idle");
    startListening();
  };

  const onOrb = () => {
    unlockAudio(settings.voiceEngine);
    if (phase === "listening") stopRecognition();
    else if (phase === "speaking" || phase === "thinking") interrupt();
    else startListening();
  };

  const changeLanguage = (language: VoiceLanguage) => {
    if (language === settings.voiceLanguage) return;
    stopRecognition(true);
    onLanguageChange(language);
    settingsRef.current = { ...settingsRef.current, voiceLanguage: language };
    if (phaseRef.current === "listening") {
      updatePhase("idle");
      window.setTimeout(startListening, 50);
    }
  };

  const labels = settings.voiceLanguage === "tr-TR" ? PHASE_LABEL_TR : PHASE_LABEL;
  const waveMode: WaveformMode =
    phase === "error" ? "idle" : phase === "idle" ? "idle" : (phase as WaveformMode);
  const replyPreview = toSpeakableText(reply).slice(-220);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Voice conversation"
      className="absolute inset-0 z-30 flex flex-col bg-background/92 backdrop-blur-xl animate-in fade-in duration-300"
    >
      <div className="flex items-center justify-between px-4 pt-4 sm:px-6">
        <div
          className="flex rounded-full border bg-elevated/70 p-0.5"
          role="group"
          aria-label="Voice language"
        >
          {VOICE_LANGUAGES.map((language) => (
            <button
              key={language.id}
              type="button"
              aria-pressed={settings.voiceLanguage === language.id}
              onClick={() => changeLanguage(language.id)}
              className={cn(
                "rounded-full px-3 py-1 text-xs font-semibold transition-colors",
                settings.voiceLanguage === language.id
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {language.short}
            </button>
          ))}
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="rounded-full"
          aria-label="End voice conversation"
          onClick={onClose}
        >
          <X className="size-5" />
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
        <button
          type="button"
          onClick={onOrb}
          aria-label={labels[phase]}
          className="group relative flex size-40 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-48"
        >
          <span
            className={cn(
              "absolute inset-0 rounded-full bg-primary/10 transition-transform duration-700",
              phase === "listening" && "animate-voice-ring",
              phase === "speaking" && "scale-110 bg-primary/15",
            )}
          />
          <span className="absolute inset-4 rounded-full border border-primary/25 bg-gradient-to-b from-elevated to-background shadow-glow" />
          <span className="relative flex flex-col items-center gap-2">
            <UstaMark className="size-12" />
            {phase === "speaking" || phase === "thinking" ? (
              <Square className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
            ) : (
              <Mic className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
            )}
          </span>
        </button>

        <VoiceWaveform mode={waveMode} levelRef={levelRef} className="mt-8 w-full max-w-xs" />

        <p className="mt-4 text-sm font-medium text-foreground" aria-live="polite">
          {labels[phase]}
        </p>
        <div className="mt-6 min-h-[4.5rem] w-full max-w-lg space-y-2">
          {transcript && (
            <p className="line-clamp-2 text-[15px] leading-6 text-foreground/90">“{transcript}”</p>
          )}
          {replyPreview && phase !== "listening" && (
            <p className="line-clamp-3 text-sm leading-6 text-muted-foreground">{replyPreview}</p>
          )}
          {notice && (
            <p role="alert" className="text-xs leading-5 text-destructive">
              {notice}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center justify-center gap-3 px-6 pb-8">
        <Button variant="outline" className="rounded-full" onClick={onClose}>
          <Keyboard className="size-4" /> Switch to text
        </Button>
      </div>
    </div>
  );
}
