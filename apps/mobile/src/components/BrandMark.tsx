import Svg, { Path, Rect } from "react-native-svg";

import { colors } from "@/theme/tokens";

/** The AgriTrade mark: a young plant. Drawn here so it is crisp at any size (the app icon uses the same shapes). */
export function BrandMark({ size = 40, tile = true, tint = colors.onPrimary, bg = colors.primary }: { size?: number; tile?: boolean; tint?: string; bg?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024" accessibilityLabel="AgriTrade">
      {tile ? <Rect width="1024" height="1024" rx="236" fill={bg} /> : null}
      <Path d="M512 800 L512 462" stroke={tint} strokeWidth="44" strokeLinecap="round" fill="none" />
      <Path d="M512 610 C392 614 316 548 306 428 C430 424 506 488 512 610 Z" fill={tint} />
      <Path d="M512 528 C636 532 716 462 728 338 C600 334 518 400 512 528 Z" fill={tint} />
    </Svg>
  );
}
