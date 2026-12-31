import { vi } from "vite-plus/test";

const linked = new Set(["ExpoBlur", "ExpoImage"]);

export function setLinkedExpoModules(names: readonly string[]) {
  linked.clear();
  for (const name of names) linked.add(name);
}

vi.mock("expo", () => ({
  Platform: { OS: "ios" },
  requireNativeModule: (name: string) => {
    switch (name) {
      case "ExpoCrypto":
        return {
          randomUUID: () => "00000000-0000-4000-8000-000000000001",
          getRandomValues: (bytes: Uint8Array<ArrayBuffer>) =>
            globalThis.crypto.getRandomValues(bytes),
          digestAsync: (algorithm: string, bytes: ArrayBuffer) =>
            globalThis.crypto.subtle.digest(algorithm, bytes),
        };
      case "ExpoCryptoAES": {
        // Expo Crypto extends these native classes when the module loads.
        function UnavailableAES(): never {
          throw new Error("Native AES is unavailable in the composer test environment");
        }
        return { EncryptionKey: UnavailableAES, SealedData: UnavailableAES };
      }
      case "ExpoSecureStore":
        return {
          getValueWithKeyAsync: async () => null,
          setValueWithKeyAsync: async () => {},
          deleteValueWithKeyAsync: async () => {},
        };
      default:
        return {};
    }
  },
  requireNativeView: (name: string) => {
    if (!linked.has(name))
      throw new Error("requireNativeView must not be called when native module is absent");
    return "MockNativeView";
  },
  requireOptionalNativeModule: (name: string) =>
    name === "ExpoHaptics"
      ? { impactAsync: async () => {}, selectionAsync: async () => {} }
      : linked.has(name)
        ? {}
        : null,
}));
vi.mock("expo-constants", () => ({ default: { expoConfig: {} } }));
