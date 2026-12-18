import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import { describe, expect, it, vi } from "vite-plus/test";

import { createUserSettingsSyncController } from "./userSettingsSync";

describe("createUserSettingsSyncController", () => {
  it("hydrates remote settings on activate while preserving device-local keys", async () => {
    let local: ClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      language: "en",
      voiceMicrophone: "Built-in Mic",
    };
    const applied: ClientSettings[] = [];
    const putUserSettings = vi.fn();

    const controller = createUserSettingsSyncController({
      getUserSettings: vi.fn(async () => ({
        revision: 3,
        settings: {
          language: "fr",
          mathRenderingEnabled: true,
          voiceMicrophone: "Remote Mic Should Be Ignored",
          mobilePreferences: { themeMode: "dark" },
        },
        updatedAt: "2026-12-14T00:00:00Z",
      })),
      putUserSettings,
      ensureLocalHydrated: async () => undefined,
      readLocalSettings: () => local,
      applyRemoteSettings: async (next) => {
        local = next;
        applied.push(next);
      },
      subscribeLocalSaved: () => () => undefined,
      debounceMs: 5,
    });

    await controller.activate("user-1", async () => "clerk-jwt");

    expect(applied).toHaveLength(1);
    expect(local.language).toBe("fr");
    expect(local.mathRenderingEnabled).toBe(true);
    expect(local.voiceMicrophone).toBe("Built-in Mic");
    expect(putUserSettings).not.toHaveBeenCalled();

    controller.deactivate();
  });

  it("seeds relay on revision 0 and pushes local saves preserving extra remote keys", async () => {
    const listeners: Array<(settings: ClientSettings) => void> = [];
    const local: ClientSettings = {
      ...DEFAULT_CLIENT_SETTINGS,
      language: "es",
      voiceMicrophone: "Studio Mic",
    };
    const putUserSettings = vi
      .fn<
        (input: {
          readonly clerkToken: string;
          readonly settings: Record<string, unknown>;
          readonly expectedRevision?: number;
        }) => Promise<{
          revision: number;
          settings: Record<string, unknown>;
          updatedAt: string | null;
        }>
      >()
      .mockResolvedValueOnce({
        revision: 1,
        settings: { language: "es", mobilePreferences: { themeId: "ember" } },
        updatedAt: "2026-12-14T00:00:01Z",
      })
      .mockResolvedValueOnce({
        revision: 2,
        settings: { language: "de", mobilePreferences: { themeId: "ember" } },
        updatedAt: "2026-12-14T00:00:02Z",
      });

    const controller = createUserSettingsSyncController({
      getUserSettings: vi.fn(async () => ({
        revision: 0,
        settings: {},
        updatedAt: null,
      })),
      putUserSettings,
      ensureLocalHydrated: async () => undefined,
      readLocalSettings: () => local,
      applyRemoteSettings: async () => undefined,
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
    expect(putUserSettings).toHaveBeenCalledTimes(1);
    expect(putUserSettings.mock.calls[0]?.[0]).toMatchObject({
      expectedRevision: 0,
    });
    expect(putUserSettings.mock.calls[0]?.[0].settings).not.toHaveProperty("voiceMicrophone");

    for (const listener of listeners) {
      listener({ ...local, language: "de" });
    }
    await controller.flushForTests();

    expect(putUserSettings).toHaveBeenCalledTimes(2);
    expect(putUserSettings.mock.calls[1]?.[0]).toMatchObject({
      expectedRevision: 1,
      settings: expect.objectContaining({
        language: "de",
        mobilePreferences: { themeId: "ember" },
      }),
    });

    controller.deactivate();
  });
});
