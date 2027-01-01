import { useAuth } from "@clerk/expo";
import type { AuthView as AuthViewType } from "@clerk/expo/native-components";
import { activeAppSession } from "@t3tools/client-runtime/relay";
import { Fragment, useState, type ReactNode } from "react";
import { ActivityIndicator, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { isExpoGoRuntime } from "../../native/optionalNative";
import { hasCloudPublicConfig } from "./publicConfig";

const ClerkNativeAuthView: typeof AuthViewType | null = (() => {
  if (isExpoGoRuntime()) return null;
  try {
    const mod =
      require("@clerk/expo/native-components") as typeof import("@clerk/expo/native-components");
    return mod.AuthView ?? null;
  } catch {
    return null;
  }
})();

export function MobileAccountSignInGate({
  children,
  configured = hasCloudPublicConfig(),
  authViewComponent = ClerkNativeAuthView,
}: {
  readonly children: ReactNode;
  readonly configured?: boolean;
  readonly authViewComponent?: typeof AuthViewType | null;
}) {
  const insets = useSafeAreaInsets();

  if (!configured) {
    return (
      <View
        className="flex-1 items-center justify-center gap-3 bg-background px-6"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <Text className="text-center text-base font-semibold text-foreground">
          Kilne sign-in is unavailable
        </Text>
        <Text className="text-center text-sm text-muted-foreground">
          Kilne requires an authenticated Kilne app account, but account authentication is not
          configured for this build.
        </Text>
      </View>
    );
  }

  return (
    <ConfiguredMobileAccountSignInGate authViewComponent={authViewComponent} insets={insets}>
      {children}
    </ConfiguredMobileAccountSignInGate>
  );
}

function ConfiguredMobileAccountSignInGate({
  children,
  authViewComponent: AuthViewComponent,
  insets,
}: {
  readonly children: ReactNode;
  readonly authViewComponent: typeof AuthViewType | null;
  readonly insets: { readonly top: number; readonly bottom: number };
}) {
  const auth = useAuth();
  const session = activeAppSession(auth);
  const [wasSignedIn, setWasSignedIn] = useState(false);
  if (session && !wasSignedIn) setWasSignedIn(true);
  if (session) return <Fragment key={session}>{children}</Fragment>;
  if (!auth.isLoaded) {
    return (
      <View
        className="flex-1 items-center justify-center gap-3 bg-background px-6"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <ActivityIndicator />
        <Text className="text-center text-sm text-muted-foreground">
          Checking your Kilne account…
        </Text>
      </View>
    );
  }

  if (!AuthViewComponent) {
    return (
      <View
        className="flex-1 items-center justify-center gap-3 bg-background px-6"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <Text className="text-center text-base font-semibold text-foreground">
          Kilne app-account sign-in is required
        </Text>
        <Text className="text-center text-sm text-muted-foreground">
          Native Clerk account screens are unavailable in this runtime. Use a custom Kilne mobile or
          Quest build to sign in with your Kilne account.
        </Text>
      </View>
    );
  }

  return (
    <View
      collapsable={false}
      className="flex-1 bg-sheet"
      style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
    >
      <View className="px-6 pt-4 pb-3">
        <Text className="text-base font-semibold text-foreground">
          {wasSignedIn ? "Your Kilne session ended" : "Sign in to Kilne"}
        </Text>
        <Text className="mt-1 text-sm text-muted-foreground">
          {wasSignedIn
            ? "Your Kilne session expired or was signed out. Sign in again to resume access and sync. Your local preferences and provider connections are preserved."
            : "Sign in with your Kilne app account. This is separate from Codex or Claude provider sign-ins."}
        </Text>
      </View>
      <View collapsable={false} className="flex-1 overflow-hidden">
        <AuthViewComponent isDismissible={false} />
      </View>
    </View>
  );
}
