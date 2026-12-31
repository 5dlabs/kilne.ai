import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Connectivity from "./connectivity.ts";
import * as ConnectionWakeups from "./wakeups.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Fiber from "effect/Fiber";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestClock from "effect/testing/TestClock";

import * as RemoteEnvironmentAuthorization from "../authorization/service.ts";
import * as RpcSession from "../rpc/session.ts";
import { BearerConnectionProfile, type ConnectionCatalogEntry } from "./catalog.ts";
import * as ConnectionDriver from "./driver.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  SshConnectionTarget,
  type PreparedConnection,
} from "./model.ts";
import * as ConnectionResolver from "./resolver.ts";
import { connectionRouteId } from "./routes.ts";

const sshTarget = (connectionId: string) =>
  new SshConnectionTarget({
    environmentId: EnvironmentId.make("environment-1"),
    label: "Test environment",
    connectionId,
  });

const ENTRY: ConnectionCatalogEntry = {
  target: sshTarget("ssh-first"),
  profile: Option.none(),
  enabled: true,
  alternateRoutes: [{ target: sshTarget("ssh-second"), profile: Option.none() }],
};

const DESCRIPTOR = {
  environmentId: ENTRY.target.environmentId,
  label: ENTRY.target.label,
  platform: { os: "linux", arch: "x64" },
  serverVersion: "0.0.0-test",
  capabilities: { repositoryIdentity: true },
};

describe("ConnectionDriver", () => {
  it.effect("reports preparing before each route it prepares", () =>
    Effect.gen(function* () {
      const stages = yield* Ref.make<ReadonlyArray<string>>([]);
      const driver = yield* ConnectionDriver.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(Connectivity.Connectivity, {
              status: Effect.succeed("online" as const),
              changes: Stream.never,
            }),
            Layer.succeed(ConnectionWakeups.ConnectionWakeups, { changes: Stream.never }),
            Layer.mock(ConnectionResolver.ConnectionResolver)({
              prepare: (entry) =>
                Effect.succeed({
                  environmentId: entry.target.environmentId,
                  label: entry.target.label,
                  httpBaseUrl: "http://127.0.0.1:1",
                  socketUrl: "ws://127.0.0.1:1/ws",
                  httpAuthorization: null,
                  target: entry.target,
                } satisfies PreparedConnection),
            }),
            Layer.mock(RpcSession.RpcSessionFactory)({
              connect: () =>
                Effect.fail(
                  new ConnectionTransientError({ reason: "transport", detail: "Socket closed." }),
                ),
            }),
            Layer.mock(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization)({}),
            // SSH routes have no HTTP check, so the driver never sends a request.
            FetchHttpClient.layer,
          ),
        ),
      );

      yield* driver
        .connect(ENTRY, (progress) => Ref.update(stages, (all) => [...all, progress.stage]))
        .pipe(Effect.scoped, Effect.flip);

      expect(yield* Ref.get(stages)).toEqual([
        "preparing",
        "preparing",
        "opening",
        "preparing",
        "opening",
      ]);
    }),
  );

  it.effect.each([
    {
      httpBaseUrl: "https://omarchy.example.ts.net/",
      answersAfter: "4 seconds",
      multiple: false,
      late: true,
    },
    {
      httpBaseUrl: "https://omarchy.example.ts.net/",
      answersAfter: "7 seconds",
      multiple: false,
      late: false,
    },
    {
      httpBaseUrl: "http://192.168.1.10:3773/",
      answersAfter: "4 seconds",
      multiple: false,
      late: false,
    },
    {
      httpBaseUrl: "https://omarchy.example.ts.net/",
      answersAfter: "4 seconds",
      multiple: true,
      late: false,
    },
  ] as const)("checks $httpBaseUrl after $answersAfter with multiple probes $multiple", (input) =>
    Effect.gen(function* () {
      const target = new BearerConnectionTarget({
        environmentId: ENTRY.target.environmentId,
        label: ENTRY.target.label,
        connectionId: "bearer",
      });
      const route = {
        target,
        profile: Option.some(
          new BearerConnectionProfile({
            connectionId: target.connectionId,
            environmentId: target.environmentId,
            label: target.label,
            httpBaseUrl: input.httpBaseUrl,
            wsBaseUrl: input.httpBaseUrl.replace("http", "ws"),
          }),
        ),
      };
      const attempted: string[] = [];
      const driver = yield* ConnectionDriver.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(Connectivity.Connectivity, {
              status: Effect.succeed("online" as const),
              changes: Stream.never,
            }),
            Layer.succeed(ConnectionWakeups.ConnectionWakeups, { changes: Stream.never }),
            Layer.mock(ConnectionResolver.ConnectionResolver)({
              prepare: (entry) =>
                Effect.suspend(() => {
                  attempted.push(connectionRouteId(entry.target));
                  return Effect.fail(
                    new ConnectionTransientError({ reason: "transport", detail: "offline" }),
                  );
                }),
            }),
            Layer.mock(RpcSession.RpcSessionFactory)({}),
            Layer.mock(RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization)({
              rememberCheckedDescriptor: () => Effect.void,
            }),
            Layer.succeed(
              HttpClient.HttpClient,
              HttpClient.make((request) =>
                Effect.sleep(
                  request.url.includes("second.example.test") ? "2 seconds" : input.answersAfter,
                ).pipe(Effect.as(HttpClientResponse.fromWeb(request, Response.json(DESCRIPTOR)))),
              ),
            ),
          ),
        ),
      );
      const checking = yield* Effect.forkChild(
        driver.preflight({ ...route, enabled: true, alternateRoutes: [] }, route),
      );
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(checking)).toBe("silent");
      yield* TestClock.adjust("5 minutes");
      const next = yield* Effect.forkChild(
        driver.preflight({ ...route, enabled: true, alternateRoutes: [] }, route),
      );
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(next)).toBe("silent");
      expect(attempted).toEqual([]);
      // SSH fails quickly. Only a late, answering HTTPS route should get a second attempt.
      const second = {
        target: new BearerConnectionTarget({
          environmentId: target.environmentId,
          label: target.label,
          connectionId: "second",
        }),
        profile: Option.some(
          new BearerConnectionProfile({
            connectionId: "second",
            environmentId: target.environmentId,
            label: target.label,
            httpBaseUrl: "https://second.example.test/",
            wsBaseUrl: "wss://second.example.test/",
          }),
        ),
      };
      const connecting = yield* Effect.forkChild(
        driver
          .connect(
            {
              ...route,
              enabled: true,
              alternateRoutes: [
                ...(input.multiple ? [second] : []),
                { target: sshTarget("fallback"), profile: Option.none() },
              ],
            },
            () => Effect.void,
          )
          .pipe(Effect.scoped, Effect.flip),
      );
      yield* TestClock.adjust("3 seconds");
      if (input.multiple) expect(attempted).toEqual(["fallback", "second"]);
      yield* TestClock.adjust("7 seconds");
      yield* Fiber.join(connecting);
      expect(attempted).toEqual(
        input.multiple
          ? ["fallback", "second"]
          : input.late
            ? ["fallback", "bearer"]
            : ["fallback"],
      );
    }),
  );
});
