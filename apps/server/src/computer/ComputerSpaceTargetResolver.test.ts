import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Redacted from "effect/Redacted";

import {
  ComputerSpaceTargetResolver,
  DEFAULT_OPERATOR_LOOPBACK_ORIGIN,
  layerFromEnv,
  makeManualTarget,
  makeOperatorTarget,
  parseSpaceOrigin,
} from "./ComputerSpaceTargetResolver.ts";

const TOKEN = "space-token-must-stay-server-side";

const resolveWith = (env: Record<string, string>) =>
  ComputerSpaceTargetResolver.use((resolver) => resolver.resolve).pipe(
    Effect.provide(
      layerFromEnv.pipe(
        Layer.provide(NodeServices.layer),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env }))),
      ),
    ),
  );

describe("ComputerSpaceTargetResolver", () => {
  it("accepts https and loopback http origins only", () => {
    expect(parseSpaceOrigin("https://space.test/mcp")).toEqual(Option.some("https://space.test"));
    expect(parseSpaceOrigin("http://127.0.0.1:3211")).toEqual(Option.some("http://127.0.0.1:3211"));
    expect(parseSpaceOrigin("http://space.test:443")).toEqual(Option.none());
    expect(parseSpaceOrigin("https://user:pass@space.test")).toEqual(Option.none());
    expect(parseSpaceOrigin("not a url")).toEqual(Option.none());
  });

  it("refuses an empty token or missing operator coordinates", () => {
    expect(makeManualTarget({ url: "https://space.test", token: Redacted.make("  ") })).toEqual(
      Option.none(),
    );
    expect(
      makeOperatorTarget({
        namespace: "omarchy-spaces",
        spaceName: "  ",
        token: Redacted.make(TOKEN),
      }),
    ).toEqual(Option.none());
  });

  it.effect("resolves the manual target from the environment, keeping the token redacted", () =>
    Effect.gen(function* () {
      const resolved = yield* resolveWith({
        T3CODE_COMPUTER_SPACE_URL: "https://omarchy-space-01.example.test",
        T3CODE_COMPUTER_SPACE_TOKEN: TOKEN,
      });
      const value = Option.getOrThrow(resolved);
      expect(value.target).toEqual({
        kind: "manual",
        id: "manual",
        label: "omarchy-space-01.example.test",
        origin: "https://omarchy-space-01.example.test",
        displayId: "Virtual-1",
      });
      expect(Redacted.value(value.token)).toBe(TOKEN);
      expect(JSON.stringify(value)).not.toContain(TOKEN);
      expect(String(value.token)).not.toContain(TOKEN);
    }),
  );

  it.effect(
    "resolves an operator target on loopback from namespace, space name, and token file",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-cs-token-" });
        const tokenPath = path.join(dir, "env-token");
        yield* fs.writeFileString(tokenPath, `${TOKEN}\n`);
        const resolved = yield* ComputerSpaceTargetResolver.use(
          (resolver) => resolver.resolve,
        ).pipe(
          Effect.provide(
            layerFromEnv.pipe(
              Layer.provide(NodeServices.layer),
              Layer.provide(
                ConfigProvider.layer(
                  ConfigProvider.fromEnv({
                    env: {
                      T3CODE_COMPUTER_SPACE_NAMESPACE: "omarchy-spaces",
                      T3CODE_COMPUTER_SPACE_NAME: "omarchy-dev-01",
                      T3CODE_COMPUTER_SPACE_LABEL: "Omarchy Dev 01",
                      T3CODE_COMPUTER_SPACE_TOKEN_FILE: tokenPath,
                    },
                  }),
                ),
              ),
            ),
          ),
        );
        const value = Option.getOrThrow(resolved);
        expect(value.target).toEqual({
          kind: "operator",
          id: "omarchy-spaces/omarchy-dev-01",
          label: "Omarchy Dev 01",
          origin: DEFAULT_OPERATOR_LOOPBACK_ORIGIN,
          displayId: "Virtual-1",
          namespace: "omarchy-spaces",
          spaceName: "omarchy-dev-01",
        });
        expect(Redacted.value(value.token)).toBe(TOKEN);
        expect(JSON.stringify(value)).not.toContain(TOKEN);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("is unconfigured without both the url and the token", () =>
    Effect.gen(function* () {
      expect(yield* resolveWith({})).toEqual(Option.none());
      expect(yield* resolveWith({ T3CODE_COMPUTER_SPACE_URL: "https://space.test" })).toEqual(
        Option.none(),
      );
      expect(
        yield* resolveWith({
          T3CODE_COMPUTER_SPACE_URL: "http://space.test",
          T3CODE_COMPUTER_SPACE_TOKEN: TOKEN,
        }),
      ).toEqual(Option.none());
    }),
  );
});
