import type { EnvironmentSpeechModel } from "@t3tools/contracts/speech";
import catalog from "./catalog.json" with { type: "json" };

/** Local engines: transcribe.cpp GGUF models (default) or TinyASR `.tzf` language packs. */
export type SpeechEngine = "transcribe-cpp" | "tinyasr";

/** A pinned, hash-verified file the model store can fetch and install. */
export type SpeechModelFile = {
  readonly id: string;
  readonly revision: string;
  readonly filename: string;
  readonly size: number;
  readonly sha256: string;
  /** Exact source when the file is not `huggingface.co/{id}/resolve/{revision}/{filename}`. */
  readonly url?: string;
};

export type SpeechModel = SpeechModelFile & {
  readonly name: string;
  readonly description: string;
  readonly languages: readonly string[];
  readonly accuracy: number;
  readonly speed: number;
  readonly benchmark: NonNullable<EnvironmentSpeechModel["benchmark"]>;
  readonly recommended: boolean;
  readonly supportsStreaming: boolean;
  readonly supportsLanguageDetection: boolean;
  readonly supportsTranslation: boolean;
  readonly engine?: SpeechEngine;
  /** Earlier upstream files of this model that stay usable, whoever installed them. */
  readonly superseded?: ReadonlyArray<Pick<SpeechModel, "size" | "sha256">>;
};

const SUPERSEDED_FILES: Readonly<Partial<Record<string, NonNullable<SpeechModel["superseded"]>>>> =
  {
    // Revision 5eaf945c, which catalogs installed before moving to a newer upstream revision.
    "handy-computer/whisper-large-v3-turbo-gguf": [
      {
        size: 886381760,
        sha256: "b2e30cc286bc9f3aba4db9099fc7403543497c05ce7100d0d83091ddfd25a183",
      },
      // Revision d222c9f6, which Hex installs. Same weights, but its metadata wrongly claims translation.
      {
        size: 886381824,
        sha256: "d5e65f2b0828802ae2c231673d31982cebe3a778c95d9494a9f3efee6bd17448",
      },
    ],
  };

/** Files every TinyASR language pack needs: the wasm engine and its Silero VAD weights. */
export type TinyAsrRuntime = {
  readonly wasm: SpeechModelFile;
  readonly vad: SpeechModelFile;
};

type CatalogModel = Omit<SpeechModel, "accuracy" | "speed">;
type Catalog = {
  readonly models: readonly CatalogModel[];
  /** Pinned TinyASR runtime; TinyASR catalog entries are offered only when it is present. */
  readonly tinyasr?: TinyAsrRuntime;
};
const speechCatalog = catalog as Catalog;

export const TINYASR_RUNTIME: TinyAsrRuntime | undefined = speechCatalog.tinyasr;

export const speechModelEngine = (model: Pick<SpeechModel, "engine">): SpeechEngine =>
  model.engine ?? "transcribe-cpp";

/** Companion files a model needs besides its own weights. */
export const speechModelRuntimeFiles = (
  model: Pick<SpeechModel, "engine">,
  runtime: TinyAsrRuntime | undefined = TINYASR_RUNTIME,
): readonly SpeechModelFile[] =>
  speechModelEngine(model) === "tinyasr" && runtime ? [runtime.wasm, runtime.vad] : [];

/** Drops TinyASR entries when the catalog does not pin a runtime to run them. */
const offeredSpeechModels = (
  models: readonly CatalogModel[],
  runtime: TinyAsrRuntime | undefined,
): readonly SpeechModel[] =>
  models
    .filter((model) => speechModelEngine(model) !== "tinyasr" || runtime !== undefined)
    // Scores remain required by the wire schema but are not displayed.
    .map((model) => ({
      ...model,
      ...(SUPERSEDED_FILES[model.id] ? { superseded: SUPERSEDED_FILES[model.id] } : {}),
      accuracy: 0,
      speed: 0,
    }));

export const SPEECH_MODELS: readonly SpeechModel[] = offeredSpeechModels(
  speechCatalog.models,
  TINYASR_RUNTIME,
);

export const DEFAULT_SPEECH_MODEL_ID = "handy-computer/parakeet-unified-en-0.6b-gguf";
export const getSpeechModel = (modelId: string): SpeechModel | undefined =>
  SPEECH_MODELS.find((model) => model.id === modelId);

export { effectiveSpeechLanguage } from "@t3tools/shared/speech";
