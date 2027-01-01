import { endpointDefaultPreferenceKey } from "@t3tools/client-runtime/environment-access";
import { isTailscaleDetectionSkipped } from "./ConnectionsSettings.logic";
import * as DateTime from "effect/DateTime";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { mSource, msg, plural, part as gtPart } from "gt-react";

import { resolveDesktopPairingUrl, resolveHostedPairingUrl } from "./pairingUrls";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";
import type { MessageResolver } from "../../i18n/messages";
import { formatDateTimeTimestamp } from "../../timestampFormat";
import { isLocalLoopbackHost as isLoopbackHostname } from "@t3tools/shared/hostClassification";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import type {
  AuthConnectDeviceRequest,
  AuthEnvironmentScope,
  ServerAuthSessionMethod,
} from "@t3tools/contracts/auth";
import { type AdvertisedEndpoint } from "@t3tools/contracts/remoteAccess";
import {
  type AuthClientMetadata,
  type AuthClientSession,
  type AuthGrantScope,
  type AuthPairingLink,
  type ServerAuthPolicy,
} from "@t3tools/contracts/auth";
import { type ServerDirectEndpoint } from "@t3tools/contracts/server";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@t3tools/contracts/auth";
import {
  type DesktopServerExposureState,
  type DesktopUpdateState,
  type DesktopWslState,
} from "@t3tools/contracts/ipc";
import {
  getDesktopUpdateDownloadedVersion,
  resolveDesktopUpdateButtonAction,
} from "../desktopUpdate.logic";

/** Keep terminal:read with terminal:operate to avoid creating unseen shells on every script run. */
export function togglePairingScopeSelection(
  current: ReadonlyArray<AuthGrantScope>,
  scope: AuthGrantScope,
  checked: boolean,
): ReadonlyArray<AuthGrantScope> {
  const without = (scopes: ReadonlyArray<AuthGrantScope>) =>
    scopes.filter((currentScope) => currentScope !== scope);
  if (!checked) {
    return scope === AuthTerminalReadScope
      ? without(current).filter((currentScope) => currentScope !== AuthTerminalOperateScope)
      : without(current);
  }
  const next = [...without(current), scope];
  return scope === AuthTerminalOperateScope && !next.includes(AuthTerminalReadScope)
    ? [...next, AuthTerminalReadScope]
    : next;
}

export function canRevokeOtherClients(
  clientSessions: ReadonlyArray<{ readonly current: boolean }> | null,
): boolean {
  return clientSessions === null || clientSessions.some((session) => !session.current);
}

/** Never offer loopback URLs as QR targets; scanning devices would connect to themselves. */
export function isQrShareableEndpoint(endpoint: AdvertisedEndpoint): boolean {
  return endpoint.status !== "unavailable" && endpoint.reachability !== "loopback";
}

/** Desktop skips Tailscale probing until network/Serve is enabled to avoid macOS prompts; absence then
 * means unchecked. */
export function missingTailscaleEndpointDescription(
  state: Pick<DesktopServerExposureState, "mode" | "tailscaleServeEnabled"> | null,
  resolve: MessageResolver = mSource,
): string {
  return isTailscaleDetectionSkipped(state)
    ? resolve(msg("Turn on Network access to detect Tailscale."))
    : resolve(msg("Start Tailscale to set up HTTPS access through MagicDNS."));
}

export function isWslSettingsRowVisible(input: {
  readonly state: DesktopWslState | null;
  readonly error: string | null;
}): boolean {
  const { state, error } = input;
  return state ? state.available || state.enabled || state.wslOnly : error !== null;
}

/**
 * Once client/server versions match, this passive Version label follows the sidebar update action,
 * including retryable failures. Rechecks retain downloaded-update labels; `state` is null outside desktop.
 */
export function resolveLocalVersionStatusLabel(
  state: DesktopUpdateState | null,
  resolve: MessageResolver = mSource,
): string {
  if (!state) return resolve(msg("Up to date"));
  if (state.status === "downloading") {
    return state.availableVersion
      ? resolve(msg`Downloading update ${{ version: state.availableVersion }}`)
      : resolve(msg("Downloading update"));
  }
  const action = resolveDesktopUpdateButtonAction(state);
  if (
    action === "install" ||
    state.status === "downloaded" ||
    (state.status === "checking" && state.downloadedVersion !== null)
  ) {
    const version = getDesktopUpdateDownloadedVersion(state);
    return version
      ? resolve(msg`Update ${{ version }} downloaded`)
      : resolve(msg("Update downloaded"));
  }
  if (action === "download" || state.status === "manual") {
    return state.availableVersion
      ? resolve(msg`Update ${{ version: state.availableVersion }} available`)
      : resolve(msg("Update available"));
  }
  if (state.status === "error") {
    return state.errorContext === "check"
      ? resolve(msg("Could not check for updates"))
      : resolve(msg("Update failed"));
  }
  return resolve(msg("Up to date"));
}

export type QrEndpointOption = {
  readonly id: string;
  /** Unique for VPN addresses, shared by type otherwise; used only to match the saved default. */
  readonly preferenceKey: string;
  readonly qrShareable: boolean;
};

export function selectQrEndpointOption<T extends QrEndpointOption>(
  options: ReadonlyArray<T>,
  selectedId: string | null,
  defaultPreferenceKey: string | null,
): T | null {
  return (
    (selectedId !== null ? options.find((option) => option.id === selectedId) : undefined) ??
    (defaultPreferenceKey !== null
      ? options.find((option) => option.preferenceKey === defaultPreferenceKey)
      : undefined) ??
    options.find((option) => option.qrShareable) ??
    options[0] ??
    null
  );
}

export function formatAccessTimestamp(value: string, timestampFormat: TimestampFormat): string {
  return formatDateTimeTimestamp(value, timestampFormat) || value;
}

export function sortDesktopPairingLinks(links: ReadonlyArray<ServerPairingLinkRecord>) {
  if (links.length < 2) return [...links];
  return links
    .map((link) => ({ link, time: Date.parse(link.createdAt) }))
    .sort((left, right) => right.time - left.time)
    .map(({ link }) => link);
}

export function summarizeAuthorizedClients(
  access: {
    readonly sessions: ReadonlyArray<ServerClientSessionRecord>;
    readonly links: ReadonlyArray<ServerPairingLinkRecord>;
  } | null,
  isLoading: boolean,
  resolve: MessageResolver = mSource,
): string | null {
  if (access === null) return isLoading ? resolve(msg("Loading…")) : null;
  const { sessions, links } = access;
  const parts = [
    resolve(
      msg`${plural(
        { count: sessions.length },
        {
          one: gtPart`${{ count: sessions.length }} client`,
          other: gtPart`${{ count: sessions.length }} clients`,
        },
      )}`,
    ),
    links.length > 0
      ? resolve(
          msg`${plural(
            { count: links.length },
            {
              one: gtPart`${{ count: links.length }} pairing link`,
              other: gtPart`${{ count: links.length }} pairing links`,
            },
          )}`,
        )
      : null,
  ];
  return parts.filter((part): part is string => part !== null).join(" · ");
}

export function sortDesktopClientSessions(sessions: ReadonlyArray<ServerClientSessionRecord>) {
  if (sessions.length < 2) return [...sessions];
  return sessions
    .map((session) => ({ session, time: Date.parse(session.issuedAt) }))
    .sort(
      (left, right) =>
        Number(right.session.current) - Number(left.session.current) ||
        Number(right.session.connected) - Number(left.session.connected) ||
        right.time - left.time,
    )
    .map(({ session }) => session);
}

export function toDesktopPairingLinkRecord(pairingLink: AuthPairingLink): ServerPairingLinkRecord {
  return {
    ...pairingLink,
    scopes: pairingLink.permissions ?? pairingLink.scopes,
    createdAt: DateTime.formatIso(pairingLink.createdAt),
    expiresAt: DateTime.formatIso(pairingLink.expiresAt),
  };
}

export function toDesktopClientSessionRecord(
  clientSession: AuthClientSession,
): ServerClientSessionRecord {
  return {
    ...clientSession,
    scopes: clientSession.permissions ?? clientSession.scopes,
    issuedAt: DateTime.formatIso(clientSession.issuedAt),
    expiresAt: DateTime.formatIso(clientSession.expiresAt),
    lastConnectedAt:
      clientSession.lastConnectedAt === null
        ? null
        : DateTime.formatIso(clientSession.lastConnectedAt),
  };
}

export function selectPairingEndpoint(
  endpoints: ReadonlyArray<AdvertisedEndpoint>,
  defaultEndpointKey?: string | null,
): AdvertisedEndpoint | null {
  const availableEndpoints = endpoints.filter((endpoint) => endpoint.status !== "unavailable");
  if (defaultEndpointKey) {
    const selectedEndpoint = availableEndpoints.find(
      (endpoint) => endpointDefaultPreferenceKey(endpoint) === defaultEndpointKey,
    );
    if (selectedEndpoint) {
      return selectedEndpoint;
    }
  }
  return (
    availableEndpoints.find((endpoint) => endpoint.isDefault) ??
    availableEndpoints.find((endpoint) => endpoint.reachability !== "loopback") ??
    availableEndpoints.find((endpoint) => endpoint.compatibility.hostedHttpsApp === "compatible") ??
    null
  );
}

/** A loopback server advertises a direct endpoint only once its Tailscale Serve URL answers. */
export function isServerNetworkAccessible(input: {
  readonly authPolicy: ServerAuthPolicy | null;
  readonly directEndpoints: ReadonlyArray<ServerDirectEndpoint> | undefined;
}): boolean {
  if (input.authPolicy === "remote-reachable") return true;
  return input.authPolicy === "loopback-browser" && (input.directEndpoints?.length ?? 0) > 0;
}

export function isTailscaleHttpsEndpoint(endpoint: AdvertisedEndpoint): boolean {
  return endpoint.id.startsWith("tailscale-magicdns:");
}

export function resolveAdvertisedEndpointPairingUrl(
  endpoint: AdvertisedEndpoint,
  credential: string,
): string {
  if (endpoint.compatibility.hostedHttpsApp === "compatible") {
    return (
      resolveHostedPairingUrl(endpoint.httpBaseUrl, credential) ??
      resolveDesktopPairingUrl(endpoint.httpBaseUrl, credential)
    );
  }
  return resolveDesktopPairingUrl(endpoint.httpBaseUrl, credential);
}

export function resolveCurrentOriginPairingUrl(
  credential: string,
  currentHref: string = window.location.href,
): string | null {
  const url = new URL("/pair", currentHref);
  // The packaged desktop window loads from t3code://app, which no other device can open.
  if ((url.protocol !== "http:" && url.protocol !== "https:") || isLoopbackHostname(url.hostname)) {
    return null;
  }
  // Every `.localhost` name resolves to loopback (RFC 6761), so it names the scanning device.
  if (/(?:^|\.)localhost\.?$/u.test(url.hostname)) return null;
  return setPairingTokenOnUrl(url, credential).toString();
}

export function isHostedAppPairingUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.pathname === "/pair" && url.searchParams.has("host");
  } catch {
    return false;
  }
}

export function endpointShareHint(
  endpoint: AdvertisedEndpoint,
  url: string,
  resolve: MessageResolver = mSource,
): string {
  if (isHostedAppPairingUrl(url)) {
    return resolve(msg("Opens the hosted app, no install needed"));
  }
  switch (endpoint.reachability) {
    case "lan":
      return resolve(msg("Devices on the same network"));
    case "private-network":
      return resolve(msg("Devices on your private network"));
    case "public":
      return resolve(msg("Reachable from anywhere"));
    case "loopback":
      return resolve(msg("Clients on this machine"));
  }
}

/** A short name for a T3 Connect device: its label, or what it runs on. */
export function connectDeviceName(
  {
    client,
  }: {
    readonly client?: AuthClientMetadata | undefined;
  },
  resolve: MessageResolver = mSource,
): string {
  return client?.label ?? client?.os ?? client?.browser ?? resolve(msg("this device"));
}

export interface ServerPairingLinkRecord {
  readonly id: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly subject: string;
  readonly label?: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly connectDeviceRequest?: AuthConnectDeviceRequest;
}

export interface ServerClientSessionRecord {
  readonly sessionId: AuthSessionId;
  readonly subject: string;
  readonly scopes: ReadonlyArray<AuthEnvironmentScope>;
  readonly method: ServerAuthSessionMethod;
  readonly client: AuthClientMetadata;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly lastConnectedAt: string | null;
  readonly connected: boolean;
  readonly current: boolean;
}
