import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../lib/runtime", () => ({
  runtime: {
    runPromiseExit: vi.fn(),
  },
}));

vi.mock("../../state/preferences", () => ({
  applyRemoteMobilePreferences: vi.fn(),
  loadLocalMobilePreferences: vi.fn(),
  subscribeMobilePreferencesSaved: vi.fn(() => () => undefined),
}));

import type { Preferences } from "../../persistence/mobile-preferences";
import {
  buildRelaySettingsFromMobilePreferences,
  createMobileUserSettingsSyncController,
  extractMobilePreferencesPatchFromRelay,
} from "./userSettingsSync";

describe("mobile userSettingsSync", () => {
  it("maps shared ClientSettings and mobilePreferences without leaking device-local keys", () => {
    const relayPayload = buildRelaySettingsFromMobilePreferences(
      {
        language: "ja",
        mathRenderingEnabled: true,
        workingShelfEnabled: false,
        codeWordBreak: true,
        themeMode: "dark",
        liveActivitiesEnabled: true,
      },
      { diffLayout: "split" },
    );

    expect(relayPayload).toMatchObject({
      diffLayout: "split",
      language: "ja",
      mathRenderingEnabled: true,
      sidebarWorkingShelfEnabled: false,
      wordWrap: true,
      mobilePreferences: {
        language: "ja",
        mathRenderingEnabled: true,
        workingShelfEnabled: false,
        codeWordBreak: true,
        themeMode: "dark",
      },
    });
    expect(
      (relayPayload.mobilePreferences as Record<string, unknown>).liveActivitiesEnabled,
    ).toBeUndefined();

    const patch = extractMobilePreferencesPatchFromRelay(relayPayload);
    expect(patch).toMatchObject({
      language: "ja",
      mathRenderingEnabled: true,
      workingShelfEnabled: false,
      codeWordBreak: true,
      themeMode: "dark",
    });
  });

  it("hydrates remote settings on activate and pushes subsequent local changes", async () => {
    const listeners: Array<(prefs: Preferences) => void> = [];
    const applied: Array<Partial<Preferences>> = [];
    const putUserSettings = vi.fn(
      async (_input: {
        readonly clerkToken: string;
        readonly settings: Record<string, unknown>;
        readonly expectedRevision?: number;
      }) => ({
        revision: 3,
        settings: { language: "es", diffLayout: "split" },
        updatedAt: "2026-12-14T00:00:02Z",
      }),
    );

    const controller = createMobileUserSettingsSyncController({
      getUserSettings: vi.fn(async () => ({
        revision: 2,
        settings: {
          language: "fr",
          diffLayout: "split",
          mobilePreferences: { themeMode: "dark" },
        },
        updatedAt: "2026-12-14T00:00:01Z",
      })),
      putUserSettings,
      loadLocalPreferences: async () => ({}),
      applyRemotePreferences: async (patch) => {
        applied.push(patch);
        return patch as Preferences;
      },
      subscribeLocalSaved: (fn) => {
        listeners.push(fn);
        return () => {
          const idx = listeners.indexOf(fn);
          if (idx >= 0) listeners.splice(idx, 1);
        };
      },
      debounceMs: 0,
    });

    await controller.activate("user-1", async () => "clerk-jwt");
    expect(applied).toEqual([{ themeMode: "dark", language: "fr" }]);

    for (const listener of listeners) {
      listener({ language: "es", themeMode: "dark" });
    }
    await controller.flushForTests();

    expect(putUserSettings).toHaveBeenCalledTimes(1);
    expect(putUserSettings.mock.calls[0]?.[0]).toMatchObject({
      expectedRevision: 2,
      settings: expect.objectContaining({
        diffLayout: "split",
        language: "es",
      }),
    });

    controller.deactivate();
  });
});
