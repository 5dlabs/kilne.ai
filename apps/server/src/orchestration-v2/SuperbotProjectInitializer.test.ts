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
import { describe, expect } from "vite-plus/test";

import * as ServerSettings from "../serverSettings.ts";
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

        const handle = SuperbotProjectInitializer.makeProjectCreatedHandler({
          dispatch: (command) => Effect.sync(() => dispatched.push(command)),
          getProviders: Effect.succeed([]),
          getThread: () => Effect.succeed(null),
          settings: {
            getSettings: Effect.sync(() => currentSettings),
            updateSettings: (patch) =>
              Effect.sync(() => {
                settingPatches.push(patch);
                currentSettings = applyServerSettingsPatch(currentSettings, patch);
                return currentSettings;
              }),
          },
        });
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

        yield* handle(createdEvent);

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

        const handle = SuperbotProjectInitializer.makeProjectCreatedHandler({
          dispatch: (command) => Effect.sync(() => dispatched.push(command)),
          getProviders: Effect.succeed([]),
          getThread: (id) =>
            Effect.succeed(id === existingThreadId ? { deletedAt: null, archivedAt: null } : null),
          settings: yield* ServerSettings.ServerSettingsService.pipe(
            Effect.provide(
              ServerSettings.layerTest({
                superbotThreadIdsByProject: { [projectId]: existingThreadId },
              }),
            ),
          ),
        });
        yield* handle({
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
