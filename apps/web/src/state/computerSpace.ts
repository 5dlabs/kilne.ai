import { useAtomValue } from "@effect/atom-react";
import { environmentEndpointUrl } from "@t3tools/client-runtime/environment";
import { resolveDeviceHubAccess } from "@t3tools/client-runtime/state/deviceHubAccess";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "./session";

const COMPUTER_SPACE_HTTP_BASE_PATH = "/api/computer-space";
const COMPUTER_SPACE_WS_BASE_PATH = "/ws/computer-space";

export interface ComputerSpaceAccess {
  readonly statusUrl: string;
  readonly wsBaseUrl: string;
  readonly mediaWsUrl: string;
  readonly query: Readonly<Record<string, string>>;
  readonly credentials: boolean;
}

const computerSpaceAccessAtom = Atom.family((environmentId: EnvironmentId) =>
  connectionAtomRuntime
    .atom((get) => {
      const prepared = Option.getOrNull(
        get(environmentSession.preparedConnectionValueAtom(environmentId)),
      );
      if (prepared === null) return Effect.never;
      return resolveDeviceHubAccess({
        prepared,
        hubBasePath: COMPUTER_SPACE_HTTP_BASE_PATH,
      }).pipe(
        Effect.map((access): ComputerSpaceAccess => {
          const httpBase = access.httpBase.replace(/\/$/, "");
          const wsBaseUrl = environmentEndpointUrl(
            prepared.httpBaseUrl,
            COMPUTER_SPACE_WS_BASE_PATH,
          )
            .replace(/^http/, "ws")
            .replace(/\/$/, "");
          return {
            statusUrl: `${httpBase}/status`,
            wsBaseUrl,
            mediaWsUrl: `${wsBaseUrl}/media`,
            query: access.query,
            credentials: access.credentials,
          };
        }),
      );
    })
    .pipe(Atom.setIdleTTL(60_000), Atom.withLabel(`computer-space-access:${environmentId}`)),
);

const EMPTY_ACCESS_ATOM = Atom.make(AsyncResult.initial<ComputerSpaceAccess, never>()).pipe(
  Atom.withLabel("computer-space-access:empty"),
);

export function withComputerSpaceQuery(
  url: string,
  query: Readonly<Record<string, string>>,
): string {
  const entries = Object.entries(query);
  if (entries.length === 0) return url;
  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}${new URLSearchParams(entries).toString()}`;
}

export function useComputerSpaceAccess(
  environmentId: EnvironmentId | null,
): ComputerSpaceAccess | null {
  const result = useAtomValue(
    environmentId === null ? EMPTY_ACCESS_ATOM : computerSpaceAccessAtom(environmentId),
  );
  return AsyncResult.isSuccess(result) ? result.value : null;
}

export function refreshComputerSpaceAccess(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(computerSpaceAccessAtom(environmentId));
}
