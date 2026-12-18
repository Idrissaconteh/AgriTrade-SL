import Svg, { Circle, Defs, Ellipse, LinearGradient, Path, Stop } from "react-native-svg";

import { decorativeAccessibilityProps } from "@/lib/accessibility";

/**
 * A friendly flat illustration (leaves, a tomato, an orange) for the welcome screen and empty banners, so the app has pictures
 * even before any vendor photo exists. Pure vector: sharp at every size and adds nothing to the download.
 */
export function HeroArt({ width = 320, height = 260 }: { width?: number; height?: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 320 260" {...decorativeAccessibilityProps()}>
      <Defs>
        <LinearGradient id="leafA" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#3F8A63" />
          <Stop offset="1" stopColor="#1F4D39" />
        </LinearGradient>
        <LinearGradient id="leafB" x1="1" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#5BA67B" />
          <Stop offset="1" stopColor="#2D6A4F" />
        </LinearGradient>
      </Defs>
      <Path d="M44 150 C30 90 90 30 160 34 C240 38 296 86 286 160 C278 224 210 246 150 242 C90 238 56 210 44 150 Z" fill="#DDEAE0" />
      <Ellipse cx="160" cy="236" rx="96" ry="10" fill="#1B2A21" opacity="0.07" />
      {/* leaves */}
      <Path d="M158 222 C150 170 96 150 70 98 C128 92 168 140 158 222 Z" fill="url(#leafA)" />
      <Path d="M160 222 C170 160 214 126 252 78 C196 68 150 120 160 222 Z" fill="url(#leafB)" />
      <Path d="M158 222 C158 176 160 140 160 104" stroke="#E6F2EA" strokeWidth="3" strokeLinecap="round" fill="none" opacity="0.7" />
      <Path d="M150 224 C120 206 94 208 74 188 C108 176 144 192 150 224 Z" fill="#4C9971" />
      <Path d="M170 224 C198 208 226 210 248 190 C214 178 176 194 170 224 Z" fill="#3A8260" />
      {/* tomato */}
      <Circle cx="112" cy="206" r="30" fill="#D8432F" />
      <Path d="M96 190 C100 184 108 182 114 184" stroke="#F4A99C" strokeWidth="5" strokeLinecap="round" fill="none" />
      <Path d="M100 180 L112 186 L124 180 L118 190 L128 194 L114 194 L112 202 L108 194 L96 194 L106 190 Z" fill="#2D6A4F" />
      {/* orange */}
      <Circle cx="214" cy="208" r="26" fill="#F2A33A" />
      <Path d="M200 196 C204 190 210 188 216 189" stroke="#FBD18E" strokeWidth="5" strokeLinecap="round" fill="none" />
      <Path d="M214 182 C216 176 222 172 228 174 C226 180 220 184 214 182 Z" fill="#2D6A4F" />
      {/* sparkle dots */}
      <Circle cx="64" cy="64" r="5" fill="#F2B134" />
      <Circle cx="268" cy="126" r="4" fill="#F2B134" opacity="0.8" />
      <Circle cx="92" cy="40" r="3" fill="#2D6A4F" opacity="0.5" />
    </Svg>
  );
}
