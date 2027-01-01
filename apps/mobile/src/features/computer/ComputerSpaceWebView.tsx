import { msg, useGT } from "gt-react-native";
import {
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { Platform, View } from "react-native";
import { WebView } from "react-native-webview";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { m } from "../../i18n/messages";
import {
  computerSpaceBaseUrl,
  computerSpaceDocument,
  parseComputerSpaceWebViewMessage,
  type ComputerSpaceStreamConfiguration,
  type ComputerSpaceViewerPhase,
} from "./computer-space-document";

export interface ComputerSpaceWebViewRef {
  focusKeyboard: () => void;
  blurKeyboard: () => void;
  requestKeyframe: () => void;
  sendKey: (key: string, modifiers?: ReadonlyArray<string>) => void;
}

export interface ComputerSpaceMetadataState {
  readonly label?: string;
  readonly width?: number;
  readonly height?: number;
  readonly interactive?: boolean;
}

interface ComputerSpaceWebViewProps extends ComputerSpaceStreamConfiguration {
  readonly ref?: Ref<ComputerSpaceWebViewRef>;
  readonly onUnauthorized: () => Promise<void>;
  readonly onPhaseChange?: (phase: ComputerSpaceViewerPhase) => void;
  readonly onMetadataChange?: (metadata: ComputerSpaceMetadataState) => void;
}

export function ComputerSpaceWebView({ ref, ...props }: ComputerSpaceWebViewProps) {
  const [attempt, setAttempt] = useState(0);
  const processRetried = useRef(false);
  const configuration = JSON.stringify({
    access: props.access,
    background: props.background,
    ...(props.maxFps !== undefined ? { maxFps: props.maxFps } : {}),
  });

  return (
    <ComputerSpaceDocumentView
      key={`${attempt}:${configuration}`}
      ref={ref}
      configuration={configuration}
      baseUrl={computerSpaceBaseUrl(Platform.OS, props.access.httpBase)}
      background={props.background}
      onUnauthorized={props.onUnauthorized}
      onPhaseChange={props.onPhaseChange}
      onMetadataChange={props.onMetadataChange}
      onRetry={() => {
        processRetried.current = false;
        setAttempt((current) => current + 1);
        void props.onUnauthorized();
      }}
      onLive={() => {
        processRetried.current = false;
      }}
      onRecoverProcess={() => {
        if (processRetried.current) return false;
        processRetried.current = true;
        setAttempt((current) => current + 1);
        void props.onUnauthorized();
        return true;
      }}
    />
  );
}

function ComputerSpaceDocumentView({
  ref,
  configuration,
  baseUrl,
  background,
  onUnauthorized,
  onPhaseChange,
  onMetadataChange,
  onRetry,
  onLive,
  onRecoverProcess,
}: {
  readonly ref?: Ref<ComputerSpaceWebViewRef>;
  readonly configuration: string;
  readonly baseUrl: string;
  readonly background: string;
  readonly onUnauthorized: () => Promise<void>;
  readonly onPhaseChange?: (phase: ComputerSpaceViewerPhase) => void;
  readonly onMetadataChange?: (metadata: ComputerSpaceMetadataState) => void;
  readonly onRetry: () => void;
  readonly onLive: () => void;
  readonly onRecoverProcess: () => boolean;
}) {
  const webView = useRef<WebView<object>>(null);
  const gt = useGT();
  const active = useRef(false);
  const failed = useRef(false);
  const bootstrapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [phase, setPhase] = useState<ComputerSpaceViewerPhase>("connecting");
  const [detail, setDetail] = useState<string | null>(null);

  const clearBootstrapTimer = () => {
    if (bootstrapTimer.current === null) return;
    clearTimeout(bootstrapTimer.current);
    bootstrapTimer.current = null;
  };

  const updatePhase = (nextPhase: ComputerSpaceViewerPhase, nextDetail?: string) => {
    setPhase(nextPhase);
    setDetail(nextDetail ?? null);
    onPhaseChange?.(nextPhase);
  };

  const fail = (message: string, targetPhase: ComputerSpaceViewerPhase = "error") => {
    if (!active.current || failed.current) return;
    failed.current = true;
    clearBootstrapTimer();
    webView.current?.injectJavaScript("window.T3ComputerSpace?.stop(); true;");
    updatePhase(targetPhase, message);
  };

  const bootstrapTimedOut = useEffectEvent(() =>
    fail(m(msg("Computer Space viewer timed out. Reconnect to try again."))),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages bootstrap timer and stops the WebView stream on unmount
  useLayoutEffect(() => {
    active.current = true;
    const view = webView.current;
    bootstrapTimer.current = setTimeout(bootstrapTimedOut, 15_000);
    return () => {
      if (bootstrapTimer.current !== null) clearTimeout(bootstrapTimer.current);
      bootstrapTimer.current = null;
      active.current = false;
      view?.injectJavaScript("window.T3ComputerSpace?.stop(); true;");
    };
  }, []);

  useImperativeHandle(ref, () => ({
    focusKeyboard: () => {
      webView.current?.injectJavaScript("window.T3ComputerSpace?.focusKeyboard(); true;");
    },
    blurKeyboard: () => {
      webView.current?.injectJavaScript("window.T3ComputerSpace?.blurKeyboard(); true;");
    },
    requestKeyframe: () => {
      webView.current?.injectJavaScript("window.T3ComputerSpace?.requestKeyframe(); true;");
    },
    sendKey: (key, modifiers = []) => {
      webView.current?.injectJavaScript(
        `window.T3ComputerSpace?.sendKey(${JSON.stringify(key)}, ${JSON.stringify(modifiers)}); true;`,
      );
    },
  }));

  const source = {
    html: computerSpaceDocument(configuration),
    baseUrl,
  };

  const processTerminated = () => {
    if (!active.current || failed.current) return;
    if (!onRecoverProcess()) {
      fail(m(msg("Computer Space viewer stopped. Reconnect to try again.")));
    }
  };

  const showOverlay = phase !== "live";
  const overlayMessage =
    detail ??
    (phase === "connecting"
      ? gt`Connecting to Computer Space…`
      : phase === "reconnecting"
        ? gt`Reconnecting to Computer Space…`
        : phase === "unconfigured"
          ? gt`No Computer Space is configured on this environment.`
          : phase === "unavailable"
            ? gt`Computer Space is currently unavailable.`
            : gt`Computer Space stream disconnected.`);

  return (
    <View className="flex-1" style={{ backgroundColor: background }}>
      <WebView<object>
        ref={webView}
        source={source}
        originWhitelist={["*"]}
        scrollEnabled={false}
        bounces={false}
        mixedContentMode="always"
        allowUniversalAccessFromFileURLs
        contentInsetAdjustmentBehavior="never"
        setSupportMultipleWindows={false}
        keyboardDisplayRequiresUserAction={false}
        style={{ flex: 1, backgroundColor: background }}
        onError={() =>
          fail(m(msg("Computer Space viewer could not load. Reconnect to try again.")))
        }
        onHttpError={() =>
          fail(m(msg("Computer Space viewer could not load. Reconnect to try again.")))
        }
        onContentProcessDidTerminate={processTerminated}
        onRenderProcessGone={processTerminated}
        onShouldStartLoadWithRequest={(request) =>
          request.url === "about:blank" || request.url === source.baseUrl
        }
        onMessage={(event) => {
          if (!active.current || failed.current) return;
          const message = parseComputerSpaceWebViewMessage(event.nativeEvent.data);
          if (!message) return;
          if (message.type === "unauthorized") {
            void onUnauthorized();
            return;
          }
          if (message.type === "retry") {
            onRetry();
            return;
          }
          if (message.type === "metadata") {
            onMetadataChange?.({
              ...(message.label !== undefined ? { label: message.label } : {}),
              ...(message.width !== undefined ? { width: message.width } : {}),
              ...(message.height !== undefined ? { height: message.height } : {}),
              ...(message.interactive !== undefined ? { interactive: message.interactive } : {}),
            });
            return;
          }
          if (message.type === "status") {
            clearBootstrapTimer();
            if (
              message.phase === "error" ||
              message.phase === "unconfigured" ||
              message.phase === "unavailable"
            ) {
              fail(message.detail ?? overlayMessage, message.phase);
            } else {
              updatePhase(message.phase, message.detail);
              if (message.phase === "live") onLive();
            }
          }
        }}
      />
      {showOverlay ? (
        <View
          className="absolute inset-0 items-center justify-center gap-4 px-6"
          style={{ backgroundColor: background }}
        >
          {phase === "connecting" || phase === "reconnecting" ? (
            <AppActivityIndicator colorClassName="accent-icon" />
          ) : null}
          <AppText
            accessibilityLiveRegion="polite"
            className="text-center text-sm text-foreground-muted"
          >
            {overlayMessage}
          </AppText>
          {phase === "error" || phase === "unavailable" ? (
            <Button label={gt`Reconnect`} size="compact" tone="secondary" onPress={onRetry} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
