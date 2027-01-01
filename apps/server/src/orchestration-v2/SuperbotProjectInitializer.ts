import { CommandId, ThreadId, type ProjectId } from "@t3tools/contracts/baseSchemas";
import type {
  ApplicationProjectCreatedEvent,
  ApplicationStoredEvent,
} from "@t3tools/contracts/applicationEvent";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ServerCommand } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { forkParked } from "../serverActivation.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const INITIALIZER_CURSOR = "superbot_project_initializer";

export function projectSuperbotThreadId(projectId: ProjectId): ThreadId {
  return ThreadId.make(`superbot:project:${projectId}`);
}

function projectSuperbotThreadTitle(projectTitle: string): string {
  const trimmed = projectTitle.trim();
  return trimmed.length > 0 ? `Superbot · ${trimmed}` : "Superbot";
}

function preferredSuperbotModelSelection(
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  for (const provider of providers) {
    if (!provider.enabled || provider.status === "disabled" || provider.models.length === 0) {
      continue;
    }
    if (provider.driver !== "antigravity") continue;
    const neon =
      provider.models.find((candidate) => candidate.slug === "gemini-4-neon") ??
      provider.models.find((candidate) => candidate.isDefault) ??
      provider.models[0];
    if (neon) {
      return {
        instanceId: provider.instanceId,
        model: neon.slug,
      };
    }
  }
  return null;
}

function fallbackProviderModelSelection(
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  for (const provider of providers) {
    if (!provider.enabled || provider.status === "disabled" || provider.models.length === 0) {
      continue;
    }
    const model = provider.models.find((candidate) => candidate.isDefault) ?? provider.models[0];
    if (model) {
      return {
        instanceId: provider.instanceId,
        model: model.slug,
      };
    }
  }
  return null;
}

function isProjectCreatedEvent(
  event: ApplicationStoredEvent,
): event is ApplicationProjectCreatedEvent {
  return "type" in event && event.type === "project.created";
}

export class SuperbotProjectInitializer extends Context.Service<
  SuperbotProjectInitializer,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: ApplicationStoredEvent) => Effect.Effect<void>;
  }
>()("t3/orchestration-v2/SuperbotProjectInitializer") {}

export function makeProjectCreatedHandler({
  dispatch,
  getThread,
  settings,
  getProviders,
}: {
  readonly dispatch: (
    command: Extract<OrchestrationV2ServerCommand, { type: "thread.create" }>,
  ) => Effect.Effect<
    unknown,
    Effect.Error<ReturnType<Orchestrator.OrchestratorV2Shape["dispatch"]>>
  >;
  readonly getThread: (
    id: ThreadId,
  ) => Effect.Effect<
    { readonly deletedAt: DateTime.Utc | null; readonly archivedAt: DateTime.Utc | null } | null,
    Effect.Error<ReturnType<ProjectionStore.ProjectionStoreV2["Service"]["getThread"]>>
  >;
  readonly settings: Pick<
    ServerSettings.ServerSettingsService["Service"],
    "getSettings" | "updateSettings"
  >;
  readonly getProviders: ProviderRegistry.ProviderRegistry["Service"]["getProviders"];
}) {
  const ensureForProject = Effect.fn("SuperbotProjectInitializer.ensureForProject")(
    function* (input: {
      readonly projectId: ProjectId;
      readonly title: string;
      readonly defaultModelSelection: ModelSelection | null;
    }) {
      const current = yield* settings.getSettings;
      const existingId = current.superbotThreadIdsByProject[input.projectId] ?? null;
      if (existingId !== null) {
        const existingThread = yield* getThread(existingId).pipe(Effect.orElseSucceed(() => null));
        if (
          existingThread !== null &&
          existingThread.deletedAt === null &&
          existingThread.archivedAt === null
        ) {
          return;
        }
      }

      const providers = yield* getProviders.pipe(Effect.orElseSucceed(() => []));
      const modelSelection =
        preferredSuperbotModelSelection(providers) ??
        input.defaultModelSelection ??
        current.defaultModelSelection ??
        current.fallbackModelSelection ??
        fallbackProviderModelSelection(providers);
      if (modelSelection === null) {
        yield* Effect.logInfo(
          "Skipping automatic project Superbot thread initialization until a default model is configured.",
          { projectId: input.projectId },
        );
        return;
      }

      const threadId = projectSuperbotThreadId(input.projectId);
      const commandId = CommandId.make(`superbot:project-init:${input.projectId}`);
      yield* dispatch({
        type: "thread.create",
        commandId,
        threadId,
        projectId: input.projectId,
        title: projectSuperbotThreadTitle(input.title),
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "agent",
        creationSource: "server",
      });
      yield* settings.updateSettings({
        superbotThreadIdsByProject: { [input.projectId]: threadId },
      });
    },
  );

  const handle: SuperbotProjectInitializer["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (!isProjectCreatedEvent(event)) return;
      yield* ensureForProject({
        projectId: event.payload.projectId,
        title: event.payload.title,
        defaultModelSelection: event.payload.defaultModelSelection,
      });
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("superbot project initializer failed", {
            eventType: "type" in event ? event.type : event.event.type,
            cause,
          }),
        ),
      ),
  );

  return handle;
}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const eventStore = yield* OrchestrationEventStore.OrchestrationEventStore;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const sql = yield* SqlClient.SqlClient;

  const handle = makeProjectCreatedHandler({
    dispatch: engine.dispatch,
    getThread: projections.getThread,
    settings,
    getProviders: providerRegistry.getProviders,
  });

  const saveCursor = Effect.fn("SuperbotProjectInitializer.saveCursor")(function* (
    sequence: number,
  ) {
    const now = yield* DateTime.now;
    yield* sql`
      INSERT INTO orchestration_v2_projection_metadata
        (projection_name, schema_version, last_sequence, updated_at)
      VALUES (${INITIALIZER_CURSOR}, 1, ${sequence}, ${DateTime.formatIso(now)})
      ON CONFLICT (projection_name) DO UPDATE SET
        last_sequence = MAX(last_sequence, excluded.last_sequence),
        updated_at = excluded.updated_at
    `;
  });

  const start: SuperbotProjectInitializer["Service"]["start"] = () =>
    forkParked(
      Effect.gen(function* () {
        const [cursor] = yield* sql<{ readonly last_sequence: number }>`
          SELECT last_sequence FROM orchestration_v2_projection_metadata
          WHERE projection_name = ${INITIALIZER_CURSOR}
        `;
        const afterSequence =
          cursor?.last_sequence ?? (yield* eventStore.latestApplicationSequence);
        if (cursor === undefined) yield* saveCursor(afterSequence);
        yield* eventStore
          .streamApplicationEvents({ afterSequence })
          .pipe(
            Stream.runForEachArray((batch) =>
              Effect.forEach(
                batch,
                (event) => (isProjectCreatedEvent(event) ? handle(event) : Effect.void),
                { discard: true },
              ).pipe(Effect.andThen(saveCursor(batch[batch.length - 1]!.sequence))),
            ),
          );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("superbot project initializer event stream failed", { cause }),
        ),
      ),
    );

  return SuperbotProjectInitializer.of({ start, handle });
});

export const layer = Layer.effect(SuperbotProjectInitializer, make);
