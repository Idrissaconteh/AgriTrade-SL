import { View } from "react-native";

import { decorativeAccessibilityProps } from "@/lib/accessibility";
import { colors, family } from "@/theme/tokens";
import { Text } from "./Text";

/** Initials in a soft green circle. */
export function Avatar({ name, size = 44, tone = "soft" }: { name: string; size?: number; tone?: "soft" | "solid" }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";
  return (
    <View {...decorativeAccessibilityProps()}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: tone === "solid" ? colors.primary : colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
      <Text style={{ color: tone === "solid" ? colors.onPrimary : colors.primaryDark, fontFamily: family.bold, fontSize: size * 0.38 }}>{initials}</Text>
    </View>
  );
}
