/* oxlint-disable t3code/no-mock-soup-in-tests -- pre-existing Kilne test suite; TODO migrate away from vi.mock */
import {
  EnvironmentId,
  ProviderInstanceId,
  type OpenClawCredentialInput,
} from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { OpenClawCredentialsSection } from "./OpenClawCredentialsSection";

const state = vi.hoisted(() => ({
  manage: vi.fn(),
  supported: true,
  canManage: true,
}));
vi.mock("../../state/server", async (original) => {
  const actual = await original<typeof import("../../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const supported = Atom.make({ openClawKeychainCredentials: true });
  const unsupported = Atom.make({ openClawKeychainCredentials: false });
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      configValueAtom: () => (state.supported ? supported : unsupported),
      manageOpenClawCredential: {
        permissionAtom: () => (state.canManage ? allowed : denied),
      },
    },
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.manage }));
vi.mock("./settingsLayout", () => ({
  SettingsRow: ({
    title,
    description,
    status,
    children,
    control,
  }: React.PropsWithChildren<{
    title: string;
    description: string;
    status: string;
    control?: React.ReactNode;
  }>) => (
    <article aria-label={title}>
      <p>{description}</p>
      <p>{status}</p>
      {control}
      {children}
    </article>
  ),
  SettingsSection: ({ children }: React.PropsWithChildren) => <section>{children}</section>,
}));

const props = {
  environmentId: EnvironmentId.make("credential-fixture"),
  instanceId: ProviderInstanceId.make("acpRegistry_openclaw"),
  secretSources: [],
  readOnly: false,
};

it.each([
  ["openrouter", "OpenRouter"],
  ["baseten", "Baseten"],
] as const)(
  "stages a masked %s key and shows an unverified Gateway reference",
  async (provider, title) => {
    state.supported = true;
    state.canManage = true;
    state.manage
      .mockReset()
      .mockImplementation(async ({ input }: { input: OpenClawCredentialInput }) => {
        const staged =
          input.action.type === "save"
            ? { source: "manual", referenceId: `${provider}/synthetic-id` }
            : null;
        return {
          _tag: "Success",
          value: { staged, gatewayConfigured: "unknown", verified: false },
        };
      });
    // Credential controls have no navigation dependency.
    await using screen = await render(<OpenClawCredentialsSection {...props} />, { router: false });
    const router = screen.getByRole("article", { name: title });
    await userEvent.click(router.getByRole("button", { name: "Check Keychain status" }));
    const key = router.getByLabelText(`${title} API key`);
    await expect.element(key).toHaveAttribute("type", "text");
    await expect.element(router.getByRole("button", { name: "Save to Keychain" })).toBeDisabled();
    await userEvent.fill(key, "synthetic-browser-key");
    await userEvent.click(router.getByRole("button", { name: "Save to Keychain" }));
    await expect.element(router.getByText("Saved in Keychain")).toBeVisible();
    await expect.element(router.getByText(`${provider}/synthetic-id`)).toBeVisible();
    await expect
      .element(router.getByText("Gateway configuration unconfirmed. Provider access unverified."))
      .toBeVisible();
    await expect.element(key).not.toBeInTheDocument();
    const last = state.manage.mock.lastCall?.[0] as { input: OpenClawCredentialInput };
    expect(last.input.provider).toBe(provider);
    expect(last.input.action.type).toBe("save");
    if (last.input.action.type === "save") {
      expect(Redacted.value(last.input.action.value)).toBe("synthetic-browser-key");
    }
  },
);

it.each([false, true])(
  "hides credential controls without provider management (server supports credentials: %s)",
  async (supported) => {
    state.manage.mockReset();
    state.supported = supported;
    state.canManage = false;
    // Credential controls have no navigation dependency.
    await using screen = await render(<OpenClawCredentialsSection {...props} />, { router: false });
    const router = screen.getByRole("article", { name: "OpenRouter" });
    if (supported) await expect.element(router).toBeVisible();
    else await expect.element(router).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Check Keychain status" }))
      .not.toBeInTheDocument();
    expect(state.manage).not.toHaveBeenCalled();
  },
);

it("shows an inert Baseten field when the server lacks protected credential staging", async () => {
  state.supported = false;
  state.canManage = true;
  state.manage.mockReset();
  // Credential controls have no navigation dependency.
  await using screen = await render(<OpenClawCredentialsSection {...props} />, { router: false });
  const baseten = screen.getByRole("article", { name: "Baseten" });
  const field = baseten.getByLabelText("Baseten API key");
  await expect.element(field).toBeDisabled();
  await expect.element(field).toHaveValue("");
  await expect.element(field).not.toHaveAttribute("name");
  expect(state.manage).not.toHaveBeenCalled();
});
