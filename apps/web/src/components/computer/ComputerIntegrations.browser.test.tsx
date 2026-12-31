import "~/index.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import type { RightPanelSurface } from "~/rightPanelStore";
import { render } from "../../../test/render";
import {
  RightPanelTabs,
  surfaceShortcutActionForKey,
  type RightPanelTabsProps,
} from "../RightPanelTabs";
import { createMotionValue } from "../superbot/beui/lib/motion";
import { SuperbotApprovedSession } from "../superbot/SuperbotApprovedSession";
import type {
  SuperbotApprovedConversationItem,
  SuperbotProjectScopeSummary,
} from "../superbot/superbotApprovedFlowProjection";

const ENV_ID = EnvironmentId.make("env:computer-integrations");
const PROJECT_ID = ProjectId.make("project:t3code");
const CONVERSATION_THREAD_ID = ThreadId.make("thread:superbot-main");

const SAMPLE_CONVERSATION: ReadonlyArray<SuperbotApprovedConversationItem> = [
  {
    id: "msg-1",
    speakerKind: "human",
    speakerLabel: "You",
    originThreadId: CONVERSATION_THREAD_ID,
    text: "Keep watching the Omarchy desktop while I check the tests.",
    status: "final",
    timestampLabel: "10:15 AM",
  },
  {
    id: "msg-2",
    speakerKind: "superbot",
    speakerLabel: "Superbot",
    originThreadId: CONVERSATION_THREAD_ID,
    text: "On it. Open the Computer pane whenever you want to take over.",
    status: "final",
    timestampLabel: "10:15 AM",
  },
];

const SAMPLE_PROJECT_SCOPE: SuperbotProjectScopeSummary = {
  activeProjectId: PROJECT_ID,
  activeProjectName: "t3code",
  projects: [{ id: PROJECT_ID, name: "t3code" }],
  scopedThreads: [],
  runningCount: 0,
  runningLabel: "0 threads running",
};

function SuperbotComputerHarness(props: {
  readonly onToggleComputerSpy?: () => void;
  readonly onComputerLayoutChangeSpy?: (layout: "split" | "focus") => void;
}) {
  const [activity] = useState(() => createMotionValue(0));
  const [computerOpen, setComputerOpen] = useState(false);
  const [computerLayout, setComputerLayout] = useState<"split" | "focus">("split");
  const noop = () => {};

  const handleToggleComputer = () => {
    setComputerOpen((prev) => !prev);
    props.onToggleComputerSpy?.();
  };

  const handleComputerLayoutChange = (next: "split" | "focus") => {
    setComputerLayout(next);
    props.onComputerLayoutChangeSpy?.(next);
  };

  return (
    <SuperbotApprovedSession
      status="listening"
      appearance="orb"
      activity={activity}
      micMuted={false}
      speakerMuted={false}
      conversationItems={SAMPLE_CONVERSATION}
      conversationScopeKey="superbot-computer-test"
      conversationThreadId={CONVERSATION_THREAD_ID}
      projectScope={SAMPLE_PROJECT_SCOPE}
      selectedTask={null}
      selectedTaskLoading={false}
      threadUpdateTiles={[]}
      harnessOptions={[]}
      selectedHarnessKey={null}
      canOperateHarness={false}
      showVoiceSelector={false}
      effectiveGeminiVoice=""
      canChangeVoice={false}
      textInputDisabled={false}
      onAppearanceChange={noop}
      onProjectScopeChange={noop}
      onSelectTask={noop}
      onHarnessChange={noop}
      onVoiceChange={noop}
      onStartTalk={noop}
      onEndTalk={noop}
      onMicMutedChange={noop}
      onSpeakerMutedChange={noop}
      onInterrupt={noop}
      onDockBack={noop}
      onSendText={async () => {}}
      fileStagingLimit={null}
      indirectUploadRoute={null}
      allowAttachments={false}
      computerOpen={computerOpen}
      computerLayout={computerLayout}
      onToggleComputer={handleToggleComputer}
      onComputerLayoutChange={handleComputerLayoutChange}
      computerPane={
        <div data-testid="superbot-test-computer-pane" className="flex flex-1 flex-col p-3">
          <span>Omarchy Space Test Pane</span>
          <button
            type="button"
            data-testid="switch-to-focus-layout"
            onClick={() => handleComputerLayoutChange("focus")}
          >
            Focus computer
          </button>
        </div>
      }
    />
  );
}

function makeRightPanelProps(overrides: Partial<RightPanelTabsProps> = {}): RightPanelTabsProps {
  const noop = () => {};
  return {
    mode: "inline",
    onCloseSelectedSurfaces: noop,
    keybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    }),
    surfaces: [],
    environmentId: ENV_ID,
    activeSurfaceId: null,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddTerminal: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    onAddDevice: noop,
    onAddComputer: noop,
    browserAvailable: false,
    terminalAvailable: true,
    diffAvailable: true,
    filesAvailable: true,
    pullRequestAvailable: false,
    pullRequestsAvailable: false,
    deviceAvailable: false,
    computerAvailable: false,
    children: null,
    ...overrides,
  };
}

describe("SuperbotApprovedSession Computer toggle wiring", () => {
  it("toggles the computer pane and switches split/focus layout without losing chat, composer draft, or audio controls", async () => {
    const onToggleComputerSpy = vi.fn();
    const onComputerLayoutChangeSpy = vi.fn();

    const container = document.createElement("div");
    container.style.cssText = "width: 1000px; height: 700px; display: flex;";

    await using screen = await render(
      <SuperbotComputerHarness
        onToggleComputerSpy={onToggleComputerSpy}
        onComputerLayoutChangeSpy={onComputerLayoutChangeSpy}
      />,
      { container },
    );

    const toggle = screen.container.querySelector<HTMLButtonElement>(
      '[data-slot="superbot-computer-toggle"]',
    )!;
    const workspace = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-workspace"]',
    )!;
    const chatColumn = screen.container.querySelector<HTMLElement>(
      '[data-slot="superbot-chat-column"]',
    )!;
    const composerInput = screen.container.querySelector<HTMLInputElement>(
      '[data-slot="superbot-composer-input"]',
    )!;

    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    expect(workspace.dataset.computerOpen).toBe("false");
    expect(screen.container.querySelector('[data-slot="superbot-computer-pane"]')).toBeNull();

    // Type draft text before opening the Computer pane
    await userEvent.click(composerInput);
    await userEvent.type(composerInput, "Check the browser logs next");
    expect(composerInput.value).toBe("Check the browser logs next");

    // Open Computer pane via toggle
    await userEvent.click(toggle);
    expect(onToggleComputerSpy).toHaveBeenCalledTimes(1);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(workspace.dataset.computerOpen).toBe("true");
    expect(workspace.dataset.computerLayout).toBe("split");
    expect(screen.container.querySelector('[data-slot="superbot-computer-pane"]')).not.toBeNull();
    expect(screen.getByTestId("superbot-test-computer-pane").element().textContent).toContain(
      "Omarchy Space Test Pane",
    );

    // Conversation feed, composer draft, and audio bar controls remain mounted and preserved
    expect(
      screen.container.querySelectorAll('[data-slot="superbot-conversation-item"]').length,
    ).toBe(2);
    expect(
      screen.container.querySelector('[data-slot="superbot-conversation-pane"]')?.textContent,
    ).toContain("Keep watching the Omarchy desktop");
    expect(screen.container.querySelector('[data-slot="superbot-chat-column"]')).toBe(chatColumn);
    expect(composerInput.value).toBe("Check the browser logs next");
    expect(screen.container.querySelector('[data-slot="superbot-audio-bar"]')).not.toBeNull();
    expect(screen.container.querySelector('[data-slot="superbot-end-talk-button"]')).not.toBeNull();
    expect(
      screen.container.querySelector(
        '[data-slot="superbot-audio-control"][data-control="speaker"]',
      ),
    ).not.toBeNull();
    expect(
      screen.container.querySelector('[data-slot="superbot-audio-control"][data-control="mic"]'),
    ).not.toBeNull();

    // Switch layout from "split" to "focus"
    await userEvent.click(screen.getByTestId("switch-to-focus-layout"));
    expect(onComputerLayoutChangeSpy).toHaveBeenCalledWith("focus");
    expect(workspace.dataset.computerLayout).toBe("focus");
    expect(
      screen.container.querySelector('[data-slot="superbot-computer-focus-bar"]'),
    ).not.toBeNull();
    expect(screen.container.querySelector('[data-slot="superbot-chat-column"]')).toBe(chatColumn);
    expect(
      screen.container.querySelector<HTMLInputElement>('[data-slot="superbot-composer-input"]')
        ?.value,
    ).toBe("Check the browser logs next");

    // Switch back from "focus" to "split" via the Back to Chat button
    await userEvent.click(
      screen.container.querySelector<HTMLButtonElement>(
        '[data-slot="superbot-computer-layout-toggle"]',
      )!,
    );
    expect(onComputerLayoutChangeSpy).toHaveBeenCalledWith("split");
    expect(workspace.dataset.computerLayout).toBe("split");
    expect(screen.container.querySelector('[data-slot="superbot-computer-focus-bar"]')).toBeNull();
    expect(screen.container.querySelector('[data-slot="superbot-chat-column"]')).toBe(chatColumn);
    expect(
      screen.container.querySelector<HTMLInputElement>('[data-slot="superbot-composer-input"]')
        ?.value,
    ).toBe("Check the browser logs next");
  });
});

describe("RightPanelTabs Computer tab wiring", () => {
  it("maps 'c' / KeyC to the computer surface shortcut action", () => {
    const actions = [
      { id: "browser", available: true, shortcut: "B" },
      { id: "device", available: true, shortcut: "M" },
      { id: "computer", available: true, shortcut: "C" },
    ] as const;

    const baseEvent = {
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      defaultPrevented: false,
      isComposing: false,
    };

    expect(surfaceShortcutActionForKey(actions, { ...baseEvent, key: "c", code: "KeyC" })?.id).toBe(
      "computer",
    );
    expect(surfaceShortcutActionForKey(actions, { ...baseEvent, key: "C", code: "KeyC" })?.id).toBe(
      "computer",
    );
    expect(surfaceShortcutActionForKey(actions, { ...baseEvent, key: "с", code: "KeyC" })?.id).toBe(
      "computer",
    );
    expect(
      surfaceShortcutActionForKey(actions, {
        ...baseEvent,
        key: "c",
        code: "KeyC",
        metaKey: true,
      }),
    ).toBeNull();
    expect(
      surfaceShortcutActionForKey([{ id: "computer", available: false, shortcut: "C" }], {
        ...baseEvent,
        key: "c",
        code: "KeyC",
      }),
    ).toBeNull();
  });

  it("renders a visible disabled Computer launcher item when computerAvailable is false", async () => {
    const onAddComputer = vi.fn();
    await using screen = await render(
      <RightPanelTabs
        {...makeRightPanelProps({
          surfaces: [],
          activeSurfaceId: null,
          deviceAvailable: false,
          computerAvailable: false,
          onAddComputer,
        })}
      />,
    );

    const disabledItems = Array.from(
      screen.container.querySelectorAll<HTMLElement>('[aria-disabled="true"]'),
    );
    const deviceItem = disabledItems.find((el) => el.textContent?.includes("Device"));
    const computerItem = disabledItems.find((el) => el.textContent?.includes("Computer"));

    expect(deviceItem).toBeDefined();
    expect(computerItem).toBeDefined();
    expect(computerItem?.tagName).toBe(deviceItem?.tagName);
    expect(computerItem?.textContent).toContain("C");

    // Disabled launcher item must not trigger onAddComputer
    await userEvent.click(computerItem!);
    expect(onAddComputer).not.toHaveBeenCalled();
  });

  it("invokes onAddComputer when clicking Computer in the launcher with computerAvailable true", async () => {
    const onAddComputer = vi.fn();
    await using screen = await render(
      <RightPanelTabs
        {...makeRightPanelProps({
          surfaces: [],
          activeSurfaceId: null,
          computerAvailable: true,
          onAddComputer,
        })}
      />,
    );

    const computerButton = screen.getByRole("button", { name: /Computer/i });
    await userEvent.click(computerButton);
    expect(onAddComputer).toHaveBeenCalledTimes(1);
  });

  it("renders the active Computer tab and its surface content cleanly", async () => {
    const computerSurface: RightPanelSurface = { id: "computer", kind: "computer" };
    const onCloseSurface = vi.fn();

    await using screen = await render(
      <RightPanelTabs
        {...makeRightPanelProps({
          surfaces: [computerSurface],
          activeSurfaceId: computerSurface.id,
          computerAvailable: true,
          onCloseSurface,
          children: <div data-testid="computer-surface-pane">Live Omarchy Space</div>,
        })}
      />,
    );

    const activeTab = screen.container.querySelector<HTMLElement>('[data-active-tab="true"]')!;
    expect(activeTab).not.toBeNull();
    expect(activeTab.textContent).toContain("Computer");
    expect(screen.getByTestId("computer-surface-pane").element().textContent).toBe(
      "Live Omarchy Space",
    );
  });
});
