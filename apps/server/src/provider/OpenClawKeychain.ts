// oxlint-disable effecttsgo/node-builtin-import -- The Keychain account derives from a host-local namespace.
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import type { OpenClawCredentialProvider } from "@t3tools/contracts";

const service = "com.t3tools.openclaw.gateway-credentials";
const referencePattern = /^(openrouter|baseten)\/([a-f0-9]{64})\/([a-f0-9-]{36})$/;

const Credential = Schema.Struct({
  referenceId: Schema.String,
  source: Schema.Literals(["manual", "one-password"]),
  value: Schema.String,
});
export type Credential = typeof Credential.Type;
const decodeKeychainRecord = Schema.decodeUnknownSync(Credential);

export const keychainAccount = (
  stateDir: string,
  instanceId: string,
  provider: OpenClawCredentialProvider,
) =>
  `${provider}/${NodeCrypto.createHash("sha256")
    .update(JSON.stringify([stateDir, instanceId]))
    .digest("hex")}`;

export const createCredentialReference = (account: string) =>
  `${account}/${NodeCrypto.randomUUID()}`;

export function isValidCredential(value: string): boolean {
  return value.length > 0 && value.length <= 8192 && /^[\x21-\x7e]+$/.test(value);
}

function decodeCredential(record: string): Credential {
  const credential = decodeKeychainRecord(JSON.parse(record));
  if (!referencePattern.test(credential.referenceId) || !isValidCredential(credential.value)) {
    throw new Error("Invalid OpenClaw Keychain record.");
  }
  return credential;
}

async function openKeychainEntry(account: string) {
  // @ts-expect-error -- Optional native keyring dependency provided by host runtimes (e.g. Desktop).
  const { AsyncEntry } = await import("@napi-rs/keyring");
  return new AsyncEntry(service, account);
}

export const openClawKeychain = {
  async read(account: string): Promise<Credential | undefined> {
    const raw = await (await openKeychainEntry(account)).getPassword();
    if (raw === undefined || raw === null) return undefined;
    const credential = decodeCredential(raw);
    if (!credential.referenceId.startsWith(`${account}/`)) {
      throw new Error("OpenClaw Keychain record does not match its account.");
    }
    return credential;
  },
  async write(account: string, credential: Credential): Promise<void> {
    await (await openKeychainEntry(account)).setPassword(JSON.stringify(credential));
  },
};

export async function resolveOpenClawExecSecret(
  providerAlias: string,
  referenceId: string,
  request: unknown,
  read = openClawKeychain.read,
) {
  const match = referencePattern.exec(referenceId);
  if (
    !match ||
    providerAlias !== `t3-openclaw-${match[1]}` ||
    !request ||
    typeof request !== "object" ||
    !("protocolVersion" in request) ||
    request.protocolVersion !== 1 ||
    !("provider" in request) ||
    request.provider !== providerAlias ||
    !("ids" in request) ||
    !Array.isArray(request.ids) ||
    request.ids.length !== 1 ||
    request.ids[0] !== referenceId
  ) {
    throw new Error("Invalid OpenClaw credential request.");
  }
  const credential = await read(`${match[1]}/${match[2]}`);
  if (!credential || credential.referenceId !== referenceId) {
    throw new Error("OpenClaw credential is unavailable.");
  }
  return { protocolVersion: 1, values: { [referenceId]: credential.value } };
}
