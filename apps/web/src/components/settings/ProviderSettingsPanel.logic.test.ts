import {
  buildProviderInstanceOverridePatch,
  resolveRemoteOperateAccess,
} from "@t3tools/client-runtime/provider-instance-settings";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@t3tools/contracts/providerInstance";
import { type ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import {
  buildProviderEnvironmentOptions,
  resolveSelectedProviderEnvironmentId,
  shouldAdoptManagedCodexAfterEnable,
  shouldClearCodexEnableProbe,
  shouldStartManagedCodexSetup,
  withManagedCodexSetup,
} from "./ProviderSettingsPanel.logic";

describe("buildProviderInstanceOverridePatch", () => {
  const projectId = ProjectId.make("project-a");
  const instanceId = ProviderInstanceId.make("codex_work");

  it("writes the same choice to every checkout of the project", () => {
    const siblingId = ProjectId.make("project-a-worktree");
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [siblingId]: { newWorktreesStartFromOrigin: true },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId, siblingId], instanceId, false),
    ).toEqual({
      [projectId]: { providerInstances: { [instanceId]: { enabled: false } } },
      [siblingId]: {
        newWorktreesStartFromOrigin: true,
        providerInstances: { [instanceId]: { enabled: false } },
      },
    });
  });

  it("sends providerInstances: {} explicitly when clearing the last instance override leaves other keys", () => {
    const settings: Pick<ServerSettings, "projectSettingsOverrides"> = {
      projectSettingsOverrides: {
        [projectId]: {
          newWorktreesStartFromOrigin: true,
          providerInstances: { [instanceId]: { enabled: true } },
        },
      },
    };

    expect(
      buildProviderInstanceOverridePatch(settings, [projectId], instanceId, undefined),
    ).toEqual({
      [projectId]: { newWorktreesStartFromOrigin: true, providerInstances: {} },
    });
  });
});

describe("remote operate access", () => {
  it("does not treat the old orchestration grant as provider management", () => {
    expect(
      resolveRemoteOperateAccess({
        session: {
          authenticated: true,
          scopes: ["orchestration:operate"],
          auth: { serverUpdateScope: "environment:maintain" },
        },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });

  it("accepts the orchestration grant from a server that predates providers:manage", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:operate"], auth: {} },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
  });
  it("derives access from the environment session's granted scopes", () => {
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: [AuthProvidersManageScope] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("granted");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: true, scopes: ["orchestration:read"] },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
    expect(
      resolveRemoteOperateAccess({
        session: { authenticated: false },
        isPending: false,
        hasError: false,
      }),
    ).toBe("denied");
  });
});

describe("buildProviderEnvironmentOptions", () => {
  it("orders pinned environments ahead of the primary and unpinned environments", () => {
    const primary = EnvironmentId.make("env-primary");
    const alpha = EnvironmentId.make("env-alpha");
    const zeta = EnvironmentId.make("env-zeta");
    const beta = EnvironmentId.make("env-beta");

    const ordered = buildProviderEnvironmentOptions(
      [
        { environmentId: alpha, label: "Alpha" },
        { environmentId: primary, label: "Primary" },
        { environmentId: zeta, label: "Zeta", pinned: true },
        { environmentId: beta, label: "Beta", pinned: true },
      ],
      primary,
    );

    expect(ordered.map((env) => env.environmentId)).toEqual([beta, zeta, primary, alpha]);
    // Implicit selection ignores pin order so pinning does not silently switch the active server.
    expect(resolveSelectedProviderEnvironmentId(ordered, null, null)).toBe(alpha);
  });
});

describe("shouldAdoptManagedCodexAfterEnable", () => {
  const codexDriver = ProviderDriverKind.make("codex");
  const claudeDriver = ProviderDriverKind.make("claudeAgent");

  it.each([
    {
      name: "spawn-failure probe on existing Codex without custom binary",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: true,
    },
    {
      name: "spawn-failure probe when binaryPath is explicitly default 'codex'",
      instance: {
        driver: codexDriver,
        enabled: true,
        config: { binaryPath: "codex" },
      } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: true,
    },
    {
      name: "pre-probe placeholder snapshot (installed:false, status:warning)",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "warning" as const },
      expected: false,
    },
    {
      name: "custom binaryPath configured by user",
      instance: {
        driver: codexDriver,
        enabled: true,
        config: { binaryPath: "/opt/codex" },
      } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: false,
    },
    {
      name: "already in managed setupMode",
      instance: {
        driver: codexDriver,
        enabled: true,
        config: { setupMode: "managed" },
      } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: false,
    },
    {
      name: "non-codex driver",
      instance: { driver: claudeDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: false,
    },
    {
      name: "installed Codex with auth/runtime error",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: true, status: "error" as const },
      expected: false,
    },
  ])("$name -> $expected", ({ instance, liveProvider, expected }) => {
    expect(shouldAdoptManagedCodexAfterEnable({ instance, liveProvider })).toBe(expected);
  });

  it("withManagedCodexSetup preserves existing config fields and enables managed mode", () => {
    const next = withManagedCodexSetup({
      driver: codexDriver,
      enabled: false,
      config: { homePath: "/tmp/codex" },
    });
    expect(next).toEqual({
      driver: codexDriver,
      enabled: true,
      config: { homePath: "/tmp/codex", enabled: true, setupMode: "managed" },
    });
  });

  it.each([
    {
      name: "keeps waiting while provider is disabled",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: false, installed: false, status: "warning" as const },
      expected: false,
    },
    {
      name: "keeps waiting during pre-probe placeholder",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "warning" as const },
      expected: false,
    },
    {
      name: "keeps pending when adoption should run",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: false,
    },
    {
      name: "clears once Codex is detected as installed",
      instance: { driver: codexDriver, enabled: true } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: true, status: "ready" as const },
      expected: true,
    },
    {
      name: "clears when custom binaryPath fails to spawn",
      instance: {
        driver: codexDriver,
        enabled: true,
        config: { binaryPath: "/opt/codex" },
      } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "error" as const },
      expected: true,
    },
    {
      name: "clears once switched to managed mode",
      instance: {
        driver: codexDriver,
        enabled: true,
        config: { setupMode: "managed" },
      } as ProviderInstanceConfig,
      liveProvider: { enabled: true, installed: false, status: "warning" as const },
      expected: true,
    },
  ])("shouldClearCodexEnableProbe: $name -> $expected", ({ instance, liveProvider, expected }) => {
    expect(shouldClearCodexEnableProbe({ instance, liveProvider })).toBe(expected);
  });

  it("shouldStartManagedCodexSetup requires install capability and resolved unauthenticated status", () => {
    expect(shouldStartManagedCodexSetup(undefined)).toBe(false);
    expect(
      shouldStartManagedCodexSetup({
        auth: { status: "unknown" },
        setup: { canAuthenticate: true, canInstall: true },
      }),
    ).toBe(false);
    expect(
      shouldStartManagedCodexSetup({
        auth: { status: "authenticated" },
        setup: { canAuthenticate: true, canInstall: true },
      }),
    ).toBe(false);
    expect(
      shouldStartManagedCodexSetup({
        auth: { status: "unauthenticated" },
        setup: { canAuthenticate: true, canInstall: false },
      }),
    ).toBe(false);
    expect(
      shouldStartManagedCodexSetup({
        auth: { status: "unauthenticated" },
        setup: { canAuthenticate: true, canInstall: true },
      }),
    ).toBe(true);
  });
});
