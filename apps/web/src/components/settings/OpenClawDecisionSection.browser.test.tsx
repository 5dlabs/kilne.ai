/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import {
  EnvironmentId,
  OpenClawDecisionError,
  type OpenClawDecisionCatalog,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { OpenClawDecisionSection } from "./OpenClawDecisionSection";

const state = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  canRead: true,
  canWrite: true,
}));

const commandTokens = vi.hoisted(() => ({
  readToken: { kind: "read" },
  writeToken: { kind: "write" },
}));

vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      readOpenClawDecision: {
        ...commandTokens.readToken,
        permissionAtom: () => (state.canRead ? allowed : denied),
      },
      writeOpenClawDecision: {
        ...commandTokens.writeToken,
        permissionAtom: () => (state.canWrite ? allowed : denied),
      },
    },
  };
});

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) =>
    command && typeof command === "object" && "kind" in command && command.kind === "write"
      ? state.write
      : state.read,
}));

function makeCatalog(overrides?: Partial<OpenClawDecisionCatalog>): OpenClawDecisionCatalog {
  return {
    profile: "disposable-profile",
    decisionModel: "openrouter/liquid/d1.2-ultra",
    decisionModels: [
      {
        provider: "openrouter",
        id: "liquid/d1.2-ultra",
        name: "Liquid d1.2 Ultra",
        pluginId: "openrouter",
      },
      {
        provider: "openrouter",
        id: "liquid/d1.2-fast",
        name: "Liquid d1.2 Fast",
        pluginId: "openrouter",
      },
    ],
    configHash: "hash-v1",
    catalogFingerprint: "catalog-fp-1",
    profileFingerprint: "profile-fp-1",
    reloadMode: "hybrid",
    pendingRestart: false,
    writable: true,
    writeBlockedReason: null,
    ...overrides,
  };
}

function setup() {
  state.canRead = true;
  state.canWrite = true;
  state.read.mockReset();
  state.write.mockReset();
}

it("reads on request, requires explicit save, updates on readback, and clears state when profile changes", async () => {
  setup();
  state.read.mockResolvedValue({
    _tag: "Success",
    value: makeCatalog(),
  });
  state.write.mockResolvedValue({
    _tag: "Success",
    value: {
      applyState: "applied",
      catalog: makeCatalog({
        decisionModel: "openrouter/liquid/d1.2-fast",
        configHash: "hash-v2",
      }),
    },
  });

  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );

  expect(state.read).not.toHaveBeenCalled();
  expect(state.write).not.toHaveBeenCalled();

  const readButton = screen.getByRole("button", { name: "Read catalog" });
  await expect.element(readButton).toBeDisabled();

  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "disposable-profile");
  await userEvent.click(readButton);

  await expect.element(screen.getByText("Liquid d1.2 Ultra", { exact: true })).toBeVisible();
  expect(state.read).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: { profile: "disposable-profile" },
  });
  await expect.element(screen.getByRole("button", { name: /Evaluate/i })).not.toBeInTheDocument();

  const saveButton = screen.getByRole("button", { name: "Save decision model" });
  await expect.element(saveButton).toBeDisabled();

  // Select a different published Decision model — must NOT auto-save.
  await userEvent.click(screen.getByRole("combobox", { name: "Decision model selection" }));
  await userEvent.click(
    screen.getByRole("option", { name: "Liquid d1.2 Fast (openrouter/liquid/d1.2-fast)" }),
  );
  expect(state.write).not.toHaveBeenCalled();
  await expect.element(saveButton).toBeEnabled();

  await userEvent.click(saveButton);
  expect(state.write).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: {
      profile: "disposable-profile",
      expectedProfile: "disposable-profile",
      decisionModel: "openrouter/liquid/d1.2-fast",
      baseHash: "hash-v1",
      catalogFingerprint: "catalog-fp-1",
      profileFingerprint: "profile-fp-1",
    },
  });
  await expect.element(screen.getByText(/confirmed active on the gateway/i)).toBeVisible();
  await expect.element(saveButton).toBeDisabled();

  // Changing the profile clears loaded catalog and draft.
  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "another-profile");
  await expect
    .element(screen.getByText("Liquid d1.2 Ultra", { exact: true }))
    .not.toBeInTheDocument();
});

it("reports restart-required honestly instead of implying saved equals effective", async () => {
  setup();
  state.read.mockResolvedValue({
    _tag: "Success",
    value: makeCatalog({ reloadMode: "off" }),
  });
  state.write.mockResolvedValue({
    _tag: "Success",
    value: {
      applyState: "saved-restart-required",
      catalog: makeCatalog({
        decisionModel: null,
        configHash: "hash-v2",
        reloadMode: "off",
        pendingRestart: true,
      }),
    },
  });

  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );

  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "disposable-profile");
  await userEvent.click(screen.getByRole("button", { name: "Read catalog" }));
  await expect.element(screen.getByText(/Automatic reload is disabled/i)).toBeVisible();

  await userEvent.click(screen.getByRole("combobox", { name: "Decision model selection" }));
  await userEvent.click(screen.getByRole("option", { name: "Not configured (decisions off)" }));
  await userEvent.click(screen.getByRole("button", { name: "Save decision model" }));

  expect(state.write).toHaveBeenCalledExactlyOnceWith({
    environmentId: "test",
    input: {
      profile: "disposable-profile",
      expectedProfile: "disposable-profile",
      decisionModel: null,
      baseHash: "hash-v1",
      catalogFingerprint: "catalog-fp-1",
      profileFingerprint: "profile-fp-1",
    },
  });
  await expect
    .element(screen.getByText(/manual gateway restart or reload is required/i))
    .toBeVisible();
  await expect.element(screen.getByText(/Kilne did not restart the gateway/i)).toBeVisible();
});

it("handles failed saves and concurrent stale-config rejections without leaking secrets", async () => {
  setup();
  state.read.mockResolvedValue({
    _tag: "Success",
    value: makeCatalog(),
  });
  state.write
    .mockResolvedValueOnce(
      AsyncResult.failure(Cause.fail(new OpenClawDecisionError({ reason: "stale-config" }))),
    )
    .mockRejectedValueOnce(new Error("raw-secret-token-should-never-render"));

  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );

  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "disposable-profile");
  await userEvent.click(screen.getByRole("button", { name: "Read catalog" }));

  await userEvent.click(screen.getByRole("combobox", { name: "Decision model selection" }));
  await userEvent.click(
    screen.getByRole("option", { name: "Liquid d1.2 Fast (openrouter/liquid/d1.2-fast)" }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Save decision model" }));

  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect
    .element(screen.getByText(/changed outside Kilne since it was loaded/i))
    .toBeVisible();

  // Retry triggers a thrown rejection with synthetic secret -> must show sanitized alert only.
  await userEvent.click(screen.getByRole("button", { name: "Save decision model" }));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByText(/Could not save the Decision model/i)).toBeVisible();
  await expect
    .element(screen.getByText(/raw-secret-token-should-never-render/i))
    .not.toBeInTheDocument();
});

it("disables saving when profile uses restart policy or readOnly managed lock", async () => {
  setup();
  state.read.mockResolvedValue({
    _tag: "Success",
    value: makeCatalog({
      reloadMode: "restart",
      writable: false,
      writeBlockedReason: "restart-policy",
    }),
  });

  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );

  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "disposable-profile");
  await userEvent.click(screen.getByRole("button", { name: "Read catalog" }));

  await expect.element(screen.getByText(/gateway\.reload\.mode=restart/i)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Save decision model" })).toBeDisabled();
});

it("requires provider management permission before reading a profile", async () => {
  setup();
  state.canRead = false;
  state.canWrite = false;
  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );
  await expect.element(screen.getByLabelText("Decision gateway profile")).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Read catalog" })).toBeDisabled();
  expect(state.read).not.toHaveBeenCalled();
});

it.each(["empty", "failure", "rejection"])("shows a safe %s state on read", async (mode) => {
  setup();
  if (mode === "rejection") state.read.mockRejectedValue(new Error("synthetic-sensitive-marker"));
  else
    state.read.mockResolvedValue(
      mode === "empty"
        ? { _tag: "Success", value: makeCatalog({ decisionModel: null, decisionModels: [] }) }
        : AsyncResult.failure(Cause.fail("synthetic-sensitive-marker")),
    );
  await using screen = await render(
    <OpenClawDecisionSection environmentId={EnvironmentId.make("test")} />,
    { router: false },
  );
  await userEvent.fill(screen.getByLabelText("Decision gateway profile"), "disposable-profile");
  await userEvent.click(screen.getByRole("button", { name: "Read catalog" }));
  if (mode === "empty")
    await expect.element(screen.getByText("No Decision models published")).toBeVisible();
  else await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByText("synthetic-sensitive-marker")).not.toBeInTheDocument();
});
