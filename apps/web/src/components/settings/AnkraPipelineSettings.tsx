import {
  AuthSettingsWriteScope,
  DEFAULT_ANKRA_BASE_URL,
  type EnvironmentId,
  isSecretReference,
  type SecretReference,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentScope } from "../../state/session";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Switch } from "../ui/switch";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsScopeNotice } from "./SettingsScopeNotice";
import { useSearchableSetting } from "./settingsSearch";

export function AnkraPipelineSettingsSection() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { environment, scope } = useSettingsScope();
  if (scope.kind !== "environment" || !environment) {
    return (
      <SettingsSection title={gt`Ankra Pipelines`} id={searchableSetting("ankra-pipelines").id}>
        <SettingsScopeNotice target="environment">
          {gt`Choose one environment to configure its Ankra Pipelines integration.`}
        </SettingsScopeNotice>
      </SettingsSection>
    );
  }
  return (
    <AnkraPipelineSettingsForm
      key={environment.environmentId}
      environmentId={environment.environmentId}
      environmentLabel={environment.label}
    />
  );
}

function AnkraPipelineSettingsForm({
  environmentId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const ankra = useEnvironmentSettings(environmentId, (settings) => settings.ankra);
  const update = useUpdateEnvironmentSettings(environmentId);
  const save = (patch: ServerSettingsPatch) => void update(patch);
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const sources = useSecretSources(environmentId);
  const [tokenDraft, setTokenDraft] = useState<string | SecretReference>(
    isSecretReference(ankra.apiToken) ? ankra.apiToken : "",
  );
  const tokenSaved = isSecretReference(ankra.apiToken) || ankra.apiToken !== "";

  return (
    <SettingsSection title={gt`Ankra Pipelines (${{ environmentLabel }})`} id="ankra-pipelines">
      <SettingsRow
        title={gt`Enable Ankra Pipelines`}
        description={gt`Show runs, stage DAGs, logs, and dispatch tools for this environment.`}
        control={
          <Switch
            aria-label={gt`Enable Ankra Pipelines`}
            checked={ankra.enabled}
            disabled={!canManage}
            onCheckedChange={(checked) => save({ ankra: { enabled: checked } })}
          />
        }
      />

      <SettingsRow
        title={gt`Ankra API base URL`}
        description={gt`Base URL of your Ankra portal and API instance.`}
        control={
          <DraftInput
            aria-label={gt`Ankra API base URL`}
            size="sm"
            font="mono"
            className="max-w-72"
            placeholder={DEFAULT_ANKRA_BASE_URL}
            value={ankra.baseUrl}
            disabled={!canManage}
            spellCheck={false}
            onCommit={(next) => {
              const trimmed = next.trim();
              save({ ankra: { baseUrl: trimmed || DEFAULT_ANKRA_BASE_URL } });
            }}
          />
        }
      />

      <SettingsRow
        title={gt`Ankra API token`}
        description={gt`Token saved on this environment; used before ANKRA_API_TOKEN or Ankra CLI login.`}
        control={
          <div className="flex min-w-0 max-w-80 items-start gap-1.5">
            <SecretSourceInput
              aria-label={gt`Ankra API token`}
              size="sm"
              value={tokenDraft}
              sources={sources}
              configured={tokenSaved && !isSecretReference(ankra.apiToken)}
              disabled={!canManage}
              onCommit={(next) => {
                setTokenDraft("");
                if (next.trim()) save({ ankra: { apiToken: next.trim() } });
              }}
              onSecretChange={(secret) => {
                setTokenDraft(secret ?? "");
                save({ ankra: { apiToken: secret ?? "" } });
              }}
            />
            {tokenSaved ? (
              <Button
                type="button"
                size="xs"
                variant="ghost-destructive"
                disabled={!canManage}
                onClick={() => {
                  setTokenDraft("");
                  save({ ankra: { apiToken: "" } });
                }}
              >
                <T>Remove</T>
              </Button>
            ) : null}
          </div>
        }
      />
    </SettingsSection>
  );
}
