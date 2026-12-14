import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  DEVICE_LOCAL_CLIENT_SETTING_KEYS,
  extractSyncableClientSettings,
  mergeSyncedClientSettings,
} from "./syncedUserSettings.ts";

describe("syncedUserSettings", () => {
  it("strips hardware and device-local keys when extracting syncable settings", () => {
    const settings: ClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      chatWidth: "wide",
      language: "es",
      voiceMicrophone: "Built-in Mic",
      voiceMicrophones: [{ kind: "device", deviceId: "mic-1", label: "USB Mic" }],
      onboardingCompletedAt: "2026-12-14T00:00:00.000Z",
      browserProfiles: [{ id: "work", name: "Work", kind: "persistent" }],
      browserDefaultProfileId: "work",
    };

    const extracted = extractSyncableClientSettings(settings);
    expect(extracted.chatWidth).toBe("wide");
    expect(extracted.language).toBe("es");
    for (const localKey of DEVICE_LOCAL_CLIENT_SETTING_KEYS) {
      expect(extracted).not.toHaveProperty(localKey);
    }
  });

  it("merges valid remote settings, ignores unknown or invalid keys, and keeps device-local settings", () => {
    const local: ClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      chatWidth: "comfortable",
      voiceMicrophone: "Quest Mic",
      onboardingCompletedAt: "2026-12-13T10:00:00.000Z",
      browserDefaultProfileId: "local-profile",
    };

    const merged = mergeSyncedClientSettings(local, {
      chatWidth: "wide",
      language: "fr",
      // Future client key unknown to this version
      futureSettingFlag: true,
      // Invalid value for known key must not overwrite or throw
      diffLayout: "nonexistent-layout",
      // Device-local keys in remote payload must be ignored
      voiceMicrophone: "Mac Mini Mic",
      onboardingCompletedAt: "2020-01-01T00:00:00.000Z",
      browserDefaultProfileId: "remote-profile",
    });

    expect(merged.chatWidth).toBe("wide");
    expect(merged.language).toBe("fr");
    expect(merged.diffLayout).toBe(local.diffLayout);
    expect(merged.voiceMicrophone).toBe("Quest Mic");
    expect(merged.onboardingCompletedAt).toBe("2026-12-13T10:00:00.000Z");
    expect(merged.browserDefaultProfileId).toBe("local-profile");
    expect(merged).not.toHaveProperty("futureSettingFlag");
  });
});
