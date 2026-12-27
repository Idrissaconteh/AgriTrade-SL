import { api } from "./client";

export type AssistantRoute = "orders" | "profile" | "vendor-listings" | "vendor-store" | "vendor-edit-store" | "notifications" | "support" | "none";
export type AssistantReply = { conversationId: string; reply: string; category: string; suggestedRoute: AssistantRoute; supportCaseId: string | null };

export function askAssistant(input: { message: string; conversationId?: string; orderId?: string; pageContext?: string; language?: "en" | "kri" }) {
  return api<AssistantReply>("/assistant/chat", { method: "POST", body: input });
}
