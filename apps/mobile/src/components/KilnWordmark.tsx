import { type ColorValue, Text } from "react-native";
import { withUniwind } from "uniwind";

// Text has no `color` prop for Uniwind to map `colorClassName` onto, so this component takes one.
function Wordmark(props: { readonly height: number; readonly color?: ColorValue }) {
  const fontSize = Math.round(props.height * 1.4);
  return (
    <Text
      // oxlint-disable-next-line t3code/no-untranslated-copy -- product name
      accessibilityLabel="Kilne"
      allowFontScaling={false}
      numberOfLines={1}
      className="font-t3-bold"
      style={{ fontSize, letterSpacing: -0.02 * fontSize, color: props.color }}
    >
      {/* oxlint-disable-next-line t3code/no-untranslated-copy -- product name */}
      Kilne
    </Text>
  );
}

export const KilnWordmark = withUniwind(Wordmark);
