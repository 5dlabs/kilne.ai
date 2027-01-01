/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SecretProviderId } from "@t3tools/contracts/secretReference";
import { SecretProviderKind } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import {
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import { startVoiceConversation, useVoiceConversation } from "../../speech/voiceConversation";
import { revokeVoiceConversation } from "../../speech/voiceConversationConsent";
import { useVisibleThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { useSecretSources } from "./SecretSourceInput";
import { VoiceConversationSettings } from "./VoiceConversationSettings";

vi.mock(import("../../hooks/useSettings"), { spy: true });
vi.mock(import("../../state/entities"), { spy: true });
vi.mock(import("../../state/environments"), { spy: true });
vi.mock(import("../../state/session"), { spy: true });
vi.mock(import("../../speech/voiceConversation"), { spy: true });
vi.mock("./MemorySettings", () => ({ MemorySettings: () => null }));
vi.mock(import("./SecretSourceInput"), { spy: true });

const environmentId = EnvironmentId.make("voice-env");
const router = ThreadId.make("voice-router");
const worker = ThreadId.make("worker");

function setup(
  settings: Partial<typeof DEFAULT_SERVER_SETTINGS>,
  liveKitVoiceSettings = true,
  liveKitVoiceRuntime = false,
  voiceNamedTalk = false,
) {
  revokeVoiceConversation();
  vi.mocked(useSecretSources).mockReturnValue([]);
  vi.mocked(useVoiceConversation).mockReturnValue(null);
  const save = vi.fn();
  const server = { ...DEFAULT_SERVER_SETTINGS, ...settings };
  vi.mocked(useEnvironments).mockReturnValue({
    environments: [
      {
        environmentId,
        label: "Studio Mac",
        serverConfig: {
          environment: {
            capabilities: {
              voiceConversation: true,
              liveKitVoiceSettings,
              liveKitVoiceRuntime,
              voiceNamedTalk,
            },
          },
        },
      },
    ],
  } as never);
  vi.mocked(useEnvironmentSettings).mockImplementation(((
    _id: unknown,
    select: (s: unknown) => unknown,
  ) => select(server)) as never);
  vi.mocked(useUpdateEnvironmentSettings).mockReturnValue(save as never);
  vi.mocked(useClientSettings).mockReturnValue({ voiceMicrophone: "" } as never);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(usePreparedConnection).mockReturnValue(Option.some({ environmentId }) as never);
  vi.mocked(useVisibleThreadShells).mockReturnValue([
    { environmentId, id: router, title: "Voice" },
    { environmentId, id: worker, title: "Auth fix" },
  ] as never);
  vi.mocked(startVoiceConversation).mockResolvedValue(undefined);
  return { save };
}

// The harness lays the switch out with no size, so it is pressed from the keyboard instead.
const toggleConsent = async (screen: {
  getByRole: Awaited<ReturnType<typeof render>>["getByRole"];
}) => {
  (
    screen
      .getByRole("switch", { name: "Allow voice conversations on this device" })
      .element() as HTMLElement
  ).focus();
  await userEvent.keyboard(" ");
};

it("starts only after this device consents, bound to that act of consent", async () => {
  setup({
    elevenLabs: {
      ...DEFAULT_SERVER_SETTINGS.elevenLabs,
      enabled: true,
      apiKey: "saved",
      voiceId: "VoiceFixture01",
    },
    voiceRouterThreadId: router,
  });
  await using screen = await render(<VoiceConversationSettings />);
  const start = screen.getByRole("button", { name: "Start" });
  await expect.element(start).toBeDisabled();
  await expect.element(screen.getByText("Allow voice conversations on this device.")).toBeVisible();

  await toggleConsent(screen);
  await expect.element(start).toBeEnabled();
  await userEvent.click(start);
  const grant = JSON.parse(window.localStorage.getItem("t3code:voice-conversation-grant:v1")!);
  expect(grant.destination).toEqual({ kind: "elevenlabs", environmentId });
  expect(startVoiceConversation).toHaveBeenCalledWith(
    expect.objectContaining({ environmentId, grantId: grant.id }),
  );

  // Turning consent off is the way back: the grant is gone and Start is blocked again.
  await toggleConsent(screen);
  expect(window.localStorage.getItem("t3code:voice-conversation-grant:v1")).toBeNull();
  await expect.element(start).toBeDisabled();
});

it("names the first missing piece, and lets a key and a watched thread be removed", async () => {
  const { save } = setup({
    elevenLabs: { ...DEFAULT_SERVER_SETTINGS.elevenLabs, enabled: true, apiKey: "saved" },
    voiceWatchedThreadIds: [worker],
  });
  await using screen = await render(<VoiceConversationSettings />);
  await expect.element(screen.getByText("Enter an ElevenLabs voice.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Stop watching this thread" }));
  expect(save).toHaveBeenLastCalledWith({ voiceWatchedThreadIds: [] });
  await userEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(save).toHaveBeenLastCalledWith({ elevenLabs: { apiKey: "" } });
});

it("saves LiveKit credentials and optional secret references from Voice settings without connecting", async () => {
  const { save } = setup({});
  const provider = SecretProviderId.make("fixture");
  vi.mocked(useSecretSources).mockReturnValue([
    { id: provider, kind: SecretProviderKind.make("one_password"), label: "Fixture 1Password" },
  ]);
  await using screen = await render(<VoiceConversationSettings />);
  await expect.element(screen.getByText("Configuration · Not configured")).toBeVisible();
  await expect.element(screen.getByText("Connection · Runtime not ready")).toBeVisible();
  const url = screen.getByRole("textbox", { name: "LiveKit project URL" });
  await userEvent.fill(url, "wss://wrong.example");
  await userEvent.keyboard("{Enter}");
  await expect.element(url).toHaveAttribute("aria-invalid", "true");
  expect(save).not.toHaveBeenCalled();
  await userEvent.fill(url, "wss://cto-fixture.livekit.cloud/");
  await userEvent.keyboard("{Enter}");
  expect(save).toHaveBeenLastCalledWith({
    liveKitVoice: { projectUrl: "wss://cto-fixture.livekit.cloud" },
  });

  for (const [label, field] of [
    ["LiveKit API key", "apiKey"],
    ["LiveKit API secret", "apiSecret"],
  ] as const) {
    await userEvent.click(screen.getByRole("combobox", { name: `${label} source` }));
    await userEvent.click(screen.getByRole("option", { name: "Fixture 1Password" }));
    const input = screen.getByRole("textbox", { name: `${label} reference` });
    const calls = save.mock.calls.length;
    await userEvent.fill(input, "synthetic-inline-value");
    await userEvent.keyboard("{Enter}");
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
    expect(save).toHaveBeenCalledTimes(calls);
    const reference = `op://Fixture/LiveKit/${field}`;
    await userEvent.fill(input, reference);
    await userEvent.keyboard("{Enter}");
    expect(save).toHaveBeenLastCalledWith({ liveKitVoice: { [field]: { provider, reference } } });
  }
  expect(startVoiceConversation).not.toHaveBeenCalled();
});

it("shows saved LiveKit config separately from runtime readiness", async () => {
  const provider = SecretProviderId.make("fixture");
  setup({
    liveKitVoice: {
      ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
      enabled: true,
      projectUrl: "wss://cto-fixture.livekit.cloud",
      apiKey: { provider, reference: "op://Fixture/LiveKit/apiKey" },
      apiSecret: { provider, reference: "op://Fixture/LiveKit/apiSecret" },
      geminiApiKey: "",
    },
  });
  await using screen = await render(<VoiceConversationSettings />);
  await expect.element(screen.getByText("Configuration · Configured")).toBeVisible();
  await expect.element(screen.getByText("Connection · Runtime not ready")).toBeVisible();
  expect(screen.getByText("Connection · Connected").query()).toBeNull();
});

it("shows Idle when unconfigured or opted out, Ready after provider opt-in, and Connected only while live", async () => {
  const provider = SecretProviderId.make("fixture");
  setup({}, true, true);
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByText("Configuration · Not configured")).toBeVisible();
    await expect.element(screen.getByText("Connection · Idle")).toBeVisible();
  }

  setup(
    {
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        enabled: false,
        projectUrl: "wss://cto-fixture.livekit.cloud",
        apiKey: "saved-redacted-marker",
        apiSecret: "saved-redacted-marker",
        geminiApiKey: "",
      },
    },
    true,
    true,
  );
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByText("Configuration · Configured")).toBeVisible();
    await expect.element(screen.getByText("Connection · Idle")).toBeVisible();
  }

  setup(
    {
      elevenLabs: { ...DEFAULT_SERVER_SETTINGS.elevenLabs, enabled: true },
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        projectUrl: "wss://cto-fixture.livekit.cloud",
        apiKey: { provider, reference: "op://Fixture/LiveKit/apiKey" },
        apiSecret: { provider, reference: "op://Fixture/LiveKit/apiSecret" },
      },
    },
    true,
    true,
  );
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByText("Configuration · Configured")).toBeVisible();
    await expect.element(screen.getByText("Connection · Ready")).toBeVisible();
  }

  vi.mocked(useVoiceConversation).mockReturnValue({
    environmentId,
    phase: "live",
    realtimeTransport: "livekit",
    acknowledged: false,
    userSpeaking: false,
    speaking: null,
    heard: "",
    heardFinal: false,
    quiet: false,
    queued: 0,
    error: null,
  } as never);
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByText("Connection · Connected")).toBeVisible();
  }
});

it("blocks LiveKit saves against a settings server that has not been reloaded", async () => {
  const { save } = setup({}, false);
  await using screen = await render(<VoiceConversationSettings />);
  await expect.element(screen.getByRole("textbox", { name: "LiveKit project URL" })).toBeDisabled();
  await expect
    .element(screen.getByText("Relaunch Kilne Dev to load the settings server before saving."))
    .toBeVisible();
  expect(save).not.toHaveBeenCalled();
});

it("shows named Gemini Live worker diagnostics and requires Gemini Live API key when voiceNamedTalk is enabled", async () => {
  const provider = SecretProviderId.make("fixture");
  setup(
    {
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        enabled: true,
        projectUrl: "wss://cto-fixture.livekit.cloud",
        apiKey: { provider, reference: "op://Fixture/LiveKit/apiKey" },
        apiSecret: { provider, reference: "op://Fixture/LiveKit/apiSecret" },
        geminiApiKey: "",
      },
    },
    true,
    true,
    true,
  );
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByText("Configuration · Not configured")).toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Named LiveKit Talk requires a Gemini Live API key in Settings → Voice. Fallback to ElevenLabs, Chirp, or fixtures is disabled.",
        ),
      )
      .toBeVisible();
  }

  setup(
    {
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        enabled: true,
        projectUrl: "wss://cto-fixture.livekit.cloud",
        apiKey: { provider, reference: "op://Fixture/LiveKit/apiKey" },
        apiSecret: { provider, reference: "op://Fixture/LiveKit/apiSecret" },
        geminiApiKey: "saved-redacted-marker",
      },
    },
    true,
    true,
    true,
  );
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByText("Configuration · Configured")).toBeVisible();
    await expect
      .element(
        screen.getByText(
          "Named LiveKit Talk (t3-superbot-local · Gemini Live) is enabled for this Dev environment. Fallback to ElevenLabs, Chirp, or fixtures is disabled.",
        ),
      )
      .toBeVisible();
  }

  vi.mocked(useVoiceConversation).mockReturnValue({
    environmentId,
    phase: "live",
    realtimeTransport: "livekit",
    realtimeDiagnostic: {
      attemptId: "attempt-gemini",
      effectiveTransport: "livekit",
      routeConfirmed: true,
      namedAgent: true,
      namedSpeechMode: "gemini-live",
    },
    acknowledged: false,
    userSpeaking: false,
    speaking: null,
    heard: "",
    heardFinal: false,
    quiet: false,
    queued: 0,
    error: null,
  } as never);
  {
    await using screen = await render(<VoiceConversationSettings />);
    await expect
      .element(screen.getByText("Connection · Connected (t3-superbot-local · Gemini Live)"))
      .toBeVisible();
    await expect
      .element(screen.getByText("Connected to t3-superbot-local (Gemini Live) over LiveKit."))
      .toBeVisible();
  }
});

it("saves, rotates, removes, and validates the write-only Gemini Live API key with optional 1Password reference and scope gating", async () => {
  const provider = SecretProviderId.make("fixture");
  const validKeyV1 = `AIza${"k".repeat(35)}`;
  const validKeyV2 = `AQ.Ab8RN6${"q".repeat(44)}`;

  // 1. Fresh entry: write-only password field rejects invalid input without saving, accepts valid AIza key.
  {
    const { save } = setup({});
    vi.mocked(useSecretSources).mockReturnValue([
      { id: provider, kind: SecretProviderKind.make("one_password"), label: "Fixture 1Password" },
    ]);
    await using screen = await render(<VoiceConversationSettings />);
    const input = screen.getByLabelText("Gemini Live API key");
    await expect.element(input).toHaveAttribute("type", "text");
    await userEvent.fill(input, "not-a-valid-key");
    await userEvent.keyboard("{Enter}");
    await expect.element(input).toHaveAttribute("aria-invalid", "true");
    expect(save).not.toHaveBeenCalled();

    await userEvent.fill(input, validKeyV1);
    await userEvent.keyboard("{Enter}");
    expect(save).toHaveBeenLastCalledWith({ liveKitVoice: { geminiApiKey: validKeyV1 } });

    // Optional 1Password reference still works when explicitly chosen.
    await userEvent.click(screen.getByRole("combobox", { name: "Gemini Live API key source" }));
    await userEvent.click(screen.getByRole("option", { name: "Fixture 1Password" }));
    const refInput = screen.getByRole("textbox", { name: "Gemini Live API key reference" });
    await userEvent.fill(refInput, "op://Fixture/Gemini/api_key");
    await userEvent.keyboard("{Enter}");
    expect(save).toHaveBeenLastCalledWith({
      liveKitVoice: { geminiApiKey: { provider, reference: "op://Fixture/Gemini/api_key" } },
    });
  }

  // 2. Stored key: never displays raw secret, supports rotation and removal.
  {
    const { save } = setup({
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        geminiApiKey: "••••••",
      },
    });
    await using screen = await render(<VoiceConversationSettings />);
    const input = screen.getByLabelText("Gemini Live API key");
    await expect.element(input).toHaveValue("");
    await expect.element(input).toHaveAttribute("placeholder", "Saved, type to replace");
    await expect
      .element(
        screen.getByText(
          "Saved in Kilne secure storage on this environment and never shown again. Enter a new key to rotate, or remove it.",
        ),
      )
      .toBeVisible();

    await userEvent.fill(input, validKeyV2);
    await userEvent.keyboard("{Enter}");
    expect(save).toHaveBeenLastCalledWith({ liveKitVoice: { geminiApiKey: validKeyV2 } });

    await userEvent.click(screen.getByRole("button", { name: "Remove Gemini Live API key" }));
    expect(save).toHaveBeenLastCalledWith({ liveKitVoice: { geminiApiKey: "" } });
  }

  // 3. Unauthorized client (missing AuthSettingsWriteScope): input and Remove are disabled.
  {
    const { save } = setup({
      liveKitVoice: {
        ...DEFAULT_SERVER_SETTINGS.liveKitVoice,
        geminiApiKey: "••••••",
      },
    });
    vi.mocked(useEnvironmentScope).mockReturnValue(false);
    await using screen = await render(<VoiceConversationSettings />);
    await expect.element(screen.getByLabelText("Gemini Live API key")).toBeDisabled();
    await expect
      .element(screen.getByRole("button", { name: "Remove Gemini Live API key" }))
      .toBeDisabled();
    expect(save).not.toHaveBeenCalled();
  }
});
