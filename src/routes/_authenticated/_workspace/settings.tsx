import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Brain,
  Check,
  Cloud,
  CloudOff,
  KeyRound,
  Play,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";

import { PERSONALITY_OPTIONS } from "@/lib/assistant-prompt";
import {
  DEFAULT_SETTINGS,
  isReasoningModel,
  MODEL_OPTIONS,
  OPENAI_VOICES,
  VOICE_LANGUAGES,
  type UstaSettings,
  type ModelId,
  type OpenAIVoice,
  type VoiceLanguage,
} from "@/lib/chat-types";
import { authorizedFetch, getAccessToken } from "@/lib/api-client";
import { SpeechPlayer, unlockAudio } from "@/lib/speech-player";
import { updateSettings, useCloudSyncState, useSettings } from "@/hooks/use-settings";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/_workspace/settings")({
  head: () => ({
    meta: [
      { title: "Settings — Usta Personal AI" },
      {
        name: "description",
        content: "Choose your OpenAI model and personalize how Usta Personal AI responds.",
      },
      { property: "og:title", content: "Settings — Usta Personal AI" },
      { property: "og:description", content: "Personalize your private AI assistant." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});

const VOICE_SAMPLE: Record<VoiceLanguage, string> = {
  "tr-TR": "Merhaba! Ben Usta Personal AI. Size nasıl yardımcı olabilirim?",
  "en-US": "Hi! I'm Usta Personal AI. How can I help you today?",
};

function Section({
  title,
  description,
  children,
  delay = 0,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  delay?: number;
}) {
  return (
    <section
      className="rounded-2xl border bg-card/45 p-5 animate-fade-up sm:p-6"
      style={{ animationDelay: `${delay}ms` }}
    >
      <h2 className="text-sm font-semibold">{title}</h2>
      {description && <p className="mt-1 text-xs leading-5 text-muted-foreground">{description}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

function SettingsPage() {
  const saved = useSettings();
  const cloud = useCloudSyncState();
  const [settings, setSettings] = useState<UstaSettings>(DEFAULT_SETTINGS);
  const [keyConfigured, setKeyConfigured] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => setSettings(saved), [saved]);

  useEffect(() => {
    void authorizedFetch("/api/chat")
      .then(async (response) => {
        const data = (await response.json()) as { configured?: boolean };
        setKeyConfigured(response.ok && Boolean(data.configured));
      })
      .catch(() => setKeyConfigured(false));
  }, []);

  const set = <K extends keyof UstaSettings>(key: K, value: UstaSettings[K]) =>
    setSettings((current) => ({ ...current, [key]: value }));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    const where = await updateSettings(settings);
    setSaving(false);
    toast.success("Preferences saved", {
      description:
        where === "cloud"
          ? "Synced to all your devices."
          : "Saved on this device. Cloud sync starts after the database update.",
    });
  };

  const reset = async () => {
    setSettings(DEFAULT_SETTINGS);
    await updateSettings(DEFAULT_SETTINGS);
    toast.success("Default preferences restored");
  };

  const testVoice = () => {
    unlockAudio(settings.voiceEngine);
    const player = new SpeechPlayer({
      engine: settings.voiceEngine,
      language: settings.voiceLanguage,
      rate: settings.speechRate,
      openaiVoice: settings.openaiVoice,
      getToken: getAccessToken,
      onError: (message) => toast.message(message),
    });
    player.enqueue(VOICE_SAMPLE[settings.voiceLanguage]);
    player.finish();
  };

  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);
  const reasoning = isReasoningModel(settings.model);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
        <div className="flex items-end justify-between gap-4 animate-fade-up">
          <div>
            <div className="flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
              <SlidersHorizontal className="size-5" />
            </div>
            <h1 className="mt-5 text-3xl font-semibold tracking-[-0.035em]">Settings</h1>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Tune Usta Personal AI to the way you think and work.
            </p>
          </div>
          <span
            className={cn(
              "mb-1 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
              cloud === "synced" ? "text-primary" : "text-muted-foreground",
            )}
          >
            {cloud === "synced" ? <Cloud className="size-3" /> : <CloudOff className="size-3" />}
            {cloud === "synced" ? "Synced" : cloud === "unknown" ? "Checking sync…" : "This device"}
          </span>
        </div>

        <form onSubmit={(event) => void save(event)} className="mt-10 space-y-6 pb-10">
          <Section
            title="Personality"
            description="How Usta Personal AI talks to you, in every conversation."
          >
            <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Personality">
              {PERSONALITY_OPTIONS.map((option) => {
                const selected = settings.personality === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => set("personality", option.id)}
                    className={cn(
                      "relative rounded-xl border bg-background/60 p-4 text-left transition-all duration-200 hover:border-primary/35",
                      selected && "border-primary/60 bg-accent/40 shadow-glow",
                    )}
                  >
                    <span className="flex items-center justify-between text-sm font-medium">
                      {option.name}
                      <span
                        className={cn(
                          "flex size-4 items-center justify-center rounded-full border transition-colors",
                          selected && "border-primary bg-primary text-primary-foreground",
                        )}
                      >
                        {selected && <Check className="size-2.5" strokeWidth={3} />}
                      </span>
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                      {option.description}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-6 space-y-2.5">
              <Label htmlFor="instructions">Custom instructions</Label>
              <Textarea
                id="instructions"
                value={settings.instructions}
                onChange={(event) => set("instructions", event.target.value)}
                maxLength={8000}
                rows={5}
                className="resize-none bg-background leading-6"
                placeholder="For example: “Call me by my first name. Answer in Turkish unless I write in English. Use metric units.”"
              />
              <p className="text-right text-[11px] text-muted-foreground">
                {settings.instructions.length} / 8,000
              </p>
            </div>
          </Section>

          <Section
            title="Model"
            description="The OpenAI model that answers your messages."
            delay={50}
          >
            <div className="space-y-6">
              <Select
                value={settings.model}
                onValueChange={(value) => set("model", value as ModelId)}
              >
                <SelectTrigger id="model" aria-label="OpenAI model" className="h-11 bg-background">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MODEL_OPTIONS.map((model) => (
                    <SelectItem key={model.id} value={model.id}>
                      <span className="font-medium">{model.name}</span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {model.description}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {reasoning ? (
                <p className="rounded-xl bg-secondary/50 px-4 py-3 text-xs leading-5 text-muted-foreground">
                  GPT-6.2 Sol reasons before it answers, so it does not use a creativity setting.
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="temperature">Creativity</Label>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Lower is focused; higher is more varied.
                      </p>
                    </div>
                    <span className="rounded-lg bg-secondary px-2.5 py-1 font-mono text-xs">
                      {settings.temperature.toFixed(1)}
                    </span>
                  </div>
                  <Slider
                    id="temperature"
                    min={0}
                    max={2}
                    step={0.1}
                    value={[settings.temperature]}
                    onValueChange={([value]) => set("temperature", value ?? settings.temperature)}
                  />
                </div>
              )}
            </div>
          </Section>

          <Section
            title="Voice"
            description="Used by voice conversations and “Read aloud”."
            delay={100}
          >
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2.5">
                <Label htmlFor="voice-language">Language</Label>
                <Select
                  value={settings.voiceLanguage}
                  onValueChange={(value) => set("voiceLanguage", value as VoiceLanguage)}
                >
                  <SelectTrigger id="voice-language" className="h-11 bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {VOICE_LANGUAGES.map((language) => (
                      <SelectItem key={language.id} value={language.id}>
                        {language.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2.5">
                <Label htmlFor="speech-rate">Speaking speed</Label>
                <div className="flex h-11 items-center gap-3">
                  <Slider
                    id="speech-rate"
                    min={0.7}
                    max={1.4}
                    step={0.05}
                    value={[settings.speechRate]}
                    onValueChange={([value]) => set("speechRate", value ?? settings.speechRate)}
                  />
                  <span className="w-12 rounded-lg bg-secondary px-2 py-1 text-center font-mono text-xs">
                    {settings.speechRate.toFixed(2)}×
                  </span>
                </div>
              </div>
            </div>
            <div className="mt-6 flex items-start justify-between gap-4 rounded-xl border bg-background/60 p-4">
              <div>
                <Label htmlFor="natural-voice">Natural voice</Label>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Off: your device's free built-in voice. On: OpenAI's lifelike voice, billed to
                  your OpenAI account (about $0.015 per spoken minute).
                </p>
              </div>
              <Switch
                id="natural-voice"
                checked={settings.voiceEngine === "openai"}
                onCheckedChange={(on) => set("voiceEngine", on ? "openai" : "browser")}
              />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              {settings.voiceEngine === "openai" && (
                <Select
                  value={settings.openaiVoice}
                  onValueChange={(value) => set("openaiVoice", value as OpenAIVoice)}
                >
                  <SelectTrigger
                    aria-label="Natural voice"
                    className="h-9 w-36 bg-background capitalize"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OPENAI_VOICES.map((voice) => (
                      <SelectItem key={voice} value={voice} className="capitalize">
                        {voice}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Button type="button" variant="outline" size="sm" onClick={testVoice}>
                <Play className="size-3.5" /> Test voice
              </Button>
            </div>
          </Section>

          <Section title="Memory" delay={150}>
            <div className="flex items-start justify-between gap-4">
              <div className="flex gap-3">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary">
                  <Brain className="size-4 text-muted-foreground" />
                </div>
                <div>
                  <Label htmlFor="auto-memory">Learn from conversations</Label>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    Remember lasting facts you share.{" "}
                    <Link to="/memory" className="text-primary underline-offset-4 hover:underline">
                      Manage memories
                    </Link>
                  </p>
                </div>
              </div>
              <Switch
                id="auto-memory"
                checked={settings.autoMemory}
                onCheckedChange={(on) => set("autoMemory", on)}
              />
            </div>
          </Section>

          <Section
            title="OpenAI connection"
            description="Your key is read only by the secure server when Usta Personal AI requests an answer."
            delay={200}
          >
            <div className="flex items-center gap-3 rounded-xl border bg-background/60 p-4">
              <div className="flex size-9 items-center justify-center rounded-lg bg-secondary">
                <KeyRound className="size-4 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">OpenAI API key</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Encrypted server storage · Never included in browser code
                </p>
              </div>
              <span
                className={cn(
                  "flex items-center gap-1.5 text-xs font-medium",
                  keyConfigured ? "text-primary" : "text-muted-foreground",
                )}
              >
                {keyConfigured ? (
                  <Check className="size-3.5" />
                ) : (
                  <span className="size-1.5 rounded-full bg-muted-foreground" />
                )}
                {keyConfigured === null
                  ? "Checking…"
                  : keyConfigured
                    ? "Saved securely"
                    : "Not configured"}
              </span>
            </div>
          </Section>

          <div className="sticky bottom-4 z-10 flex flex-col-reverse gap-2 rounded-2xl border bg-elevated/90 p-2 shadow-composer backdrop-blur sm:flex-row sm:justify-between">
            <Button type="button" variant="ghost" onClick={() => void reset()}>
              <RotateCcw /> Restore defaults
            </Button>
            <Button type="submit" className="px-6" disabled={saving || !dirty}>
              {saving ? "Saving…" : dirty ? "Save preferences" : "Saved"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
