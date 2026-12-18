import { Modal, Pressable, StyleSheet, View } from "react-native";

import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";
import { Button } from "./Button";
import { Text } from "./Text";

/** Irreversible actions go through this: it says what will happen before the person confirms. */
export function ConfirmSheet({ visible, title, consequence, confirmLabel, danger, busy, onConfirm, onCancel }: {
  visible: boolean; title: string; consequence: string; confirmLabel: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.back}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={busy ? undefined : onCancel}
          accessibilityRole="button"
          accessibilityLabel={t.common.cancel}
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <Text variant="h2">{title}</Text>
          <Text variant="body" style={{ color: colors.muted }}>{consequence}</Text>
          <View style={{ gap: space.sm }}>
            <Button title={confirmLabel} variant={danger ? "danger" : "primary"} onPress={onConfirm} loading={busy} />
            <Button title={t.common.cancel} variant="secondary" onPress={onCancel} disabled={busy} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  back: { flex: 1, backgroundColor: "rgba(16,35,26,0.45)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.surface, padding: space.xl, paddingTop: space.md, gap: space.lg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl },
  handle: { alignSelf: "center", width: 44, height: 5, borderRadius: 3, backgroundColor: colors.borderStrong, marginBottom: space.sm },
});
