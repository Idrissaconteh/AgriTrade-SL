import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View, type KeyboardTypeOptions, type TextInputProps } from "react-native";

import { t } from "@/lib/strings";
import { colors, family, font, radius, space, TAP } from "@/theme/tokens";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

interface Props {
  /** Every field has a visible label, not only a placeholder. */
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  error?: string;
  hint?: string;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: TextInputProps["autoCapitalize"];
  autoComplete?: TextInputProps["autoComplete"];
  multiline?: boolean;
  maxLength?: number;
  placeholder?: string;
  editable?: boolean;
  returnKeyType?: TextInputProps["returnKeyType"];
  onSubmitEditing?: () => void;
  icon?: IconName;
}

export function Field({ label, value, onChangeText, error, hint, secure, keyboardType, autoCapitalize = "none", autoComplete, multiline, maxLength, placeholder, editable = true, returnKeyType, onSubmitEditing, icon }: Props) {
  const [hidden, setHidden] = useState(!!secure);
  const [focus, setFocus] = useState(false);
  return (
    <View style={styles.wrap}>
      <Text variant="label">{label}</Text>
      <View style={[styles.box, focus && { borderColor: colors.primary, backgroundColor: colors.surface }, !!error && { borderColor: colors.danger }]}>
        {icon ? <View style={{ paddingLeft: space.md }}><Icon name={icon} size="md" color={focus ? colors.primary : colors.muted} /></View> : null}
        <TextInput
          accessibilityLabel={label}
          style={[styles.input, multiline && { minHeight: 96, textAlignVertical: "top", paddingTop: space.md }]}
          value={value}
          onChangeText={onChangeText}
          onFocus={() => setFocus(true)}
          onBlur={() => setFocus(false)}
          secureTextEntry={hidden}          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoComplete={autoComplete}
          autoCorrect={false}
          multiline={multiline}
          maxLength={maxLength}
          placeholder={placeholder}
          placeholderTextColor={colors.faint}
          editable={editable}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
        />
        {secure ? (
          <Pressable accessibilityRole="button" accessibilityLabel={hidden ? t.login.show : t.login.hide} onPress={() => setHidden((h) => !h)} style={styles.toggle}>
            <Icon name={hidden ? "eye" : "eye-off"} size="md" color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? <Text variant="error" accessibilityLiveRegion="polite">{error}</Text> : hint ? <Text variant="muted">{hint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.xs + 2 },
  box: { flexDirection: "row", alignItems: "center", borderWidth: 1.5, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surfaceAlt, minHeight: 54 },
  input: { flex: 1, minHeight: 54, paddingHorizontal: space.md, fontSize: font.body, fontFamily: family.regular, color: colors.text },
  toggle: { minHeight: TAP, minWidth: TAP, alignItems: "center", justifyContent: "center" },
});
