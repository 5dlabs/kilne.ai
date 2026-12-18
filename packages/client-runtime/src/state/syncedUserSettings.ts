import { ClientSettingsSchema, type ClientSettings } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const DEVICE_LOCAL_CLIENT_SETTING_KEYS = [
  "voiceMicrophone",
  "voiceMicrophones",
  "onboardingCompletedAt",
  "snapShotShortcut",
  "browserProfiles",
  "browserDefaultProfileId",
] as const satisfies ReadonlyArray<keyof ClientSettings>;

const DEVICE_LOCAL_KEY_SET = new Set<string>(DEVICE_LOCAL_CLIENT_SETTING_KEYS);

export function extractSyncableClientSettings(settings: ClientSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(settings)) {
    if (!DEVICE_LOCAL_KEY_SET.has(key)) {
      out[key] = value;
    }
  }
  return out;
}

export function mergeSyncedClientSettings(
  local: ClientSettings,
  remote: Readonly<Record<string, unknown>>,
): ClientSettings {
  const next: Record<string, unknown> = { ...local };
  const fields = ClientSettingsSchema.fields as Record<
    string,
    Schema.Top & { readonly DecodingServices: never }
  >;
  for (const [key, fieldSchema] of Object.entries(fields)) {
    if (DEVICE_LOCAL_KEY_SET.has(key) || !Object.hasOwn(remote, key)) {
      continue;
    }
    const decoded = Schema.decodeUnknownOption(fieldSchema)(remote[key]);
    if (Option.isSome(decoded)) {
      next[key] = decoded.value;
    }
  }
  return next as ClientSettings;
}
