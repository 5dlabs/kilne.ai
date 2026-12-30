import {
  type EnvironmentId,
  type OpenClawCredentialInput,
  type OpenClawCredentialProvider,
  type OpenClawCredentialStatus,
  type ProviderInstanceId,
  type SecretReference,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import * as Redacted from "effect/Redacted";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { SecretSourceInput, type SecretSource } from "./SecretSourceInput";
import { SettingsRow, SettingsSection } from "./settingsLayout";

type Props = {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly secretSources: ReadonlyArray<SecretSource>;
  readonly readOnly: boolean;
};

function OpenClawCredentialRow({
  environmentId,
  instanceId,
  secretSources,
  readOnly,
  provider,
}: Props & { readonly provider: OpenClawCredentialProvider }) {
  const gt = useGT();
  const title = provider === "baseten" ? "Baseten" : "OpenRouter";
  const canManage = useAtomValue(
    serverEnvironment.manageOpenClawCredential.permissionAtom(environmentId),
  );
  const manage = useAtomCommand(serverEnvironment.manageOpenClawCredential, {
    reportDefect: false,
    reportFailure: false,
  });
  const [status, setStatus] = useState<typeof OpenClawCredentialStatus.Type>();
  const [draft, setDraft] = useState<string | SecretReference>("");
  const [valid, setValid] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const disabled = readOnly || !canManage || busy;

  async function run(action: OpenClawCredentialInput["action"]) {
    setBusy(true);
    setError(undefined);
    await (async () => {
      const result = await manage({
        environmentId,
        input: { instanceId, provider, action },
      });
      if (result._tag === "Success") {
        setStatus(result.value);
      } else {
        setStatus(undefined);
        setError(
          action.type === "status"
            ? gt`Keychain status unavailable.`
            : gt`Could not stage credential. Check its status before retrying.`,
        );
      }
    })().finally(() => {
      setBusy(false);
      if (action.type !== "status") {
        setDraft("");
        setValid(true);
      }
    });
  }

  return (
    <SettingsRow
      title={title}
      description={gt`Gateway configuration unconfirmed. Provider access unverified.`}
      status={
        status === undefined
          ? gt`Keychain status unchecked`
          : status.staged === null
            ? gt`Not configured in Kilne`
            : status.staged.source === "one-password"
              ? gt`Imported into Keychain`
              : gt`Saved in Keychain`
      }
    >
      {!readOnly && canManage ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => void run({ type: "status" })}
          >
            <T>Check Keychain status</T>
          </Button>
          {status?.staged === null ? (
            <>
              <SecretSourceInput
                aria-label={gt`${{ provider: title }} API key`}
                maxLength={8192}
                value={draft}
                sources={secretSources}
                disabled={disabled}
                onChange={(event) => setDraft(event.currentTarget.value)}
                onSecretChange={(source) => setDraft(source ?? "")}
                onValidityChange={setValid}
              />
              <Button
                size="sm"
                disabled={disabled || !valid || draft === ""}
                onClick={() => {
                  void run(
                    typeof draft === "string"
                      ? { type: "save", value: Redacted.make(draft) }
                      : { type: "import", reference: draft },
                  );
                }}
              >
                {typeof draft === "string" ? gt`Save to Keychain` : gt`Import to Keychain`}
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      {status?.staged ? (
        <p className="mt-2 break-all text-xs text-muted-foreground">
          <T>Gateway reference</T> <code>{status.staged.referenceId}</code>
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsRow>
  );
}

export function OpenClawCredentialsSection(props: Props) {
  const gt = useGT();
  const supported = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.openClawKeychainCredentials === true,
  );
  return (
    <SettingsSection title={gt`Gateway credentials`}>
      {supported ? (
        (["openrouter", "baseten"] as const).map((provider) => (
          <OpenClawCredentialRow
            {...props}
            provider={provider}
            key={`${props.environmentId}/${props.instanceId}/${provider}`}
            secretSources={props.secretSources.filter((source) => source.kind === "one_password")}
          />
        ))
      ) : (
        <SettingsRow
          title={gt`Baseten`}
          status={
            <span>
              <T>Not configured in Kilne</T>
            </span>
          }
          description={gt`Credential entry is pending Keychain integration. Baseten can be configured separately in the Gateway.`}
          control={<Input aria-label={gt`Baseten API key`} type="password" value="" disabled />}
        />
      )}
    </SettingsSection>
  );
}
