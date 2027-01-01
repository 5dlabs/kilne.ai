import {
  AuthSettingsWriteScope,
  GEMINI_LIVE_VOICES,
  isSecretReference,
  isValidGeminiLiveApiKey,
  isValidGeminiLiveVoice,
  LiveKitProjectUrl,
  type EnvironmentId,
  type GeminiLiveVoiceSetting,
  type SecretReference,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import { useState } from "react";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { setRealtimeVoiceGeminiVoice, useVoiceConversation } from "../../speech/voiceConversation";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { SettingsRow } from "./settingsLayout";

const DEFAULT_GEMINI_VOICE_VALUE = "__default__";

const validProjectUrl = Schema.is(LiveKitProjectUrl);

function isSavedSecret(value: string | SecretReference): boolean {
  return isSecretReference(value) || value !== "";
}

export function LiveKitVoiceSettings({
  environmentId,
  supported,
  runtimeSupported = false,
  namedTalkSupported = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly supported: boolean;
  readonly runtimeSupported?: boolean;
  readonly namedTalkSupported?: boolean;
}) {
  const elevenLabsEnabled = useEnvironmentSettings(
    environmentId,
    (settings) => settings.elevenLabs.enabled === true,
  );
  const config = useEnvironmentSettings(environmentId, (settings) => settings.liveKitVoice);
  const update = useUpdateEnvironmentSettings(environmentId);
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const writable = supported && canWrite;
  const sources = useSecretSources(environmentId);
  const snapshot = useVoiceConversation();
  const gt = useGT();
  const [invalidUrl, setInvalidUrl] = useState<string | null>(null);
  const [invalidGeminiKey, setInvalidGeminiKey] = useState(false);
  const [apiKeyDraft, setApiKeyDraft] = useState<string | SecretReference>(
    isSecretReference(config.apiKey) ? config.apiKey : "",
  );
  const [apiSecretDraft, setApiSecretDraft] = useState<string | SecretReference>(
    isSecretReference(config.apiSecret) ? config.apiSecret : "",
  );
  const [geminiApiKeyDraft, setGeminiApiKeyDraft] = useState<string | SecretReference>(
    isSecretReference(config.geminiApiKey) ? config.geminiApiKey : "",
  );

  const projectUrlIsRef = isSecretReference(config.projectUrl);
  const projectUrlSaved = isSavedSecret(config.projectUrl);
  const apiKeySaved = isSavedSecret(config.apiKey);
  const apiSecretSaved = isSavedSecret(config.apiSecret);
  const geminiApiKeyIsRef = isSecretReference(config.geminiApiKey);
  const geminiApiKeySaved = isSavedSecret(config.geminiApiKey);
  const hasAnyConfig = Boolean(projectUrlSaved || apiKeySaved || apiSecretSaved);
  const liveKitCredsConfigured = Boolean(projectUrlSaved && apiKeySaved && apiSecretSaved);
  const configured = Boolean(liveKitCredsConfigured && (!namedTalkSupported || geminiApiKeySaved));
  const liveKitActive =
    snapshot?.environmentId === environmentId && snapshot.realtimeTransport === "livekit";
  const liveKitConnected = liveKitActive && snapshot.phase === "live";
  const liveKitConnecting = liveKitActive && snapshot.phase === "connecting";
  const liveKitError =
    snapshot?.environmentId === environmentId && snapshot.realtimeTransport === "livekit"
      ? snapshot.error
      : null;
  const namedGeminiConnected =
    liveKitConnected &&
    snapshot?.realtimeDiagnostic?.namedAgent === true &&
    snapshot?.realtimeDiagnostic?.namedSpeechMode === "gemini-live";

  const connectionStatus = !runtimeSupported
    ? gt`Runtime not ready`
    : liveKitError
      ? gt`Error`
      : namedGeminiConnected
        ? gt`Connected (t3-superbot-local · Gemini Live)`
        : liveKitConnected
          ? gt`Connected`
          : liveKitConnecting
            ? gt`Connecting`
            : config.enabled && configured && (namedTalkSupported || elevenLabsEnabled)
              ? gt`Ready`
              : gt`Idle`;

  const statusDetail = !supported
    ? gt`Relaunch Kilne Dev to load the settings server before saving.`
    : !runtimeSupported
      ? gt`Relaunch Kilne Dev to load the LiveKit Realtime runtime.`
      : !namedTalkSupported && !elevenLabsEnabled
        ? gt`Gemini Live requires a Named Talk worker on this environment.`
        : liveKitError
          ? liveKitError.message
          : namedGeminiConnected
            ? gt`Connected to t3-superbot-local (Gemini Live) over LiveKit.`
            : liveKitConnected
              ? gt`Realtime voice is routed through LiveKit on this environment.`
              : namedTalkSupported && config.enabled && liveKitCredsConfigured && !geminiApiKeySaved
                ? gt`Named LiveKit Talk requires a Gemini Live API key in Settings → Voice. Fallback to ElevenLabs, Chirp, or fixtures is disabled.`
                : namedTalkSupported && config.enabled && configured
                  ? gt`Named LiveKit Talk (t3-superbot-local · Gemini Live) is enabled for this Dev environment. Fallback to ElevenLabs, Chirp, or fixtures is disabled.`
                  : config.enabled && configured
                    ? gt`LiveKit is configured for the selected ElevenLabs provider.`
                    : config.enabled && hasAnyConfig
                      ? gt`LiveKit is selected, but required settings are missing. Direct fallback is disabled.`
                      : config.enabled
                        ? gt`Add your project URL, API key, and API secret to route Realtime voice through LiveKit by default.`
                        : configured
                          ? gt`LiveKit routing is off. Turn it back on to route Realtime voice through LiveKit.`
                          : gt`LiveKit routing is off. Add credentials and turn it on to route Realtime voice through LiveKit.`;

  const geminiKeyDescription = geminiApiKeyIsRef
    ? gt`Linked to a secret source in Settings → Secrets. Remove or switch to Value to store directly in Kilne secure storage.`
    : geminiApiKeySaved
      ? gt`Saved in Kilne secure storage on this environment and never shown again. Enter a new key to rotate, or remove it.`
      : gt`Required for Named LiveKit Talk (Gemini Live). Stored securely on this environment and never shown again, or optionally linked to a secret source in Settings → Secrets.`;

  return (
    <div id="livekit-voice-section">
      <SettingsRow
        title={gt`LiveKit Realtime`}
        description={
          namedTalkSupported
            ? gt`Routes Talk over LiveKit to t3-superbot-local (Gemini Live) for any authorized Dev chat. Fallback to ElevenLabs, Chirp, or fixtures is disabled.`
            : gt`Routes voice through your LiveKit project. Gemini Live requires a Named Talk worker.`
        }
        control={
          <div className="flex flex-col items-end gap-2 text-right text-sm">
            <Switch
              aria-label={gt`Use LiveKit Realtime`}
              checked={config.enabled}
              disabled={!writable}
              onCheckedChange={(enabled) => {
                if (!writable) return;
                update({ liveKitVoice: { enabled } });
              }}
            />
            <div>
              <p>
                <T>
                  Configuration · <Var>{configured ? gt`Configured` : gt`Not configured`}</Var>
                </T>
              </p>
              <p>
                <T>
                  Connection · <Var>{connectionStatus}</Var>
                </T>
              </p>
              <p className="text-muted-foreground">{statusDetail}</p>
            </div>
          </div>
        }
      />
      <SettingsRow
        title={gt`LiveKit project URL`}
        description={gt`Use the secure WebSocket URL shown in the LiveKit Cloud project, or link a secret reference.`}
        control={
          projectUrlIsRef ? (
            <div className="flex min-w-0 max-w-80 items-start gap-1.5">
              <SecretSourceInput
                aria-label={gt`LiveKit project URL`}
                size="sm"
                value={config.projectUrl}
                sources={sources}
                configured={false}
                disabled={!writable}
                onCommit={(next) => {
                  if (!writable) return;
                  const projectUrl = next.trim().replace(/\/$/, "");
                  if (projectUrl !== "" && !validProjectUrl(projectUrl)) {
                    setInvalidUrl(next);
                    return;
                  }
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl } });
                }}
                onSecretChange={(secret) => {
                  if (!writable) return;
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl: secret ?? "" } });
                }}
              />
              <Button
                type="button"
                size="xs"
                variant="ghost-destructive"
                aria-label={gt`Remove LiveKit project URL`}
                disabled={!writable}
                onClick={() => {
                  if (!writable) return;
                  setInvalidUrl(null);
                  update({ liveKitVoice: { projectUrl: "" } });
                }}
              >
                <T>Remove</T>
              </Button>
            </div>
          ) : (
            <div>
              <DraftInput
                size="sm"
                aria-label={gt`LiveKit project URL`}
                aria-invalid={invalidUrl !== null}
                value={
                  invalidUrl ?? (typeof config.projectUrl === "string" ? config.projectUrl : "")
                }
                placeholder="wss://project.livekit.cloud"
                spellCheck={false}
                disabled={!writable}
                onCommit={(value) => {
                  if (!writable) return;
                  const projectUrl = value.trim().replace(/\/$/, "");
                  if (projectUrl !== "" && !validProjectUrl(projectUrl)) {
                    setInvalidUrl(value);
                    return;
                  }
                  setInvalidUrl(null);
                  if (projectUrl !== config.projectUrl) update({ liveKitVoice: { projectUrl } });
                }}
              />
              {invalidUrl !== null ? (
                <p className="text-2xs text-destructive">
                  <T>Enter a LiveKit Cloud URL such as wss://project.livekit.cloud.</T>
                </p>
              ) : null}
            </div>
          )
        }
      />
      {(
        [
          {
            field: "apiKey" as const,
            label: gt`LiveKit API key`,
            saved: apiKeySaved,
            draft: apiKeyDraft,
            setDraft: setApiKeyDraft,
          },
          {
            field: "apiSecret" as const,
            label: gt`LiveKit API secret`,
            saved: apiSecretSaved,
            draft: apiSecretDraft,
            setDraft: setApiSecretDraft,
          },
        ] as const
      ).map(({ field, label, saved, draft, setDraft }) => {
        const storedValue = config[field];
        const isRef = isSecretReference(storedValue);
        return (
          <SettingsRow
            key={field}
            title={label}
            description={gt`Saved on this environment and never shown again, or linked to a secret source in Settings → Secrets.`}
            control={
              <div className="flex min-w-0 max-w-80 items-start gap-1.5">
                <SecretSourceInput
                  aria-label={label}
                  size="sm"
                  value={isRef ? storedValue : draft}
                  sources={sources}
                  configured={saved && !isRef}
                  disabled={!writable}
                  onCommit={(next) => {
                    setDraft("");
                    if (!writable) return;
                    if (next.trim()) update({ liveKitVoice: { [field]: next.trim() } });
                  }}
                  onSecretChange={(secret) => {
                    setDraft(secret ?? "");
                    if (!writable) return;
                    update({ liveKitVoice: { [field]: secret ?? "" } });
                  }}
                />
                {saved ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-destructive"
                    aria-label={gt`Remove ${{ label }}`}
                    disabled={!writable}
                    onClick={() => {
                      setDraft("");
                      if (!writable) return;
                      update({ liveKitVoice: { [field]: "" } });
                    }}
                  >
                    <T>Remove</T>
                  </Button>
                ) : null}
              </div>
            }
          />
        );
      })}
      <SettingsRow
        title={gt`Gemini Live API key`}
        description={geminiKeyDescription}
        control={
          <div className="flex min-w-0 max-w-80 flex-col gap-1">
            <div className="flex min-w-0 items-start gap-1.5">
              <SecretSourceInput
                aria-label={gt`Gemini Live API key`}
                aria-invalid={invalidGeminiKey}
                size="sm"
                value={geminiApiKeyIsRef ? config.geminiApiKey : geminiApiKeyDraft}
                sources={sources}
                configured={geminiApiKeySaved && !geminiApiKeyIsRef}
                disabled={!writable}
                onCommit={(next) => {
                  setGeminiApiKeyDraft("");
                  if (!writable) return;
                  const trimmed = next.trim();
                  if (!trimmed) {
                    setInvalidGeminiKey(false);
                    return;
                  }
                  if (!isValidGeminiLiveApiKey(trimmed)) {
                    setInvalidGeminiKey(true);
                    return;
                  }
                  setInvalidGeminiKey(false);
                  update({ liveKitVoice: { geminiApiKey: trimmed } });
                }}
                onSecretChange={(secret) => {
                  setInvalidGeminiKey(false);
                  setGeminiApiKeyDraft(secret ?? "");
                  if (!writable) return;
                  update({ liveKitVoice: { geminiApiKey: secret ?? "" } });
                }}
              />
              {geminiApiKeySaved ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost-destructive"
                  aria-label={gt`Remove Gemini Live API key`}
                  disabled={!writable}
                  onClick={() => {
                    setInvalidGeminiKey(false);
                    setGeminiApiKeyDraft("");
                    if (!writable) return;
                    update({ liveKitVoice: { geminiApiKey: "" } });
                  }}
                >
                  <T>Remove</T>
                </Button>
              ) : null}
            </div>
            {invalidGeminiKey ? (
              <p className="text-2xs text-destructive">
                <T>Enter a valid Gemini Live API key (AIza… or AQ.…), or link a secret source.</T>
              </p>
            ) : null}
          </div>
        }
      />
      <SettingsRow
        title={gt`Gemini Live voice`}
        description={gt`Voice used by Gemini Live for Kilne speech. Changes apply live on the next reply without reconnecting.`}
        control={
          <Select
            value={config.geminiVoice || DEFAULT_GEMINI_VOICE_VALUE}
            disabled={!writable}
            onValueChange={(value) => {
              if (!writable || value === null) return;
              const nextVoice: GeminiLiveVoiceSetting =
                value === DEFAULT_GEMINI_VOICE_VALUE
                  ? ""
                  : isValidGeminiLiveVoice(value)
                    ? value
                    : "";
              setRealtimeVoiceGeminiVoice(nextVoice);
              update({ liveKitVoice: { geminiVoice: nextVoice } });
            }}
          >
            <SelectTrigger size="sm" aria-label={gt`Gemini Live voice`} className="max-w-56">
              <SelectValue>
                {config.geminiVoice
                  ? (() => {
                      const entry = GEMINI_LIVE_VOICES.find(
                        (voice) => voice.name === config.geminiVoice,
                      );
                      return entry ? `${entry.name} · ${entry.style}` : config.geminiVoice;
                    })()
                  : gt`Default (Puck)`}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              <SelectItem value={DEFAULT_GEMINI_VOICE_VALUE}>
                <T>Default (Puck)</T>
              </SelectItem>
              {GEMINI_LIVE_VOICES.map((voice) => (
                <SelectItem key={voice.name} value={voice.name}>
                  {voice.name} · {voice.style}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
    </div>
  );
}
