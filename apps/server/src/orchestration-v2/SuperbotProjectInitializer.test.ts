import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { EventId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  type ServerSettings as ServerSettingsType,
  type ServerSettingsPatch,
} from "@t3tools/contracts/settings";
import { type ApplicationStoredEvent } from "@t3tools/contracts/applicationEvent";
import { type OrchestrationV2ServerCommand } from "@t3tools/contracts/orchestrationV2";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect } from "vite-plus/test";

import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";
import * as SuperbotProjectInitializer from "./SuperbotProjectInitializer.ts";

describe("SuperbotProjectInitializer", () => {
  it.effect(
    "creates an isolated Superbot thread and saves superbotThreadIdsByProject on project.created",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("project-infra");
        const dispatched: Array<OrchestrationV2ServerCommand> = [];
        const settingPatches: Array<ServerSettingsPatch> = [];
        let currentSettings: ServerSettingsType = {
          ...DEFAULT_SERVER_SETTINGS,
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4-mini",
          },
        };

        const testLayer = SuperbotProjectInitializer.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(Orchestrator.OrchestratorV2)({
                dispatch: (command) =>
                  Effect.sync(() => {
                    dispatched.push(command);
                  }) as never,
              }),
              Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({
                eventLogId: "test",
                holdsCursor: () => true,
                latestApplicationSequence: Effect.succeed(0),
              }),
              Layer.mock(ProjectionStore.ProjectionStoreV2)({
                getThread: () => Effect.fail("not-found" as never),
              }),
              Layer.mock(ServerSettings.ServerSettingsService)({
                getSettings: Effect.sync(() => currentSettings),
                updateSettings: (patch) =>
                  Effect.sync(() => {
                    settingPatches.push(patch);
                    currentSettings = applyServerSettingsPatch(currentSettings, patch);
                    return currentSettings;
                  }),
              }),
              Layer.mock(ProviderRegistry.ProviderRegistry)({
                getProviders: Effect.succeed([]),
              }),
              Layer.succeed(SqlClient.SqlClient, {} as SqlClient.SqlClient),
            ),
          ),
        );

        const initializer = yield* SuperbotProjectInitializer.SuperbotProjectInitializer.pipe(
          Effect.provide(testLayer),
        );
        const createdEvent: ApplicationStoredEvent = {
          sequence: 1,
          eventId: EventId.make("evt-project-created-1"),
          aggregateKind: "project",
          aggregateId: projectId,
          type: "project.created",
          occurredAt: "2026-12-03T12:00:00.000Z",
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          payload: {
            projectId,
            title: "infrastructure",
            workspaceRoot: "/Users/edge/infrastructure",
            defaultModelSelection: null,
            faviconPath: null,
            projectIcon: null,
            scripts: [],
            createdAt: "2026-12-03T12:00:00.000Z",
            updatedAt: "2026-12-03T12:00:00.000Z",
          },
        };

        yield* initializer.handle(createdEvent);

        const expectedThreadId = SuperbotProjectInitializer.projectSuperbotThreadId(projectId);
        expect(dispatched).toHaveLength(1);
        expect(dispatched[0]).toMatchObject({
          type: "thread.create",
          threadId: expectedThreadId,
          projectId,
          title: "Superbot · infrastructure",
          runtimeMode: "full-access",
          interactionMode: "default",
          createdBy: "agent",
          creationSource: "server",
        });
        expect(settingPatches).toEqual([
          {
            superbotThreadIdsByProject: { [projectId]: expectedThreadId },
          },
        ]);
      }),
  );

  it.effect(
    "skips creating a duplicate thread when the project already maps to an active Superbot thread",
    () =>
      Effect.gen(function* () {
        const projectId = ProjectId.make("project-existing");
        const existingThreadId = ThreadId.make("thread-superbot-existing");
        const dispatched: Array<OrchestrationV2ServerCommand> = [];

        const testLayer = SuperbotProjectInitializer.layer.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(Orchestrator.OrchestratorV2)({
                dispatch: (command) =>
                  Effect.sync(() => {
                    dispatched.push(command);
                  }) as never,
              }),
              Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({
                eventLogId: "test",
                holdsCursor: () => true,
                latestApplicationSequence: Effect.succeed(0),
              }),
              Layer.mock(ProjectionStore.ProjectionStoreV2)({
                getThread: () =>
                  Effect.succeed({
                    id: existingThreadId,
                    deletedAt: null,
                    archivedAt: null,
                  } as never),
              }),
              Layer.mock(ServerSettings.ServerSettingsService)({
                getSettings: Effect.succeed({
                  ...DEFAULT_SERVER_SETTINGS,
                  superbotThreadIdsByProject: { [projectId]: existingThreadId },
                }),
              }),
              Layer.mock(ProviderRegistry.ProviderRegistry)({
                getProviders: Effect.succeed([]),
              }),
              Layer.succeed(SqlClient.SqlClient, {} as SqlClient.SqlClient),
            ),
          ),
        );

        const initializer = yield* SuperbotProjectInitializer.SuperbotProjectInitializer.pipe(
          Effect.provide(testLayer),
        );
        yield* initializer.handle({
          sequence: 2,
          eventId: EventId.make("evt-project-created-2"),
          aggregateKind: "project",
          aggregateId: projectId,
          type: "project.created",
          occurredAt: "2026-12-03T12:00:00.000Z",
          commandId: null,
          causationEventId: null,
          correlationId: null,
          metadata: {},
          payload: {
            projectId,
            title: "existing",
            workspaceRoot: "/Users/edge/existing",
            defaultModelSelection: null,
            faviconPath: null,
            projectIcon: null,
            scripts: [],
            createdAt: "2026-12-03T12:00:00.000Z",
            updatedAt: "2026-12-03T12:00:00.000Z",
          },
        });

        expect(dispatched).toHaveLength(0);
      }),
  );
});
