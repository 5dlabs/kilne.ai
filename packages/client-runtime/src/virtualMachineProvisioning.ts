import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { mSource, msg } from "gt-i18n";

export type VirtualMachinePresetId = "small" | "standard" | "large";

export interface VirtualMachinePreset {
  readonly id: VirtualMachinePresetId;
  readonly label: string;
  readonly specSummary: string;
  readonly cores: number;
  readonly memoryGiB: number;
}

export const VIRTUAL_MACHINE_PRESETS: ReadonlyArray<VirtualMachinePreset> = [
  {
    id: "small",
    label: mSource(msg("Small")),
    specSummary: "2 vCPU · 4 GiB",
    cores: 2,
    memoryGiB: 4,
  },
  {
    id: "standard",
    label: mSource(msg("Standard")),
    specSummary: "4 vCPU · 8 GiB",
    cores: 4,
    memoryGiB: 8,
  },
  {
    id: "large",
    label: mSource(msg("Large")),
    specSummary: "8 vCPU · 16 GiB",
    cores: 8,
    memoryGiB: 16,
  },
];

export type VirtualMachineProvisioningPhase =
  | "pending"
  | "provisioning"
  | "booting"
  | "starting_services"
  | "pairing"
  | "ready"
  | "failed";

export interface VirtualMachineProvisioningStatus {
  readonly id: string;
  readonly name: string;
  readonly phase: VirtualMachineProvisioningPhase;
  readonly message?: string | undefined;
  readonly hostUrl?: string | undefined;
  readonly pairingCode?: string | undefined;
}

export interface ParsedVirtualMachineProvisioningInput {
  readonly controllerBaseUrl: string;
  readonly controllerToken: string | null;
  readonly name: string | null;
  readonly preset: VirtualMachinePresetId;
  readonly persistentWorkspace: boolean;
}

export interface ProvisionedVirtualMachineResult {
  readonly id: string;
  readonly name: string;
  readonly hostUrl: string;
  readonly pairingCode: string;
}

const MAX_VM_NAME_LENGTH = 48;
const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_MAX_POLLS = 90;

export function normalizeVirtualMachineName(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0) return null;
  const slug = trimmed
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, MAX_VM_NAME_LENGTH)
    .replace(/-+$/gu, "");
  return slug.length > 0 ? slug : null;
}

export function parseVirtualMachineControllerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new Error("Controller URL is required to provision a virtual machine.");
  }
  const withScheme = /^[a-z]+:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error("Enter a valid controller URL (for example https://spaces.example.com).");
  }
  const isLoopback =
    parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error("Controller URL must use HTTPS (or http://localhost for local development).");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("Controller URL must not include embedded credentials.");
  }
  const normalizedPath = parsed.pathname.replace(/\/+$/u, "");
  return `${parsed.origin}${normalizedPath}`;
}

export function parseVirtualMachineProvisioningInput(input: {
  readonly controllerUrl: string;
  readonly controllerToken?: string;
  readonly name: string;
  readonly preset: VirtualMachinePresetId;
  readonly persistentWorkspace: boolean;
}): ParsedVirtualMachineProvisioningInput {
  const controllerBaseUrl = parseVirtualMachineControllerUrl(input.controllerUrl);
  const trimmedName = input.name.trim();
  const normalizedName = normalizeVirtualMachineName(trimmedName);
  if (trimmedName.length > 0 && normalizedName === null) {
    throw new Error("Environment name must contain at least one letter or number.");
  }
  const token = input.controllerToken?.trim() ?? "";
  return {
    controllerBaseUrl,
    controllerToken: token.length > 0 ? token : null,
    name: normalizedName,
    preset: input.preset,
    persistentWorkspace: input.persistentWorkspace,
  };
}

export function formatVirtualMachinePhaseLabel(phase: VirtualMachineProvisioningPhase): string {
  switch (phase) {
    case "pending":
      return mSource(msg("Submitting OmarchySpace request…"));
    case "provisioning":
      return mSource(msg("Creating OmarchySpace CR and secrets…"));
    case "booting":
      return mSource(msg("Booting Omarchy KubeVirt VM…"));
    case "starting_services":
      return mSource(msg("Starting T3 Server and Cua desktop…"));
    case "pairing":
      return mSource(msg("Pairing new environment…"));
    case "ready":
      return mSource(msg("Virtual machine ready."));
    case "failed":
      return mSource(msg("Virtual machine provisioning failed."));
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePhase(raw: unknown): VirtualMachineProvisioningPhase {
  if (typeof raw !== "string") return "provisioning";
  switch (
    raw
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/gu, "_")
  ) {
    case "pending":
      return "pending";
    case "provisioning":
      return "provisioning";
    case "booting":
      return "booting";
    case "starting":
    case "startingservices":
    case "starting_services":
      return "starting_services";
    case "ready":
      return "ready";
    case "failed":
    case "error":
      return "failed";
    default:
      return "provisioning";
  }
}

function readErrorMessage(body: unknown): string | null {
  if (!isRecord(body)) return null;
  for (const key of ["message", "error", "detail"]) {
    const value = body[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function parseStatusPayload(body: unknown): VirtualMachineProvisioningStatus {
  if (!isRecord(body) || typeof body.id !== "string" || body.id.trim().length === 0) {
    throw new Error("Provisioning controller returned an invalid response.");
  }
  const name =
    typeof body.name === "string" && body.name.trim().length > 0
      ? body.name.trim()
      : body.id.trim();
  const phase = normalizePhase(body.phase);
  const message =
    typeof body.message === "string" && body.message.trim().length > 0
      ? body.message.trim()
      : undefined;
  const hostUrl =
    typeof body.hostUrl === "string" && body.hostUrl.trim().length > 0
      ? body.hostUrl.trim()
      : undefined;
  const pairingCode =
    typeof body.pairingCode === "string" && body.pairingCode.trim().length > 0
      ? body.pairingCode.trim()
      : undefined;
  return {
    id: body.id.trim(),
    name,
    phase,
    ...(message !== undefined ? { message } : {}),
    ...(hostUrl !== undefined ? { hostUrl } : {}),
    ...(pairingCode !== undefined ? { pairingCode } : {}),
  };
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function buildHeaders(token: string | null, hasBody: boolean): Record<string, string> {
  return {
    Accept: "application/json",
    ...(hasBody ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  }
  return Effect.runPromise(Effect.sleep(Duration.millis(ms)), signal ? { signal } : undefined);
}

function formatHttpFailure(status: number, body: unknown, operation: "create" | "poll"): string {
  const detail = readErrorMessage(body);
  if (detail) return detail;
  if (status === 401 || status === 403) {
    return mSource(msg("Provisioning controller rejected the credentials."));
  }
  if (status === 404 || status === 501) {
    return mSource(
      msg("Provisioning controller endpoint (/v1/environments) is not available at this URL."),
    );
  }
  return operation === "create"
    ? mSource(msg`Provisioning controller returned HTTP ${{ status }}.`)
    : mSource(msg`Failed to check virtual machine status (HTTP ${{ status }}).`);
}

export async function provisionVirtualMachine(
  input: ParsedVirtualMachineProvisioningInput,
  options: {
    readonly fetchImpl?: typeof globalThis.fetch;
    readonly signal?: AbortSignal;
    readonly pollIntervalMs?: number;
    readonly maxPolls?: number;
    readonly onStatusChange?: (status: VirtualMachineProvisioningStatus) => void;
  } = {},
): Promise<ProvisionedVirtualMachineResult> {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const maxPolls = options.maxPolls ?? DEFAULT_MAX_POLLS;

  const createResponse = await fetchFn(`${input.controllerBaseUrl}/v1/environments`, {
    method: "POST",
    headers: buildHeaders(input.controllerToken, true),
    body: JSON.stringify({
      ...(input.name ? { name: input.name } : {}),
      preset: input.preset,
      persistentWorkspace: input.persistentWorkspace,
    }),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const createBody = await readJsonSafe(createResponse);
  if (!createResponse.ok) {
    throw new Error(formatHttpFailure(createResponse.status, createBody, "create"));
  }

  let status = parseStatusPayload(createBody);
  options.onStatusChange?.(status);

  for (let attempt = 0; attempt < maxPolls; attempt += 1) {
    if (status.phase === "failed") {
      throw new Error(status.message ?? "Virtual machine provisioning failed.");
    }
    if (status.phase === "ready") {
      if (!status.hostUrl || !status.pairingCode) {
        throw new Error(
          "Virtual machine reported ready, but the controller omitted hostUrl or pairingCode.",
        );
      }
      return {
        id: status.id,
        name: status.name,
        hostUrl: status.hostUrl,
        pairingCode: status.pairingCode,
      };
    }

    await abortableDelay(pollIntervalMs, options.signal);

    const pollResponse = await fetchFn(
      `${input.controllerBaseUrl}/v1/environments/${encodeURIComponent(status.id)}`,
      {
        method: "GET",
        headers: buildHeaders(input.controllerToken, false),
        ...(options.signal ? { signal: options.signal } : {}),
      },
    );
    const pollBody = await readJsonSafe(pollResponse);
    if (!pollResponse.ok) {
      throw new Error(formatHttpFailure(pollResponse.status, pollBody, "poll"));
    }
    status = parseStatusPayload(pollBody);
    options.onStatusChange?.(status);
  }

  throw new Error("Timed out waiting for the Omarchy virtual machine to become ready.");
}
