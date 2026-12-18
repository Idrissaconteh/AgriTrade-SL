import {
  AlertTriangle, ArrowLeft, ArrowRight, Apple, Ban, Banknote, BarChart3, Bell, BellRing, Box, BadgeCheck, Calendar, Camera, Carrot, Check, CheckCircle2, ChevronDown, ChevronRight,
  Circle, CircleDollarSign, ClipboardList, Clock, Copy, CreditCard, Flag, Heart, HelpCircle, Home, Image as ImageIcon, Info, LayoutDashboard, Leaf, Link, Lock, LogOut, Mail,
  MapPin, Minus, Package, Pause, Percent, Phone, Play, Plus, Receipt, RefreshCw, Search, Settings, Share2, ShieldCheck, ShoppingBag, SlidersHorizontal, Sprout, Star, Store,
  Tag, Trash2, TrendingDown, TrendingUp, Truck, User, Wallet, WifiOff, Wheat, X, XCircle, Eye, EyeOff, Salad, Cherry, Grape, Fish, Egg, Milk, Banana, Citrus, Nut, type LucideIcon,
} from "lucide-react-native";

import { decorativeAccessibilityProps } from "@/lib/accessibility";
import { colors, iconSize } from "@/theme/tokens";

/** The one icon family for the whole app (Lucide: same stroke, same corners, same size scale). Add a name here before using it. */
export const ICONS = {
  home: Home, search: Search, cart: ShoppingBag, orders: Package, profile: User, bell: Bell, "bell-ring": BellRing, heart: Heart, share: Share2,
  "chevron-right": ChevronRight, "chevron-down": ChevronDown, back: ArrowLeft, forward: ArrowRight, plus: Plus, minus: Minus, trash: Trash2, close: X, check: Check, "check-circle": CheckCircle2,
  "x-circle": XCircle, pin: MapPin, truck: Truck, store: Store, leaf: Leaf, sprout: Sprout, apple: Apple, carrot: Carrot, wheat: Wheat, star: Star, clock: Clock, wallet: Wallet,
  cash: Banknote, "trend-up": TrendingUp, "trend-down": TrendingDown, chart: BarChart3, tag: Tag, percent: Percent, filters: SlidersHorizontal, camera: Camera, image: ImageIcon,
  lock: Lock, eye: Eye, "eye-off": EyeOff, phone: Phone, mail: Mail, settings: Settings, shield: ShieldCheck, verified: BadgeCheck, warning: AlertTriangle, info: Info,
  offline: WifiOff, refresh: RefreshCw, logout: LogOut, flag: Flag, block: Ban, copy: Copy, link: Link, box: Box, list: ClipboardList, dashboard: LayoutDashboard, calendar: Calendar,
  card: CreditCard, receipt: Receipt, help: HelpCircle, pause: Pause, play: Play, coin: CircleDollarSign, dot: Circle, salad: Salad, cherry: Cherry, grape: Grape, fish: Fish,
  egg: Egg, milk: Milk, banana: Banana, citrus: Citrus, nut: Nut,
} as const satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

interface Props {
  name: IconName;
  size?: keyof typeof iconSize | number;
  color?: string;
  /** Thicker lines for the active tab and key actions. */
  strong?: boolean;
  /** Fill the shape (heart saved, star rated). */
  filled?: boolean;
}

/**
 * Icons sit next to a visible word almost everywhere, so they are hidden from screen readers. When an icon is the only thing on a
 * control, the control itself carries the accessibilityLabel (see IconButton).
 */
export function Icon({ name, size = "md", color = colors.text, strong, filled }: Props) {
  const C = ICONS[name];
  const px = typeof size === "number" ? size : iconSize[size];
  return <C size={px} color={color} strokeWidth={strong ? 2.4 : 1.9} fill={filled ? color : "none"} {...decorativeAccessibilityProps()} />;
}

/** A crop category key to a fitting icon (falls back to a leaf). */
export function categoryIcon(key: string | null | undefined): IconName {
  const k = (key ?? "").toLowerCase();
  if (k.includes("fruit")) return "apple";
  if (k.includes("veg")) return "carrot";
  if (k.includes("grain") || k.includes("cereal") || k.includes("rice")) return "wheat";
  if (k.includes("root") || k.includes("tuber")) return "sprout";
  if (k.includes("leaf")) return "salad";
  if (k.includes("nut") || k.includes("legume") || k.includes("bean")) return "nut";
  if (k.includes("fish")) return "fish";
  if (k.includes("egg") || k.includes("poultry")) return "egg";
  if (k.includes("dairy")) return "milk";
  if (k.includes("spice") || k.includes("herb")) return "leaf";
  return "leaf";
}
