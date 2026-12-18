import type { ReactNode } from "react";
import { KeyboardAvoidingView, Platform, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { colors, shadow, space } from "@/theme/tokens";

interface Props {
  children: ReactNode;
  /** false for screens that hold their own list (FlatList). */
  scroll?: boolean;
  padded?: boolean;
  /** Pull to refresh. */
  onRefresh?: () => void;
  refreshing?: boolean;
  /** A bar fixed at the bottom (for example the main button). */
  footer?: ReactNode;
  /** Space between the blocks. */
  gap?: number;
}

/** The frame of every screen: safe areas, keyboard handling, warm cream background. */
export function Screen({ children, scroll = true, padded = true, onRefresh, refreshing, footer, gap = space.lg }: Props) {
  const body = scroll ? (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[padded && { padding: space.lg, gap, paddingBottom: space.xxl }, { flexGrow: 1 }]}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} /> : undefined}
    >
      {children}
    </ScrollView>
  ) : (
    <View style={[{ flex: 1 }, padded && { padding: space.lg, gap }]}>{children}</View>
  );
  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {body}
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  footer: { padding: space.lg, paddingBottom: space.xl, backgroundColor: colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, ...shadow.lg },
});
