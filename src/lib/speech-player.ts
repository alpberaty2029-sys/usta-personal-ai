import type { OpenAIVoice, VoiceEngine, VoiceLanguage } from "@/lib/chat-types";

export interface SpeechPlayerOptions {
  engine: VoiceEngine;
  language: VoiceLanguage;
  rate: number;
  openaiVoice: OpenAIVoice;
  getToken: () => Promise<string | null>;
  onSpeakingChange?: (speaking: boolean) => void;
  onLevel?: (level: number) => void;
  onError?: (message: string) => void;
  /** Called when everything queued has been spoken and `finish()` was called. */
  onDrained?: () => void;
}

// A tiny silent WAV, played once inside a tap so mobile browsers allow later audio.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";

export function speechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

/** Pick the most natural installed voice for a language. */
export function pickBrowserVoice(language: string): SpeechSynthesisVoice | null {
  if (!speechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  const prefix = language.slice(0, 2).toLowerCase();
  const matching = voices.filter((voice) =>
    voice.lang.replace("_", "-").toLowerCase().startsWith(prefix),
  );
  const score = (voice: SpeechSynthesisVoice) =>
    (voice.lang.replace("_", "-").toLowerCase() === language.toLowerCase() ? 2 : 0) +
    (/natural|neural|premium|enhanced|google|siri/i.test(voice.name) ? 3 : 0) +
    (voice.localService ? 0 : 1);
  return matching.sort((a, b) => score(b) - score(a))[0] ?? null;
}

let sharedAudio: HTMLAudioElement | null = null;
let sharedContext: AudioContext | null = null;
let sharedAnalyser: AnalyserNode | null = null;

function ensureSharedAudio(): { audio: HTMLAudioElement; analyser: AnalyserNode | null } {
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = "auto";
    try {
      const AudioContextClass =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass) {
        sharedContext = new AudioContextClass();
        const source = sharedContext.createMediaElementSource(sharedAudio);
        sharedAnalyser = sharedContext.createAnalyser();
        sharedAnalyser.fftSize = 256;
        source.connect(sharedAnalyser);
        sharedAnalyser.connect(sharedContext.destination);
      }
    } catch {
      // Levels are decorative; playback works without the analyser.
    }
  }
  return { audio: sharedAudio, analyser: sharedAnalyser };
}

/**
 * Call directly inside a tap or click handler, before any await, so mobile browsers allow the
 * speech that starts later.
 */
export function unlockAudio(engine: VoiceEngine) {
  if (typeof window === "undefined") return;
  if (speechSynthesisSupported()) {
    const primer = new SpeechSynthesisUtterance(" ");
    primer.volume = 0;
    window.speechSynthesis.speak(primer);
  }
  if (engine === "openai") {
    const { audio } = ensureSharedAudio();
    audio.src = SILENT_WAV;
    void audio.play().catch(() => undefined);
    void sharedContext?.resume().catch(() => undefined);
  }
}

/** Speaks queued sentences one after another, and can be interrupted at any time. */
export class SpeechPlayer {
  private queue: string[] = [];
  private finished = false;
  private busy = false;
  private generation = 0;
  private resolveCurrent: (() => void) | null = null;
  private levelFrame = 0;
  private prefetched: { text: string; url: Promise<string | null> } | null = null;
  private engine: VoiceEngine;

  constructor(private options: SpeechPlayerOptions) {
    this.engine = options.engine;
  }

  update(options: Partial<SpeechPlayerOptions>) {
    this.options = { ...this.options, ...options };
    if (options.engine) this.engine = options.engine;
  }

  get isSpeaking() {
    return this.busy;
  }

  enqueue(text: string) {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.queue.push(trimmed);
    void this.pump();
  }

  /** No more text is coming; `onDrained` fires once the queue is spoken. */
  finish() {
    this.finished = true;
    if (!this.busy && !this.queue.length) this.drain();
  }

  cancel() {
    this.generation += 1;
    this.queue = [];
    this.finished = false;
    this.prefetched = null;
    if (speechSynthesisSupported()) window.speechSynthesis.cancel();
    if (sharedAudio && this.engine === "openai") {
      sharedAudio.pause();
      sharedAudio.removeAttribute("src");
    }
    this.resolveCurrent?.();
    this.resolveCurrent = null;
    this.stopLevels();
    if (this.busy) {
      this.busy = false;
      this.options.onSpeakingChange?.(false);
    }
  }

  dispose() {
    this.cancel();
  }

  private drain() {
    this.finished = false;
    this.options.onDrained?.();
  }

  private async pump() {
    if (this.busy) return;
    const text = this.queue.shift();
    if (!text) {
      if (this.finished) this.drain();
      return;
    }
    const generation = this.generation;
    this.busy = true;
    this.options.onSpeakingChange?.(true);
    try {
      if (this.engine === "openai") await this.playOpenAI(text, generation);
      else await this.speakBrowser(text);
    } catch {
      if (generation === this.generation && this.engine === "openai") {
        this.engine = "browser";
        this.options.onError?.(
          "Natural voice is unavailable right now, so the browser voice is used.",
        );
        if (generation === this.generation) await this.speakBrowser(text).catch(() => undefined);
      }
    }
    if (generation !== this.generation) return;
    this.busy = false;
    if (!this.queue.length) this.options.onSpeakingChange?.(false);
    void this.pump();
  }

  private speakBrowser(text: string): Promise<void> {
    if (!speechSynthesisSupported()) return Promise.reject(new Error("No speech synthesis"));
    return new Promise((resolve) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = this.options.language;
      utterance.rate = this.options.rate;
      const voice = pickBrowserVoice(this.options.language);
      if (voice) utterance.voice = voice;
      const done = () => {
        this.resolveCurrent = null;
        this.options.onLevel?.(0);
        resolve();
      };
      utterance.onend = done;
      utterance.onerror = done;
      utterance.onboundary = () => this.options.onLevel?.(0.55 + Math.random() * 0.45);
      this.resolveCurrent = done;
      window.speechSynthesis.speak(utterance);
    });
  }

  private fetchSpeech(text: string): Promise<string | null> {
    return (async () => {
      const token = await this.options.getToken();
      if (!token) throw new Error("Not signed in");
      const response = await fetch("/api/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          text: text.slice(0, 1_200),
          voice: this.options.openaiVoice,
          language: this.options.language,
          speed: this.options.rate,
        }),
      });
      if (!response.ok) throw new Error("Speech request failed");
      return URL.createObjectURL(await response.blob());
    })();
  }

  private async playOpenAI(text: string, generation: number) {
    const url = await (this.prefetched?.text === text
      ? this.prefetched.url
      : this.fetchSpeech(text));
    this.prefetched = null;
    // Start fetching the next sentence while this one plays.
    const next = this.queue[0];
    if (next) {
      const pending = this.fetchSpeech(next);
      pending.catch(() => undefined);
      this.prefetched = { text: next, url: pending };
    }
    if (!url || generation !== this.generation) {
      if (url) URL.revokeObjectURL(url);
      return;
    }
    const { audio } = ensureSharedAudio();
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        this.resolveCurrent = null;
        this.stopLevels();
        URL.revokeObjectURL(url);
        resolve();
      };
      audio.onended = done;
      audio.onerror = () => {
        done();
        reject(new Error("Audio playback failed"));
      };
      this.resolveCurrent = done;
      audio.src = url;
      // A suspended context would silence the analysed element; tapping already unlocked it.
      void sharedContext?.resume().catch(() => undefined);
      audio.play().then(
        () => this.startLevels(),
        () => {
          done();
          reject(new Error("Audio playback was blocked"));
        },
      );
    });
  }

  private startLevels() {
    const analyser = sharedAnalyser;
    if (!analyser || !this.options.onLevel) return;
    const samples = new Uint8Array(analyser.fftSize);
    const tick = () => {
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
      this.options.onLevel?.(Math.min(1, Math.sqrt(sum / samples.length) * 4));
      this.levelFrame = window.requestAnimationFrame(tick);
    };
    this.levelFrame = window.requestAnimationFrame(tick);
  }

  private stopLevels() {
    if (this.levelFrame) window.cancelAnimationFrame(this.levelFrame);
    this.levelFrame = 0;
    this.options.onLevel?.(0);
  }
}
