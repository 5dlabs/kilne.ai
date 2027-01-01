/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import { INITIAL_VOICE_CONVERSATION_STATE } from "@t3tools/client-runtime/voice-conversation";
import { DEFAULT_SERVER_SETTINGS, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import {
  useClientSettings,
  useEnvironmentSettings,
  useUpdateEnvironmentSettings,
} from "../../hooks/useSettings";
import {
  getVoiceConversationSnapshot,
  selectRealtimeVoiceThread,
  startVoiceConversation,
  stopVoiceConversation,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import {
  grantVoiceConversation,
  revokeVoiceConversation,
} from "../../speech/voiceConversationConsent";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { useVisibleThreadShells } from "../../state/entities";
import {
  getSuperbotSurfaceSnapshot,
  registerPopoutHostController,
  resetSuperbotSurfaceStoreForTests,
} from "../superbot/superbotSurfaceStore";
import {
  getSelectedSuperbotTask,
  resetSuperbotTaskContextForTests,
} from "../superbot/superbotTaskContext";
import { resetProvisionedSuperbotThreadsForTests } from "../superbot/useSuperbotThread";
import { ComposerVoiceConversationButton } from "./ComposerVoiceConversationButton";

vi.mock(import("@effect/atom-react"), { spy: true });
vi.mock(import("../../hooks/useSettings"), { spy: true });
vi.mock(import("../../state/session"), { spy: true });
vi.mock(import("../../speech/voiceConversation"), { spy: true });
vi.mock(import("../../state/entities"), { spy: true });

const environmentId = EnvironmentId.make("voice-env");
const superbotThreadId = ThreadId.make("thread:superbot-durable");
const ready = {
  ...DEFAULT_SERVER_SETTINGS,
  elevenLabs: {
    ...DEFAULT_SERVER_SETTINGS.elevenLabs,
    enabled: true,
    apiKey: "saved",
    voiceId: "VoiceFixture01",
  },
  superbotThreadId,
  voiceRouterThreadId: ThreadId.make("voice-router"),
};

function setup(options: {
  readonly settings?: typeof DEFAULT_SERVER_SETTINGS;
  readonly supported?: boolean;
  readonly consented?: boolean;
  readonly realtime?: boolean;
  readonly namedTalk?: boolean;
  readonly phase?: "connecting" | "live";
  readonly activeTarget?: ThreadId;
}) {
  revokeVoiceConversation();
  resetProvisionedSuperbotThreadsForTests();
  resetSuperbotTaskContextForTests();
  resetSuperbotSurfaceStoreForTests();
  vi.mocked(useVisibleThreadShells).mockReturnValue([]);
  window.localStorage.removeItem(`t3:superbot-thread-id:v1:${environmentId}`);
  if (options.consented ?? true) grantVoiceConversation(environmentId);
  const settings = options.settings ?? ready;
  const config = {
    environment: {
      capabilities: {
        voiceConversation: options.supported ?? true,
        voiceRealtime: options.realtime ?? false,
        voiceNamedTalk: options.namedTalk ?? false,
      },
    },
  };
  vi.mocked(useAtomValue).mockImplementation(((
    _atom: unknown,
    select?: (value: unknown) => unknown,
  ) => (select ? select(config) : config)) as never);
  vi.mocked(useEnvironmentSettings).mockImplementation(((
    _id: unknown,
    select: (value: unknown) => unknown,
  ) => select(settings)) as never);
  vi.mocked(useClientSettings).mockReturnValue({ voiceMicrophone: "" } as never);
  vi.mocked(useUpdateEnvironmentSettings).mockReturnValue(vi.fn(async () => undefined) as never);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(usePreparedConnection).mockReturnValue(Option.some({ environmentId }) as never);
  vi.mocked(startVoiceConversation).mockReset();
  vi.mocked(startVoiceConversation).mockResolvedValue(undefined);
  vi.mocked(stopVoiceConversation).mockReset();
  vi.mocked(stopVoiceConversation).mockReturnValue(undefined);
  vi.mocked(selectRealtimeVoiceThread).mockReset();
  vi.mocked(selectRealtimeVoiceThread).mockReturnValue(undefined);
  const snapshot = options.phase
    ? {
        ...INITIAL_VOICE_CONVERSATION_STATE,
        phase: options.phase,
        environmentId,
        acknowledged: false,
        ...(options.activeTarget
          ? {
              realtimeTarget: { threadId: options.activeTarget, title: "Superbot" },
            }
          : {}),
      }
    : null;
  vi.mocked(useVoiceConversation).mockReturnValue(snapshot);
  vi.mocked(getVoiceConversationSnapshot).mockReturnValue(snapshot);
}

it("renders the 01 Open glyph, starts Talk and opens Superbot in one tap without a secondary pop-out control, and shows nothing where unsupported", async () => {
  setup({});
  const openOrFocus = vi.fn();
  const focus = vi.fn();
  registerPopoutHostController({ openOrFocus, focus });

  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
  );
  const button = screen.getByRole("button", { name: "Talk" });
  await expect.element(button).toHaveAttribute("aria-pressed", "false");
  expect(screen.container.querySelector('[data-glyph="superbot-01-open"]')).not.toBeNull();
  expect(screen.container.querySelector(".lucide-audio-lines")).toBeNull();
  expect(screen.getByRole("button", { name: "Pop out Voice Assistant" }).query()).toBeNull();

  await userEvent.click(button);
  const grant = JSON.parse(window.localStorage.getItem("t3code:voice-conversation-grant:v1")!);
  expect(startVoiceConversation).toHaveBeenCalledTimes(1);
  expect(startVoiceConversation).toHaveBeenCalledWith(
    expect.objectContaining({ environmentId, grantId: grant.id }),
  );
  expect(getSuperbotSurfaceSnapshot().surface).toBe("popout");
  expect(openOrFocus).toHaveBeenCalledTimes(1);

  setup({ supported: false });
  await screen.rerender(<ComposerVoiceConversationButton environmentId={environmentId} />);
  expect(screen.getByRole("button").query()).toBeNull();
});

it("joins and focuses Superbot without stopping or duplicating when tapped while connecting or live", async () => {
  setup({ phase: "live" });
  const openOrFocus = vi.fn();
  const focus = vi.fn();
  registerPopoutHostController({ openOrFocus, focus });

  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
  );
  const button = screen.getByRole("button", { name: "Open Kilne" });
  await expect.element(button).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Pop out Voice Assistant" }).query()).toBeNull();

  // First click while docked opens the existing session's Superbot orb view.
  await userEvent.click(button);
  expect(getSuperbotSurfaceSnapshot().surface).toBe("popout");
  expect(openOrFocus).toHaveBeenCalledTimes(1);
  expect(stopVoiceConversation).not.toHaveBeenCalled();
  expect(startVoiceConversation).not.toHaveBeenCalled();

  // Second click while already popped out focuses without opening a duplicate or stopping.
  await userEvent.click(button);
  expect(getSuperbotSurfaceSnapshot().popOutCount).toBe(1);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(stopVoiceConversation).not.toHaveBeenCalled();
  expect(startVoiceConversation).not.toHaveBeenCalled();
});

it("prevents duplicate sessions on rapid double-tap while startup is in flight", async () => {
  setup({ realtime: true, namedTalk: true });
  let resolveStart!: () => void;
  vi.mocked(startVoiceConversation).mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        resolveStart = resolve;
      }),
  );
  const openOrFocus = vi.fn();
  const focus = vi.fn();
  registerPopoutHostController({ openOrFocus, focus });

  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
  );
  const button = screen.getByRole("button", { name: "Talk" });
  await userEvent.click(button);
  await userEvent.click(button);

  expect(startVoiceConversation).toHaveBeenCalledTimes(1);
  expect(stopVoiceConversation).not.toHaveBeenCalled();
  expect(openOrFocus).toHaveBeenCalledTimes(1);
  expect(focus).toHaveBeenCalledTimes(1);
  expect(getSuperbotSurfaceSnapshot().popOutCount).toBe(1);

  resolveStart();
});

it.each([
  ["consent is missing", { consented: false }],
  ["no voice thread is chosen", { settings: { ...ready, voiceRouterThreadId: null } }],
])("opens setup instead of starting when %s", async (_name, options) => {
  setup(options);
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} />,
    { router: "/threads/1" },
  );
  await userEvent.click(screen.getByRole("button", { name: "Set up voice conversation" }));
  expect(startVoiceConversation).not.toHaveBeenCalled();
  expect(getSuperbotSurfaceSnapshot().surface).toBe("docked");
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/settings/voice",
      hash: "voice-conversation-section",
    }),
  );
  // Clicking never grants consent on the user's behalf.
  if ("consented" in options)
    expect(window.localStorage.getItem("t3code:voice-conversation-grant:v1")).toBeNull();
});

it("binds regular-thread Talk to the durable Super Thread instead of the open task thread", async () => {
  setup({ realtime: true });
  const regularTaskThreadId = ThreadId.make("private-expo-mobile-superbot");
  await using screen = await render(
    <ComposerVoiceConversationButton
      environmentId={environmentId}
      threadId={regularTaskThreadId}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Start ElevenLabs Realtime in this thread" }).query(),
  ).toBeNull();
  const button = screen.getByRole("button", { name: "Talk" });
  await userEvent.click(button);
  expect(startVoiceConversation).toHaveBeenLastCalledWith(
    expect.objectContaining({ realtimeThreadId: superbotThreadId }),
  );
  expect(startVoiceConversation).not.toHaveBeenLastCalledWith(
    expect.objectContaining({ realtimeThreadId: regularTaskThreadId }),
  );
});

it("allows named Talk from a regular task without ElevenLabs credentials and provisions a durable Super Thread instead of binding the regular task", async () => {
  setup({
    realtime: true,
    namedTalk: true,
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      elevenLabs: {
        ...DEFAULT_SERVER_SETTINGS.elevenLabs,
        apiKey: "",
        voiceId: "",
        zeroRetention: true,
        serverLocation: "eu",
      },
      superbotThreadId: null,
      voiceRouterThreadId: null,
    },
  });
  const regularTaskThreadId = ThreadId.make("private-expo-mobile-superbot");
  await using screen = await render(
    <ComposerVoiceConversationButton
      environmentId={environmentId}
      threadId={regularTaskThreadId}
    />,
  );
  const button = screen.getByRole("button", { name: "Talk" });
  await userEvent.click(button);
  const call = vi.mocked(startVoiceConversation).mock.lastCall?.[0];
  expect(call).toMatchObject({
    requireNamedAgent: true,
    ensureRealtimeThread: expect.any(Function),
  });
  expect(call?.realtimeThreadId).toBeTruthy();
  expect(call?.realtimeThreadId).not.toBe(regularTaskThreadId);
});

it("never exposes regular-thread voice rebinding when switching tasks while Talk is live", async () => {
  const nextTask = ThreadId.make("private-expo-mobile-superbot");
  setup({ realtime: true, phase: "live", activeTarget: superbotThreadId });
  await using screen = await render(
    <ComposerVoiceConversationButton environmentId={environmentId} threadId={superbotThreadId} />,
  );
  expect(screen.getByRole("button", { name: "Use this chat for voice" }).query()).toBeNull();
  await screen.rerender(
    <ComposerVoiceConversationButton environmentId={environmentId} threadId={nextTask} />,
  );
  expect(screen.getByRole("button", { name: "Use this chat for voice" }).query()).toBeNull();
  expect(selectRealtimeVoiceThread).not.toHaveBeenCalled();
});

it("selects an eligible regular task thread as Superbot context without making it the voice sink", async () => {
  setup({ realtime: true, namedTalk: true });
  const regularTaskThreadId = ThreadId.make("thread:regular-task-context");
  vi.mocked(useVisibleThreadShells).mockReturnValue([
    {
      environmentId,
      id: regularTaskThreadId,
      title: "Fix mobile sync",
      updatedAt: "2026-11-28T00:00:00.000Z",
      archivedAt: null,
      lineage: {},
      runtime: { status: "idle" },
      latestRun: null,
    } as never,
    {
      environmentId,
      id: superbotThreadId,
      title: "Superbot",
      updatedAt: "2026-11-28T00:00:00.000Z",
      archivedAt: null,
      lineage: {},
      runtime: { status: "idle" },
      latestRun: null,
    } as never,
  ]);
  await using screen = await render(
    <ComposerVoiceConversationButton
      environmentId={environmentId}
      threadId={regularTaskThreadId}
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Talk" }));
  expect(startVoiceConversation).toHaveBeenLastCalledWith(
    expect.objectContaining({ realtimeThreadId: superbotThreadId }),
  );
  expect(getSelectedSuperbotTask()).toEqual({
    environmentId,
    threadId: regularTaskThreadId,
    title: "Fix mobile sync",
  });
});
