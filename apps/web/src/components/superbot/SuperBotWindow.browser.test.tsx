/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { INITIAL_VOICE_CONVERSATION_STATE } from "@t3tools/client-runtime/voice-conversation";
import {
  EnvironmentId,
  IsoDateTime,
  RunId,
  type ThreadEntireTrailHandoff,
  ThreadId,
} from "@t3tools/contracts";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import {
  selectRealtimeVoiceThread,
  useOtherWindowVoiceActive,
  useVoiceConversation,
} from "../../speech/voiceConversation";
import {
  useQuietThreadProjection,
  useQuietThreadShells,
  useThreadVisibleTurnItems,
} from "../../state/entities";
import { useEnvironment, useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentThread } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { makeThreadFixture } from "../../test-fixtures";
import { SuperBotWindow } from "./SuperBotWindow";

vi.mock(import("../../state/entities"), { spy: true });
vi.mock(import("../../state/environments"), { spy: true });
vi.mock(import("../../state/threads"), { spy: true });
vi.mock(import("../../state/session"), { spy: true });
vi.mock(import("../../state/use-orchestration-command"), { spy: true });
vi.mock(import("../../speech/voiceConversation"), { spy: true });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function setup(options?: { readonly betaHandoff?: ThreadEntireTrailHandoff | null }) {
  const alpha = makeThreadFixture({
    environmentId: EnvironmentId.make("mac"),
    id: ThreadId.make("alpha"),
    title: "Alpha",
  });
  const beta = makeThreadFixture({
    environmentId: EnvironmentId.make("remote"),
    id: ThreadId.make("beta"),
    title: "Beta",
  });
  const threads = [alpha, beta].map((thread) => ({
    ...thread,
    ...(thread.id === beta.id && options?.betaHandoff !== undefined
      ? { entireTrailHandoff: options.betaHandoff }
      : { entireTrailHandoff: null }),
    latestRun: {
      runId: RunId.make(`${thread.id}-run`),
      status: "running" as const,
      startedAt: thread.updatedAt,
      completedAt: null,
    },
    runtime: {
      status: "running" as const,
      providerInstanceId: thread.providerInstanceId,
      providerName: "Codex",
      lastError: null,
      updatedAt: thread.updatedAt,
      activeRunId: RunId.make(`${thread.id}-run`),
    },
  }));
  const keyFor = (thread: Pick<typeof alpha, "environmentId" | "id">) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
  localStorage.removeItem("t3.superbot.selected");
  for (const thread of threads) localStorage.removeItem(`t3.superbot.draft.${keyFor(thread)}`);
  const emptyItems: ReturnType<typeof useThreadVisibleTurnItems> = [];
  const projections = new Map<string, ReturnType<typeof useThreadVisibleTurnItems>>();
  const listeners = new Set<() => void>();
  const send = vi.fn().mockResolvedValue({ _tag: "Success" });
  vi.mocked(useQuietThreadShells).mockReturnValue(threads as never);
  vi.mocked(useQuietThreadProjection).mockReturnValue(null);
  vi.mocked(useEnvironment).mockReturnValue(null as never);
  vi.mocked(useEnvironmentProviders).mockReturnValue(new Map());
  vi.mocked(useThreadVisibleTurnItems).mockImplementation(function useProjection(ref) {
    return useSyncExternalStore(
      (listener) => {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      () => (ref ? (projections.get(scopedThreadKey(ref)) ?? emptyItems) : emptyItems),
    );
  });
  vi.mocked(useEnvironmentThread).mockReturnValue({ status: "live" } as never);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  vi.mocked(useOrchestrationCommand).mockReturnValue(send);
  vi.mocked(useVoiceConversation).mockReturnValue(null);
  vi.mocked(useOtherWindowVoiceActive).mockReturnValue(null);
  vi.mocked(selectRealtimeVoiceThread).mockReset();
  function stream(thread: typeof alpha, text: string) {
    projections.set(keyFor(thread), [
      {
        sourceThreadId: thread.id,
        item: { id: `${thread.id}-message`, type: "assistant_message", text },
      },
    ] as never);
    for (const listener of listeners) listener();
  }
  return { alpha, beta, send, stream, keyFor };
}

it("keeps simultaneous live outputs attributed while sending only to the selected chat", async () => {
  const { alpha, beta, send, stream } = setup();
  const pending = deferred<{ _tag: "Success" }>();
  send.mockReturnValue(pending.promise);
  await using screen = await render(<SuperBotWindow />);
  await act(() => {
    stream(alpha, "Alpha first chunk");
    stream(beta, "Beta first chunk");
  });
  const alphaLog = screen.getByRole("log", { name: "Output from Alpha" });
  const betaLog = screen.getByRole("log", { name: "Output from Beta" });
  await expect.element(alphaLog).toHaveTextContent("codexAlpha first chunk");
  await expect.element(betaLog).toHaveTextContent("codexBeta first chunk");
  await act(() => stream(beta, "Beta second chunk"));
  await expect.element(betaLog).toHaveTextContent("codexBeta second chunk");
  await expect.element(alphaLog).toHaveTextContent("codexAlpha first chunk");
  await userEvent.click(screen.getByRole("button", { name: /Beta.*remote/ }));
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Agent prompt" }),
    "Check the remote build",
  );
  await userEvent.click(screen.getByRole("button", { name: "Send message", exact: true }));
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      environmentId: beta.environmentId,
      input: expect.objectContaining({
        threadId: beta.id,
        modelSelection: beta.modelSelection,
        runtimeMode: beta.runtimeMode,
        interactionMode: beta.interactionMode,
        message: expect.objectContaining({ text: "Check the remote build" }),
      }),
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await userEvent.fill(
    screen.getByRole("textbox", { name: "Agent prompt" }),
    "Alpha remains unsent",
  );
  await userEvent.click(screen.getByRole("button", { name: /Beta.*remote/ }));
  await expect
    .element(screen.getByRole("button", { name: "Send message", exact: true }))
    .toBeDisabled();
  await act(() => pending.resolve({ _tag: "Success" }));
  await expect.element(screen.getByRole("textbox", { name: "Agent prompt" })).toHaveValue("");
  await expect
    .element(screen.getByRole("button", { name: "Send message", exact: true }))
    .toBeDisabled();
  expect(send).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await expect
    .element(screen.getByRole("textbox", { name: "Agent prompt" }))
    .toHaveValue("Alpha remains unsent");
});

it("retains failed drafts separately across chat selection", async () => {
  const { alpha, beta, send, keyFor } = setup();
  const pending = deferred<{ _tag: "Failure" }>();
  send.mockReturnValue(pending.promise);
  await using screen = await render(<SuperBotWindow />);
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await userEvent.fill(screen.getByRole("textbox", { name: "Agent prompt" }), "Keep this draft");
  await userEvent.click(screen.getByRole("button", { name: "Send message", exact: true }));
  await userEvent.click(screen.getByRole("button", { name: /Beta.*remote/ }));
  await act(() => pending.resolve({ _tag: "Failure" }));
  await userEvent.fill(screen.getByRole("textbox", { name: "Agent prompt" }), "Beta draft");
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await expect
    .element(screen.getByRole("textbox", { name: "Agent prompt" }))
    .toHaveValue("Keep this draft");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("Message was not accepted. Your draft is preserved.");
  expect(localStorage.getItem(`t3.superbot.draft.${keyFor(alpha)}`)).toBe("Keep this draft");
  expect(localStorage.getItem(`t3.superbot.draft.${keyFor(beta)}`)).toBe("Beta draft");
  expect(send).toHaveBeenCalledTimes(1);
});

it("switches live voice to the selected chat only within its environment", async () => {
  const { alpha } = setup();
  vi.mocked(useVoiceConversation).mockReturnValue({
    ...INITIAL_VOICE_CONVERSATION_STATE,
    phase: "live",
    environmentId: alpha.environmentId,
    acknowledged: false,
    realtimeTarget: { threadId: ThreadId.make("other-mac-chat"), title: "Other mac chat" },
  });
  await using screen = await render(<SuperBotWindow />);
  await userEvent.click(screen.getByRole("button", { name: /Beta.*remote/ }));
  await expect
    .element(screen.getByText("Voice is running on mac. End it there to talk with this chat."))
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Use this chat for voice" }).query()).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await userEvent.click(screen.getByRole("button", { name: "Use this chat for voice" }));
  expect(selectRealtimeVoiceThread).toHaveBeenCalledTimes(1);
  expect(selectRealtimeVoiceThread).toHaveBeenCalledWith(alpha.id, alpha.modelSelection);
});

it("blocks starting a second voice session when another window already holds voice", async () => {
  const { alpha } = setup();
  vi.mocked(useOtherWindowVoiceActive).mockReturnValue({
    ownerId: "main-window",
    environmentId: alpha.environmentId,
    targetTitle: "Main dock chat",
  });
  await using screen = await render(<SuperBotWindow />);
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await expect
    .element(
      screen.getByText(
        "Voice is active in another window (Main dock chat). End it there to talk with this chat.",
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Talk" }).query()).toBeNull();
});

it("renders runtime status cards with immediate fresh check verification and shows Entire Trail handoff row only when persisted", async () => {
  const persistedHandoff: ThreadEntireTrailHandoff = {
    status: "verified",
    branch: "t3/superbot",
    commit: "0123456789abcdef",
    trailId: "trail-9",
    trailNumber: 9,
    updatedAt: IsoDateTime.make("2026-11-26T20:00:00.000Z"),
  };
  const { alpha } = setup({ betaHandoff: persistedHandoff });
  vi.mocked(useEnvironment).mockReturnValue({
    connection: { phase: "connected", error: null, traceId: null },
  } as never);
  vi.mocked(useEnvironmentProviders).mockReturnValue(
    new Map([
      [
        alpha.environmentId,
        [
          {
            instanceId: alpha.providerInstanceId,
            driver: "codex",
            displayName: "Codex",
            enabled: true,
            installed: true,
            status: "ready",
            auth: { status: "authenticated" },
            checkedAt: new Date(Date.now() - 100).toISOString(),
            version: "1.0.0",
            models: [],
          },
        ],
      ],
    ]) as never,
  );
  vi.mocked(useQuietThreadProjection).mockReturnValue({
    projection: {
      runs: [{ id: RunId.make("alpha-run"), providerInstanceId: alpha.providerInstanceId }],
    },
  } as never);

  await using screen = await render(<SuperBotWindow />);

  // Alpha has no persisted entireTrailHandoff and a just-completed provider check:
  // all 4 status cards appear, Current activity is immediately Verified (not future-dated), and no handoff row renders.
  await userEvent.click(screen.getByRole("button", { name: /Alpha.*mac/ }));
  await expect.element(screen.getByRole("article", { name: "Kilne Harness" })).toBeVisible();
  await expect.element(screen.getByRole("article", { name: "Last execution" })).toBeVisible();
  const currentCard = screen.getByRole("article", { name: "Current activity" });
  await expect.element(currentCard).toBeVisible();
  await expect.element(currentCard.getByText("Verified")).toBeVisible();
  const alphaEntireCard = screen.getByRole("article", { name: "Entire trail" });
  await expect.element(alphaEntireCard).toBeVisible();
  expect(screen.getByText("Handed off to Entire Trail #9").query()).toBeNull();

  // Beta has a persisted entireTrailHandoff: real label renders inside the Entire trail card.
  await userEvent.click(screen.getByRole("button", { name: /Beta.*remote/ }));
  const betaEntireCard = screen.getByRole("article", { name: "Entire trail" });
  await expect.element(betaEntireCard.getByText("Handed off to Entire Trail #9")).toBeVisible();
});
