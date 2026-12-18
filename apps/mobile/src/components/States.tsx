// The states every screen needs: loading skeleton, empty, error with retry, no connection, notice.
import { StyleSheet, View, type DimensionValue } from "react-native";

import { ApiError } from "@/api/client";
import { decorativeAccessibilityProps } from "@/lib/accessibility";
import { t } from "@/lib/strings";
import { colors, radius, shadow, space } from "@/theme/tokens";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

/** A soft block that shows where content will appear. Better than a lone spinner on slow data. */
export function Skeleton({ height = 16, width = "100%", round }: { height?: number; width?: DimensionValue; round?: boolean }) {
  return <View {...decorativeAccessibilityProps("no")} style={{ height, width, borderRadius: round ? height / 2 : radius.sm, backgroundColor: colors.skeleton }} />;
}

export function SkeletonCard() {
  return (
    <View style={styles.card} accessibilityLabel={t.common.loading}>
      <Skeleton height={140} />
      <Skeleton height={20} width="70%" />
      <Skeleton height={14} width="50%" />
    </View>
  );
}

export function SkeletonList({ count = 3 }: { count?: number }) {
  return <View style={{ gap: space.md }}>{Array.from({ length: count }, (_, i) => <SkeletonCard key={i} />)}</View>;
}

/** A round soft-green badge holding an icon: the picture for an empty or error state. */
function IconCircle({ name, tone = "soft" }: { name: IconName; tone?: "soft" | "warn" | "bad" }) {
  const bg = tone === "bad" ? colors.dangerBg : tone === "warn" ? colors.warningBg : colors.primarySoft;
  const fg = tone === "bad" ? colors.danger : tone === "warn" ? colors.warning : colors.primary;
  return (
    <View style={{ width: 88, height: 88, borderRadius: 44, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} size={38} color={fg} />
    </View>
  );
}

export function EmptyState({ icon = "leaf", title, text, actionLabel, onAction }: { icon?: IconName; title: string; text?: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <View style={styles.center}>
      <IconCircle name={icon} />
      <Text variant="h2" style={{ textAlign: "center" }}>{title}</Text>
      {text ? <Text variant="muted" style={{ textAlign: "center" }}>{text}</Text> : null}
      {actionLabel && onAction ? <Button title={actionLabel} onPress={onAction} compact /> : null}
    </View>
  );
}

/** What to tell a person when a call failed. Plain words, and what to do next. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.isNetwork) return e.code === "NO_API" ? e.message : t.common.noConnection;
    if (e.code === "RATE_LIMITED") return "Too many tries. Please wait a little and try again.";
    return e.message;
  }
  return t.common.somethingWrong;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const offline = error instanceof ApiError && error.isNetwork;
  return (
    <View style={styles.center} accessibilityLiveRegion="polite">
      <IconCircle name={offline ? "offline" : "warning"} tone={offline ? "soft" : "warn"} />
      <Text variant="title" style={{ textAlign: "center" }}>{errorMessage(error)}</Text>
      {onRetry ? <Button title={t.common.retry} icon="refresh" onPress={onRetry} compact /> : null}
    </View>
  );
}

/** A short message inside a screen: good news, a warning or a problem. Never colour alone: it always has an icon and words. */
export function Banner({ tone = "info", text, actionLabel, onAction }: { tone?: "info" | "success" | "warning" | "error"; text: string; actionLabel?: string; onAction?: () => void }) {
  const bg = tone === "success" ? colors.successBg : tone === "warning" ? colors.warningBg : tone === "error" ? colors.dangerBg : colors.infoBg;
  const fg = tone === "success" ? colors.success : tone === "warning" ? colors.warning : tone === "error" ? colors.danger : colors.info;
  const icon: IconName = tone === "success" ? "check-circle" : tone === "warning" ? "warning" : tone === "error" ? "x-circle" : "info";
  return (
    <View style={[styles.banner, { backgroundColor: bg }]} accessibilityRole="alert">
      <Icon name={icon} size="md" color={fg} />
      <View style={{ flex: 1, gap: space.xs }}>
        <Text variant="small" style={{ color: fg }}>{text}</Text>
        {actionLabel && onAction ? <Text variant="small" onPress={onAction} accessibilityRole="button" style={{ color: fg, textDecorationLine: "underline" }}>{actionLabel}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center", gap: space.md, padding: space.xl },
  card: { gap: space.sm, padding: space.md, borderRadius: radius.lg, backgroundColor: colors.surface, ...shadow.sm },
  banner: { flexDirection: "row", gap: space.sm + 2, padding: space.md + 2, borderRadius: radius.md, alignItems: "flex-start" },
});
