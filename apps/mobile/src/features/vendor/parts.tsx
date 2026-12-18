import { Badge } from "@/components/Chip";
import type { IconName } from "@/components/Icon";
import { t } from "@/lib/strings";
import type { ListingStatus, OwnerOption } from "@/api/vendor";

const TONE: Record<ListingStatus, "good" | "warn" | "bad" | "neutral"> = {
  draft: "neutral", active: "good", paused: "warn", sold_out: "warn", expired: "bad", removed: "neutral", hidden_by_admin: "bad",
};
const ICON: Record<ListingStatus, IconName> = { draft: "list", active: "check-circle", paused: "pause", sold_out: "x-circle", expired: "clock", removed: "trash", hidden_by_admin: "block" };

export function ListingStatusBadge({ status }: { status: ListingStatus }) {
  return <Badge icon={ICON[status]} label={t.vendor.status[status]} tone={TONE[status]} />;
}

/** "bag" or "kg", with the set size for sets. */
export const optionUnit = (o: Pick<OwnerOption, "unit" | "piecesPerSet">) =>
  o.unit.code === "set" && o.piecesPerSet ? t.listing.setOf(o.piecesPerSet) : o.unit.name.toLowerCase();

/** Whole numbers show no decimals; kg and lb show up to two. */
export const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, "").replace(/\.$/, ""));
