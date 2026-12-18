import { ListRow } from "../../components/ui/ListRow";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAuth } from "@clerk/expo";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import {
  formatVirtualMachinePhaseLabel,
  parseVirtualMachineProvisioningInput,
  provisionVirtualMachine,
  VIRTUAL_MACHINE_PRESETS,
  type VirtualMachinePresetId,
  type VirtualMachineProvisioningPhase,
} from "@t3tools/client-runtime/virtual-machine-provisioning";
import { useEffect, useRef, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { cn } from "../../lib/cn";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { AppText as Text, AppTextInput, type AppTextInputProps } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { FrostedCutout } from "../../components/ui/FrostedCutout";
import { NativeSwitch } from "../../components/ui/NativeSwitch";
import { buildPairingUrl, extractPairingUrlFromQrPayload, parsePairingUrl } from "./pairing";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { SymbolView } from "../../components/ui/AppSymbol";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { CloudEnvironmentRows } from "./CloudEnvironmentRows";
import { autoConnectReport, devAutoConnectAttemptAtom } from "./devAutoConnect";
import { splitEnvironmentSections } from "./environmentSections";
import { leaveSettingsPage } from "../settings/settings-navigation";
import { workspaceHasColumns } from "../layout/workspace/workspace-selection-store";

type ConnectionsNewRouteParams = {
  readonly mode?: string;
  readonly pairingUrl?: string;
  readonly autoConnect?: string;
  readonly routeFor?: EnvironmentId;
};

export function ConnectionsNewRouteScreen({
  route,
}: StaticScreenProps<ConnectionsNewRouteParams | undefined>) {
  const params = route.params ?? {};
  // Dev-only prefill prevents production links from supplying an attacker-chosen host and token.
  const routePairingUrl = __DEV__ ? (params.pairingUrl?.trim() ?? "") : "";
  // A new prefill link replaces whatever the form held.
  return (
    <PairingForm
      key={routePairingUrl}
      routePairingUrl={routePairingUrl}
      routeFor={params.routeFor}
    />
  );
}

function PairingForm({
  routePairingUrl,
  routeFor,
}: {
  readonly routePairingUrl: string;
  readonly routeFor: EnvironmentId | undefined;
}) {
  const { connectionPairingUrl, onChangeConnectionPairingUrl, onConnectPress } =
    useRemoteConnections();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const [initialPairing] = useState(() => parsePairingUrl(routePairingUrl || connectionPairingUrl));
  const [hostInput, setHostInput] = useState(initialPairing.host);
  const [codeInput, setCodeInput] = useState(initialPairing.code);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // The user's own edit or submit dismisses the dev auto-connect report.
  const [ownAttempt, setOwnAttempt] = useState(false);
  const autoConnect = autoConnectReport(
    useAtomValue(devAutoConnectAttemptAtom),
    routePairingUrl,
    ownAttempt,
  );
  const connecting = isSubmitting || autoConnect.connecting;
  const pairingConnectionError = submitError ?? autoConnect.error;
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const screenFocused = useIsFocused();
  const [scannerLocked, setScannerLocked] = useState(false);
  // A good scan parks the camera so it can't re-read the code over later edits.
  const [scanComplete, setScanComplete] = useState(false);

  const headerIconColor = useUniwindTheme()["--color-icon"];

  const connectDisabled = connecting || hostInput.trim().length === 0;

  const clearError = () => {
    setSubmitError(null);
    setOwnAttempt(true);
  };

  const handleHostChange = (value: string) => {
    setHostInput(value);
    clearError();
  };

  const handleCodeChange = (value: string) => {
    setCodeInput(value);
    clearError();
  };

  const handleScanPress = async () => {
    const permission = await requestCameraPermission();
    if (permission.granted) {
      setScanComplete(false);
      return;
    }
    if (permission.canAskAgain) return;
    Dialog.alert(
      "Camera access needed",
      "Camera access was denied for this app. Open Settings to enable it.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Open Settings", onPress: () => void Linking.openSettings() },
      ],
    );
  };

  const handleQrScan = ({ data }: { readonly data: string }) => {
    if (scannerLocked) {
      return;
    }

    setScannerLocked(true);

    try {
      const pairingUrl = extractPairingUrlFromQrPayload(data);
      const { host, code } = parsePairingUrl(pairingUrl);
      setHostInput(host);
      setCodeInput(code);
      onChangeConnectionPairingUrl(pairingUrl);
      setScanComplete(true);
      setScannerLocked(false);
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Dialog.alert(
        "Invalid QR code",
        error instanceof Error ? error.message : "Scanned QR code was not recognized.",
      );
      setTimeout(() => {
        setScannerLocked(false);
      }, 600);
    }
  };

  const handleSubmit = async () => {
    const pairingUrl = buildPairingUrl(hostInput, codeInput);
    setOwnAttempt(true);
    setSubmitError(null);
    setIsSubmitting(true);
    onChangeConnectionPairingUrl(pairingUrl);
    const outcome = await onConnectPress(pairingUrl, routeFor);
    setIsSubmitting(false);
    setSubmitError(outcome.error);
    void Haptics.notificationAsync(
      outcome.ok
        ? Haptics.NotificationFeedbackType.Success
        : Haptics.NotificationFeedbackType.Error,
    );
    if (outcome.ok) {
      // Replacing with Home would nest it inside any sheet below; return to the opener.
      if (!navigation.canGoBack()) {
        navigation.dispatch(StackActions.replace("Home"));
      } else {
        // Added from the Settings list, the new environment shows on Environments.
        leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
      }
    }
  };

  return (
    <SettingsScreen
      title="Add environment"
      actions={[
        {
          accessibilityLabel: connecting ? "Connecting" : "Add environment",
          loading: connecting,
          icon: "checkmark",
          tintColor: headerIconColor,
          disabled: connectDisabled,
          onPress: () => {
            void handleSubmit();
          },
        },
      ]}
    >
      <ScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentInset={{ bottom: Math.max(insets.bottom, 18) + 18 }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 4,
        }}
      >
        <View collapsable={false} className="gap-6.5">
          <PairingScanCard
            cameraActive={cameraPermission?.granted === true && screenFocused && !scanComplete}
            onScan={handleQrScan}
            onScanPress={() => {
              void handleScanPress();
            }}
          />

          <View collapsable={false} className="gap-2">
            <Text className="px-4 text-sm font-t3-medium text-foreground-muted">Or enter it</Text>
            <View
              collapsable={false}
              className={cn(
                "overflow-hidden rounded-[26px] border-continuous border bg-grouped-card",
                pairingConnectionError ? "border-danger-foreground" : "border-transparent",
              )}
            >
              <PairingInputRow
                label="Address"
                keyboardType="url"
                placeholder="192.168.1.100:3773"
                value={hostInput}
                onChangeText={handleHostChange}
              />
              <View className="ml-4 border-t border-border-subtle" />
              <PairingInputRow
                label="Code"
                placeholder="Pairing code"
                returnKeyType="go"
                value={codeInput}
                onChangeText={handleCodeChange}
                onSubmitEditing={() => {
                  if (!connectDisabled) void handleSubmit();
                }}
              />
            </View>
            <Text
              accessibilityLiveRegion="polite"
              className={cn(
                "px-4 text-sm leading-normal",
                pairingConnectionError ? "text-danger-foreground" : "text-foreground-muted",
              )}
            >
              {pairingConnectionError ??
                "For machines on your local network or tailnet. The machine keeps its own provider credentials."}
            </Text>
          </View>

          <VirtualMachineProvisionSection
            routeFor={routeFor}
            onPaired={() => {
              if (!navigation.canGoBack()) {
                navigation.dispatch(StackActions.replace("Home"));
              } else {
                leaveSettingsPage(navigation, workspaceHasColumns(), "SettingsEnvironments");
              }
            }}
          />

          {hasCloudPublicConfig() ? <T3ConnectSection /> : null}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

const SCAN_CARD_HEIGHT = 250;
const SCAN_RETICLE_SIZE = 150;
const SCAN_RETICLE_TOP = 36;
const SCAN_RETICLE_RADIUS = 28;

function PairingScanCard(props: {
  readonly cameraActive: boolean;
  readonly onScan: (result: { readonly data: string }) => void;
  readonly onScanPress: () => void;
}) {
  const light = useAppearancePreferences().themeAppearance === "light";
  return (
    <Pressable
      accessibilityRole={props.cameraActive ? undefined : "button"}
      accessibilityLabel={props.cameraActive ? undefined : "Scan QR code"}
      disabled={props.cameraActive}
      onPress={props.onScanPress}
      className={cn(
        "overflow-hidden rounded-[26px] border-continuous",
        light ? "bg-white" : "bg-black",
      )}
      style={{ height: SCAN_CARD_HEIGHT }}
    >
      <Svg accessibilityElementsHidden height="100%" style={StyleSheet.absoluteFill} width="100%">
        <Defs>
          <RadialGradient id="pairing-scan-backdrop" cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={light ? "#f4f4f5" : "#2e2e2e"} />
            <Stop offset="100%" stopColor={light ? "#d9d9dc" : "#0e0e0e"} />
          </RadialGradient>
        </Defs>
        <Rect fill="url(#pairing-scan-backdrop)" height="100%" width="100%" />
      </Svg>

      {props.cameraActive ? (
        <>
          <CameraView
            active
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={props.onScan}
            style={StyleSheet.absoluteFill}
          />
          <FrostedCutout
            cutoutTop={SCAN_RETICLE_TOP}
            cutoutWidth={SCAN_RETICLE_SIZE}
            cutoutHeight={SCAN_RETICLE_SIZE}
            cutoutRadius={SCAN_RETICLE_RADIUS}
            appearance={light ? "light" : "dark"}
          />
        </>
      ) : null}

      <View
        pointerEvents="none"
        className="absolute inset-x-0 items-center gap-3.5"
        style={{ top: SCAN_RETICLE_TOP }}
      >
        <View
          className={cn(
            "items-center justify-center gap-2 border-continuous border-[3px]",
            light ? "border-black/70" : "border-white/80",
          )}
          style={{
            borderRadius: SCAN_RETICLE_RADIUS,
            height: SCAN_RETICLE_SIZE,
            width: SCAN_RETICLE_SIZE,
          }}
        >
          {props.cameraActive ? null : (
            <>
              <SymbolView
                name="qrcode.viewfinder"
                size={44}
                tintColorClassName={light ? "accent-black/60" : "accent-white/70"}
                type="monochrome"
                weight="light"
              />
              <Text
                className={cn("font-t3-medium text-sm", light ? "text-black/70" : "text-white/80")}
              >
                Tap to scan
              </Text>
            </>
          )}
        </View>
        <Text className={cn("text-center text-sm", light ? "text-black/70" : "text-white/80")}>
          Scan the code from t3 pair or desktop Connections settings
        </Text>
      </View>
    </Pressable>
  );
}

function T3ConnectSection() {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const navigation = useNavigation();
  const { connectedEnvironments, onSetEnvironmentEnabled, onRemoveEnvironmentPress } =
    useRemoteConnections();
  const { connectedCloudEnvironments } = splitEnvironmentSections({
    connectedEnvironments,
    cloudEnvironments: null,
  });

  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        Or use the managed relay
      </Text>
      {isSignedIn ? (
        <CloudEnvironmentRows
          connectedCloudEnvironments={connectedCloudEnvironments}
          onSetEnvironmentEnabled={onSetEnvironmentEnabled}
          onRemoveEnvironment={onRemoveEnvironmentPress}
          showHeader={false}
        />
      ) : (
        <ListRow
          label="Sign in to Kilne Connect"
          description="Reach your machines from anywhere, no network setup."
          disabled={!isLoaded}
          onPress={() => navigation.navigate("SettingsAuth")}
        />
      )}
    </View>
  );
}

function VirtualMachineProvisionSection({
  routeFor,
  onPaired,
}: {
  readonly routeFor: EnvironmentId | undefined;
  readonly onPaired: () => void;
}) {
  const { onChangeConnectionPairingUrl, onConnectPress } = useRemoteConnections();
  const [expanded, setExpanded] = useState(false);
  const [controllerUrl, setControllerUrl] = useState("");
  const [controllerToken, setControllerToken] = useState("");
  const [vmName, setVmName] = useState("");
  const [preset, setPreset] = useState<VirtualMachinePresetId>("standard");
  const [persistentWorkspace, setPersistentWorkspace] = useState(true);
  const [phase, setPhase] = useState<VirtualMachineProvisioningPhase | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts any in-flight VM provisioning request if the screen unmounts
  useEffect(
    () => () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    },
    [],
  );

  const handleProvision = async () => {
    setError(null);
    let parsed: ReturnType<typeof parseVirtualMachineProvisioningInput>;
    try {
      parsed = parseVirtualMachineProvisioningInput({
        controllerUrl,
        controllerToken,
        name: vmName,
        preset,
        persistentWorkspace,
      });
    } catch (validationError) {
      setError(
        validationError instanceof Error
          ? validationError.message
          : "Enter a valid provisioning configuration.",
      );
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsProvisioning(true);
    setPhase("pending");
    setStatusMessage(formatVirtualMachinePhaseLabel("pending"));

    const finishProvisioning = () => {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      setIsProvisioning(false);
    };

    let outcome: Awaited<ReturnType<typeof onConnectPress>> | null = null;
    try {
      const provisioned = await provisionVirtualMachine(parsed, {
        signal: controller.signal,
        onStatusChange: (status) => {
          setPhase(status.phase);
          setStatusMessage(status.message ?? formatVirtualMachinePhaseLabel(status.phase));
        },
      });
      setPhase("pairing");
      setStatusMessage(formatVirtualMachinePhaseLabel("pairing"));
      const pairingUrl = buildPairingUrl(provisioned.hostUrl, provisioned.pairingCode);
      onChangeConnectionPairingUrl(pairingUrl);
      outcome = await onConnectPress(pairingUrl, routeFor);
    } catch (provisionError) {
      if (controller.signal.aborted) {
        finishProvisioning();
        return;
      }
      setPhase("failed");
      setError(
        provisionError instanceof Error
          ? provisionError.message
          : "Failed to provision virtual machine.",
      );
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      finishProvisioning();
      return;
    }

    if (!outcome.ok) {
      setError(outcome.error ?? "Failed to pair with the provisioned virtual machine.");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      finishProvisioning();
      return;
    }
    setPhase("ready");
    setStatusMessage(formatVirtualMachinePhaseLabel("ready"));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onPaired();
    finishProvisioning();
  };

  return (
    <View collapsable={false} className="gap-2">
      <Text className="px-4 text-sm font-t3-medium text-foreground-muted">
        Or provision a virtual machine
      </Text>
      {!expanded ? (
        <ListRow
          label="Virtual machine"
          description="Boot a dedicated Omarchy KubeVirt VM with T3 Server and Computer Space."
          onPress={() => setExpanded(true)}
        />
      ) : (
        <View
          collapsable={false}
          className="gap-3 rounded-[26px] border-continuous border border-transparent bg-grouped-card p-4"
        >
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-base font-t3-semibold text-foreground">
              Omarchy Virtual Machine
            </Text>
            {!isProvisioning ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Collapse virtual machine form"
                onPress={() => setExpanded(false)}
                className="px-2 py-1 active:opacity-70"
              >
                <Text className="text-sm text-foreground-muted">Hide</Text>
              </Pressable>
            ) : null}
          </View>

          <View className="gap-1.5">
            <Text className="text-xs font-t3-medium text-foreground-muted">Size preset</Text>
            <View className="flex-row gap-2">
              {VIRTUAL_MACHINE_PRESETS.map((option) => {
                const selected = preset === option.id;
                return (
                  <Pressable
                    key={option.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected, disabled: isProvisioning }}
                    disabled={isProvisioning}
                    onPress={() => setPreset(option.id)}
                    className={cn(
                      "flex-1 rounded-2xl border px-3 py-2",
                      selected
                        ? "border-primary bg-primary/10"
                        : "border-border-subtle bg-screen/60",
                    )}
                  >
                    <Text className="text-sm font-t3-semibold text-foreground">{option.label}</Text>
                    <Text className="text-xs text-foreground-muted">{option.specSummary}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View className="overflow-hidden rounded-2xl border border-border-subtle bg-screen/40">
            <PairingInputRow
              label="Controller"
              keyboardType="url"
              placeholder="https://spaces.example.com"
              value={controllerUrl}
              editable={!isProvisioning}
              onChangeText={(value) => {
                setControllerUrl(value);
                setError(null);
              }}
            />
            <View className="ml-4 border-t border-border-subtle" />
            <PairingInputRow
              label="Token"
              placeholder="Optional bearer token"
              secureTextEntry
              value={controllerToken}
              editable={!isProvisioning}
              onChangeText={(value) => {
                setControllerToken(value);
                setError(null);
              }}
            />
            <View className="ml-4 border-t border-border-subtle" />
            <PairingInputRow
              label="Name"
              placeholder="omarchy-work (optional)"
              value={vmName}
              editable={!isProvisioning}
              onChangeText={(value) => {
                setVmName(value);
                setError(null);
              }}
            />
          </View>

          <View className="flex-row items-center justify-between gap-3 px-1">
            <View className="min-w-0 flex-1">
              <Text className="text-sm font-t3-medium text-foreground">Persistent /workspace</Text>
              <Text className="text-xs text-foreground-muted">
                Keep repositories and files across VM restarts
              </Text>
            </View>
            <NativeSwitch
              accessibilityLabel="Persistent workspace volume"
              value={persistentWorkspace}
              disabled={isProvisioning}
              onValueChange={setPersistentWorkspace}
            />
          </View>

          {statusMessage && isProvisioning ? (
            <Text accessibilityLiveRegion="polite" className="text-xs text-foreground-muted">
              {phase ? `${statusMessage}` : statusMessage}
            </Text>
          ) : null}

          {error ? (
            <Text accessibilityLiveRegion="polite" className="text-xs text-danger-foreground">
              {error}
            </Text>
          ) : null}

          <View className="flex-row items-center gap-2 pt-1">
            <View className="flex-1">
              <Button
                label={isProvisioning ? "Provisioning…" : "Provision & Connect"}
                tone="primary"
                fullWidth
                size="compact"
                loading={isProvisioning}
                disabled={isProvisioning || controllerUrl.trim().length === 0}
                onPress={() => {
                  void handleProvision();
                }}
              />
            </View>
            {isProvisioning ? (
              <Button
                label="Cancel"
                tone="secondary"
                size="compact"
                onPress={() => {
                  abortControllerRef.current?.abort();
                  abortControllerRef.current = null;
                  setIsProvisioning(false);
                  setPhase(null);
                  setStatusMessage(null);
                }}
              />
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
}

function PairingInputRow({
  label,
  ...inputProps
}: Omit<AppTextInputProps, "accessibilityLabel" | "className"> & {
  readonly label: string;
}) {
  return (
    <View collapsable={false} className="h-13 flex-row items-center gap-3 px-4">
      <Text
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="w-24 text-base leading-[23px] text-foreground-muted"
      >
        {label}
      </Text>
      <AppTextInput
        {...inputProps}
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        className="min-h-0 flex-1 rounded-none border-0 bg-transparent p-0 text-base leading-[23px]"
      />
    </View>
  );
}
