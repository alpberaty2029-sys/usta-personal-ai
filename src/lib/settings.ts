import { isPersonalityId, LEGACY_DEFAULT_INSTRUCTIONS } from "./assistant-prompt";
import {
  DEFAULT_SETTINGS,
  isModelId,
  OPENAI_VOICES,
  VOICE_LANGUAGES,
  type UstaSettings,
} from "./chat-types";

const SETTINGS_KEY = "usta.settings.v1";
export const SETTINGS_EVENT = "usta-settings-changed";
export const MAX_TOKEN_BUDGET = 1_000_000_000_000;

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

/** Validate any stored or received settings, keeping defaults for anything invalid. */
export function normalizeSettings(stored: unknown): UstaSettings {
  if (!stored || typeof stored !== "object") return DEFAULT_SETTINGS;
  const candidate = stored as Partial<Record<keyof UstaSettings, unknown>>;
  const instructions =
    typeof candidate.instructions === "string" ? candidate.instructions.slice(0, 8_000) : "";

  return {
    model:
      typeof candidate.model === "string" && isModelId(candidate.model)
        ? candidate.model
        : DEFAULT_SETTINGS.model,
    personality: isPersonalityId(candidate.personality)
      ? candidate.personality
      : DEFAULT_SETTINGS.personality,
    // Earlier versions stored the built-in prompt here; it is now added by the server.
    instructions: instructions.trim() === LEGACY_DEFAULT_INSTRUCTIONS ? "" : instructions,
    temperature: inRange(candidate.temperature, 0, 2)
      ? candidate.temperature
      : DEFAULT_SETTINGS.temperature,
    autoMemory:
      typeof candidate.autoMemory === "boolean"
        ? candidate.autoMemory
        : DEFAULT_SETTINGS.autoMemory,
    voiceLanguage: VOICE_LANGUAGES.some((language) => language.id === candidate.voiceLanguage)
      ? (candidate.voiceLanguage as UstaSettings["voiceLanguage"])
      : DEFAULT_SETTINGS.voiceLanguage,
    voiceEngine: candidate.voiceEngine === "openai" ? "openai" : "browser",
    openaiVoice: OPENAI_VOICES.includes(candidate.openaiVoice as UstaSettings["openaiVoice"])
      ? (candidate.openaiVoice as UstaSettings["openaiVoice"])
      : DEFAULT_SETTINGS.openaiVoice,
    speechRate: inRange(candidate.speechRate, 0.7, 1.4)
      ? candidate.speechRate
      : DEFAULT_SETTINGS.speechRate,
    monthlyTokenBudget:
      inRange(candidate.monthlyTokenBudget, 1, MAX_TOKEN_BUDGET) &&
      Number.isInteger(candidate.monthlyTokenBudget)
        ? candidate.monthlyTokenBudget
        : null,
  };
}

export function loadSettings(): UstaSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    return normalizeSettings(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "null"));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Save locally and notify open views. Cloud sync is handled by the preferences hook. */
export function saveSettings(settings: UstaSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage can be unavailable (private mode); the in-memory event still applies the change.
  }
  window.dispatchEvent(new CustomEvent(SETTINGS_EVENT, { detail: settings }));
}
