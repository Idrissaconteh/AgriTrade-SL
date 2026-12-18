import { Platform } from "react-native";

export function decorativeAccessibilityProps(important: "no" | "no-hide-descendants" = "no-hide-descendants") {
  if (Platform.OS === "web") return { "aria-hidden": true as const };
  return { accessibilityElementsHidden: true, importantForAccessibility: important };
}
