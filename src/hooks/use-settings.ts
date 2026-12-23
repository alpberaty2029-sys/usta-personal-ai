import { useEffect, useState } from "react";

import { DEFAULT_SETTINGS, type UstaSettings } from "@/lib/chat-types";
import { getPreferences, savePreferences } from "@/lib/preferences.functions";
import { loadSettings, saveSettings, SETTINGS_EVENT } from "@/lib/settings";

export type CloudSyncState = "unknown" | "synced" | "unavailable";

let cloudState: CloudSyncState = "unknown";
let syncStarted = false;
const CLOUD_EVENT = "usta-cloud-sync-changed";

function setCloudState(state: CloudSyncState) {
  cloudState = state;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CLOUD_EVENT));
}

/** Current preferences; updates live when they change anywhere in the app. */
export function useSettings(): UstaSettings {
  const [settings, setSettings] = useState<UstaSettings>(DEFAULT_SETTINGS);
  useEffect(() => {
    setSettings(loadSettings());
    const onChange = (event: Event) => setSettings((event as CustomEvent<UstaSettings>).detail);
    window.addEventListener(SETTINGS_EVENT, onChange);
    return () => window.removeEventListener(SETTINGS_EVENT, onChange);
  }, []);
  return settings;
}

export function useCloudSyncState(): CloudSyncState {
  const [state, setState] = useState<CloudSyncState>(cloudState);
  useEffect(() => {
    const onChange = () => setState(cloudState);
    window.addEventListener(CLOUD_EVENT, onChange);
    onChange();
    return () => window.removeEventListener(CLOUD_EVENT, onChange);
  }, []);
  return state;
}

/**
 * Load preferences from the database once per visit. The cloud copy wins so every device
 * shares the same personality; on first sync the local preferences are uploaded.
 */
export function useCloudPreferencesSync() {
  useEffect(() => {
    if (syncStarted) return;
    syncStarted = true;
    void (async () => {
      try {
        const cloud = await getPreferences();
        if (!cloud.available) return setCloudState("unavailable");
        if (cloud.settings) saveSettings(cloud.settings);
        else await savePreferences({ data: { ...loadSettings() } });
        setCloudState("synced");
      } catch {
        syncStarted = false;
        setCloudState("unavailable");
      }
    })();
  }, []);
}

/** Save preferences locally and to the database when it is available. */
export async function updateSettings(settings: UstaSettings): Promise<"cloud" | "local"> {
  saveSettings(settings);
  try {
    const result = await savePreferences({ data: { ...settings } });
    setCloudState(result.available ? "synced" : "unavailable");
    return result.available ? "cloud" : "local";
  } catch {
    return "local";
  }
}

/** Allow a fresh sync after signing out. */
export function resetCloudSync() {
  syncStarted = false;
  setCloudState("unknown");
}
