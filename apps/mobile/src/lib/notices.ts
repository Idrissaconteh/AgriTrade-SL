import type { NotificationRow } from "@/api/account";
import type { IconName } from "@/components/Icon";
import { money } from "@/lib/format";

/** One plain sentence for every kind of notice the server sends. Unknown kinds still show something kind. */
export function describe(n: NotificationRow): { icon: IconName; text: string } {
  const p = n.payload as Record<string, string | number | undefined>;
  const amount = typeof p.amountMinor === "number" ? money(p.amountMinor) : "";
  switch (n.type) {
    case "communication_message": return { icon: "bell", text: "You have a private message from AgriTrade. Open Messages & Notices to read it." };
    case "communication_warning": return { icon: "warning", text: "You have an official AgriTrade notice. Review the required actions and deadline in Messages & Notices." };
    case "communication_announcement": return { icon: "info", text: "AgriTrade has a new marketplace announcement." };
    case "platform_fee_changed":
      return {
        icon: "wallet",
        text: typeof p.previousBps === "number" && typeof p.newBps === "number"
          ? `The AgriTrade fee on your produce sales changed from ${p.previousBps / 100}% to ${p.newBps / 100}%. This applies to new orders only. Existing orders keep their original rate.`
          : "The AgriTrade fee for new orders has changed. Check your wallet for the current rate.",
      };
    case "price_alert": return { icon: "trend-up", text: `${p.cropName ?? "A crop"} is now about ${amount} per ${String(p.unitName ?? "unit").toLowerCase()} at ${p.marketName ?? "the market"}.` };
    case "order_paid": return { icon: "cash", text: "A buyer paid for an order. Get it ready to hand over." };
    case "order_paid_buyer": return { icon: "check-circle", text: "Your payment went through. The seller will get your order ready." };
    case "order_fulfilled": return { icon: "box", text: "The seller handed over your order. Please confirm you received it." };
    case "order_completed": return { icon: "check-circle", text: "An order is complete." };
    case "order_disputed": return { icon: "warning", text: "A problem was reported on an order. We are looking at it." };
    case "order_expired": return { icon: "clock", text: "An order ran out of time and was cancelled." };
    case "order_rate": return { icon: "star", text: "How was your order? Leave a rating." };
    case "rating_received": return { icon: "star", text: `You got a new rating${p.stars ? `: ${p.stars} stars` : ""}.` };
    case "complaint_upheld": return { icon: "warning", text: "A complaint about your order was upheld." };
    case "refund_recorded": return { icon: "refresh", text: `A refund of ${amount} was recorded for your order.` };
    case "refund_paid": return { icon: "refresh", text: `Your refund of ${amount} was paid.` };
    case "withdrawal_completed": return { icon: "wallet", text: `Your withdrawal of ${amount} was sent.` };
    case "withdrawal_failed": return { icon: "x-circle", text: `Your withdrawal of ${amount} did not go through. The money is back in your balance.` };
    case "vendor_approved": return { icon: "verified", text: "You are approved! Your store is ready." };
    case "vendor_rejected": return { icon: "warning", text: `We need you to fix something${p.reason ? `: ${p.reason}` : "."}` };
    case "listing_sell_soon": return { icon: "clock", text: "Some of your produce should be sold soon." };
    case "listing_expired": return { icon: "leaf", text: "Some of your produce has passed its best and was taken off sale." };
    case "listing_auto_paused": return { icon: "pause", text: "A listing was paused because it was not confirmed as available." };
    case "listing_hidden": return { icon: "block", text: "One of your listings was hidden by our team." };
    case "listing_restored": return { icon: "check-circle", text: "One of your listings is visible again." };
    case "stock_confirm_prompt": return { icon: "help", text: "Is your produce still available? Please confirm." };
    case "crop_request_approved": return { icon: "sprout", text: `Your crop request was approved${p.name ? `: ${p.name}` : "."}` };
    case "crop_request_rejected": return { icon: "sprout", text: `Your crop request was not accepted${p.reason ? `: ${p.reason}` : "."}` };
    case "crop_request_duplicate": return { icon: "sprout", text: `That crop already exists${p.existingName ? ` as ${p.existingName}` : ""}. You can use it now.` };
    case "account_status_changed": return { icon: "info", text: "The status of your account changed." };
    default: return { icon: "bell", text: "You have a new notice." };
  }
}
