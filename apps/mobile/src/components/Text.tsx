import { Text as RNText, type TextProps, type TextStyle } from "react-native";

import { colors, family, font } from "@/theme/tokens";

type Variant = "display" | "h1" | "h2" | "title" | "body" | "bodyStrong" | "small" | "muted" | "label" | "price" | "priceSm" | "error" | "caption";

const styles: Record<Variant, TextStyle> = {
  display: { fontFamily: family.extrabold, fontSize: font.display, lineHeight: 40, color: colors.text, letterSpacing: -0.5 },
  h1: { fontFamily: family.bold, fontSize: font.h1, lineHeight: 34, color: colors.text, letterSpacing: -0.3 },
  h2: { fontFamily: family.bold, fontSize: font.h2, lineHeight: 28, color: colors.text, letterSpacing: -0.2 },
  title: { fontFamily: family.semibold, fontSize: font.large, lineHeight: 24, color: colors.text },
  body: { fontFamily: family.regular, fontSize: font.body, lineHeight: 23, color: colors.text },
  bodyStrong: { fontFamily: family.semibold, fontSize: font.body, lineHeight: 23, color: colors.text },
  small: { fontFamily: family.regular, fontSize: font.small, lineHeight: 20, color: colors.text },
  muted: { fontFamily: family.regular, fontSize: font.small, lineHeight: 20, color: colors.muted },
  label: { fontFamily: family.semibold, fontSize: font.small, lineHeight: 20, color: colors.muted },
  caption: { fontFamily: family.medium, fontSize: font.caption, lineHeight: 16, color: colors.muted },
  price: { fontFamily: family.extrabold, fontSize: font.price, lineHeight: 30, color: colors.text, letterSpacing: -0.3 },
  priceSm: { fontFamily: family.bold, fontSize: font.body, lineHeight: 22, color: colors.text },
  error: { fontFamily: family.medium, fontSize: font.small, lineHeight: 20, color: colors.danger },
};

/** All text goes through this, so the font, sizes, colours and font scaling are the same everywhere. Text scales with the phone's font setting. */
export function Text({ variant = "body", style, ...rest }: TextProps & { variant?: Variant }) {
  return <RNText allowFontScaling maxFontSizeMultiplier={1.4} style={[styles[variant], style]} {...rest} />;
}
