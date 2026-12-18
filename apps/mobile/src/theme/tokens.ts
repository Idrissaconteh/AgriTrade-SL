// Design tokens. The look: organic green on soft green, large rounded cards, soft shadows, one line-icon family, one font family.
// Contrast (checked): text on bg 15:1, muted on bg 5.0:1, primary on white 6.4:1, white on primary 6.4:1, danger on white 6.3:1, warning on its tint 5.6:1.
// The gold accent is only ever a BACKGROUND with the dark "onAccent" colour on top, never text.
export const colors = {
  // surfaces
  bg: '#F4F7F3',          // warm cream behind everything
  surface: '#FFFFFF',     // cards
  surfaceAlt: '#EFF4EC',  // sage tint: icon circles, input fills, quiet panels
  ink: '#10231A',         // the dark green-black used for the big balance card
  // brand
  primary: '#145A3D',
  secondary: '#27845B',
  primaryDark: '#10482F',
  primarySoft: '#E2EFE6',
  onPrimary: '#FFFFFF',
  accent: '#F2B134',
  accentSoft: '#FCEFD0',
  onAccent: '#3A2A00',
  // text
  text: '#172B22',
  muted: '#52665A',
  faint: '#8A9890',       // decoration only (never the only carrier of meaning)
  // lines
  border: '#DCE6DE',
  borderStrong: '#CFCCBF',
  // states
  success: '#2D6A4F',
  successBg: '#E2EFE6',
  warning: '#8A5300',
  warningBg: '#FBEFD2',
  danger: '#B3261E',
  dangerBg: '#FBE9E6',
  info: '#245D7A',
  infoBg: '#E3F0F6',
  skeleton: '#E2EBE4',
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32, xxxl: 48 } as const;
export const radius = { sm: 10, md: 14, lg: 16, xl: 20, pill: 999 } as const;

/** Body text is never below 16 (RF-07); small text is for captions only. */
export const font = { caption: 12, small: 14, body: 16, large: 18, h2: 22, h1: 28, price: 24, display: 34 } as const;

/** Font family per weight (custom fonts are chosen by name on phones, not by fontWeight). Loaded in app/_layout.tsx. */
export const family = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  extrabold: 'PlusJakartaSans_800ExtraBold',
} as const;

/** One soft shadow scale for every card, sheet and bar (no random values per screen). */
export const shadow = {
  sm: { shadowColor: '#1B2A21', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  md: { shadowColor: '#1B2A21', shadowOpacity: 0.09, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 5 },
  lg: { shadowColor: '#1B2A21', shadowOpacity: 0.14, shadowRadius: 28, shadowOffset: { width: 0, height: 12 }, elevation: 10 },
} as const;

/** Every tap target is at least 48 by 48. */
export const TAP = 48;
/** Icon sizes (never an arbitrary number). */
export const iconSize = { sm: 16, md: 20, lg: 24, xl: 32 } as const;
