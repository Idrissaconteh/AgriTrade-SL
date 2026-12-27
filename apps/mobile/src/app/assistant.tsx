import { router } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { askAssistant, type AssistantRoute } from "@/api/assistant";
import { Button } from "@/components/Button";
import { Card } from "@/components/Card";
import { Icon } from "@/components/Icon";
import { Screen } from "@/components/Screen";
import { Banner, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { useSession } from "@/session/SessionProvider";
import { colors, family, radius, space } from "@/theme/tokens";

type Message = { role: "user" | "assistant"; text: string };
const FUNCTIONS = [
  { label: "Account and login", prompt: "I need help with my account or login.", guide: ["Open Profile from the main navigation.", "Choose verification, password or account details.", "Never share your password or verification code."] },
  { label: "Orders and delivery", prompt: "I need help with an order or delivery.", guide: ["Open Orders and select the affected order.", "Check the order timeline, payment state and fulfilment option.", "Use Report a problem from the order if the issue remains."] },
  { label: "Payments and refunds", prompt: "I need help with a payment or refund.", guide: ["Open Orders and select the order you paid for.", "Check whether payment is pending, confirmed or needs review.", "Do not pay twice; refunds and payment corrections require admin review."] },
  { label: "Vendor listings and prices", prompt: "I need help managing a listing, stock or price.", guide: ["Open Vendor listings and select the produce.", "Edit the stock, unit price, photos or visibility.", "A price outside the admin limit is flagged until it is reviewed."] },
  { label: "Store details and map", prompt: "I need help editing my store details or map location.", guide: ["Open Vendor store, then Edit store details.", "Update the name, description, district or address.", "Use the map preview to confirm the location; ask support if the point is wrong."] },
  { label: "Report a problem", prompt: "I want to report a problem.", guide: ["Choose the affected order, produce or store when possible.", "Describe the exact screen, button and message you saw.", "The request is sent to support when the assistant cannot resolve it."] },
  { label: "Technical troubleshooting", prompt: "Something is not working in the app.", guide: ["Check your connection and try the same action once more.", "Record the screen, button and exact error message.", "If it is outside the assistant's known steps, it is escalated to an administrator."] },
] as const;

export default function AssistantScreen() {
  const { user } = useSession();
  const [messages, setMessages] = useState<Message[]>([{ role: "assistant", text: "Hello. I can help with AgriTrade orders, payments, accounts, vendor stores and technical problems." }]);
  const [draft, setDraft] = useState("");
  const [conversationId, setConversationId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showFunctions, setShowFunctions] = useState(false);
  const [selectedFunction, setSelectedFunction] = useState<(typeof FUNCTIONS)[number] | null>(null);

  async function send() {
    const message = draft.trim();
    if (!message || busy) return;
    setDraft(""); setError(""); setBusy(true);
    setMessages((current) => [...current, { role: "user", text: message }]);
    try {
      const result = await askAssistant({ message, conversationId, pageContext: "assistant" });
      setConversationId(result.conversationId);
      setMessages((current) => [...current, { role: "assistant", text: result.reply }]);
      if (result.supportCaseId) setMessages((current) => [...current, { role: "assistant", text: "I could not resolve this automatically, so I sent it to AgriTrade support for review." }]);
      if (result.suggestedRoute !== "none") openRoute(result.suggestedRoute);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  }

  function openRoute(route: AssistantRoute) {
    const routes: Partial<Record<AssistantRoute, string>> = { orders: user?.activeRole === "vendor" ? "/(vendor)/orders" : "/(buyer)/orders", profile: user?.activeRole === "vendor" ? "/(vendor)/profile" : "/(buyer)/profile", "vendor-listings": "/(vendor)/listings", "vendor-store": "/(vendor)/store", "vendor-edit-store": "/vendor/edit-store", notifications: "/notifications", support: "/assistant" };
    const target = routes[route];
    if (target) router.push(target as never);
  }

  return <Screen>
    <View style={styles.brandRow}>
      <View style={styles.brandMark}><Text style={styles.brandLetters}>AT</Text><Icon name="leaf" size={22} color={colors.onPrimary} strong /></View>
      <View style={styles.brandCopy}><Text variant="h1">AgriTrade Assistant</Text><Text variant="caption" style={styles.brandCaption}>SMART LOCAL SUPPORT</Text></View>
    </View>
    <Text variant="muted">Ask about your account, orders, payments, store or listings. Never share a password or PIN.</Text>
    <View style={styles.functionWrap}>
      <Pressable style={styles.functionTrigger} onPress={() => setShowFunctions((value) => !value)} accessibilityRole="button" accessibilityState={{ expanded: showFunctions }}>
        <View style={styles.triggerCopy}><Icon name="help" size="sm" color={colors.primary} /><Text style={styles.triggerText}>{selectedFunction?.label ?? "Choose what you need help with"}</Text></View>
        <Icon name="chevron-down" size="sm" color={colors.primary} />
      </Pressable>
      {showFunctions ? <View style={styles.functionMenu}>{FUNCTIONS.map((item) => <Pressable key={item.label} style={styles.functionItem} onPress={() => { setSelectedFunction(item); setDraft(item.prompt); setShowFunctions(false); }}><Text>{item.label}</Text><Icon name="chevron-right" size="sm" color={colors.muted} /></Pressable>)}</View> : null}
    </View>
    {error ? <Banner tone="error" text={error} /> : null}
    {selectedFunction ? <Card style={styles.guideCard}><View style={styles.guideHeading}><Icon name="info" size="sm" color={colors.primary} /><Text variant="bodyStrong">Suggested steps</Text></View>{selectedFunction.guide.map((step, index) => <View key={step} style={styles.guideStep}><Text style={styles.stepNumber}>{String(index + 1)}</Text><Text style={styles.guideText}>{step}</Text></View>)}</Card> : null}
    <View style={styles.thread}>{messages.map((message, index) => <View key={`${message.role}-${index}`} style={[styles.bubble, message.role === "user" ? styles.userBubble : styles.assistantBubble]}><Text style={message.role === "user" ? styles.userText : undefined}>{message.text}</Text></View>)}</View>
    <Card style={styles.composer}>
      <TextInput value={draft} onChangeText={setDraft} placeholder="Describe your problem..." placeholderTextColor={colors.faint} multiline maxLength={2_000} style={styles.input} editable={!busy} onSubmitEditing={send} />
      <Button title="Send" onPress={send} loading={busy} disabled={!draft.trim()} compact />
    </Card>
    <Pressable onPress={() => openRoute("support")} accessibilityRole="button"><Text variant="caption" style={styles.note}>If the assistant cannot solve it, AgriTrade support will review the case.</Text></Pressable>
  </Screen>;
}

const styles = StyleSheet.create({
  brandRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  brandMark: { width: 58, height: 58, borderRadius: 20, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  brandLetters: { color: colors.onPrimary, fontFamily: family.extrabold, fontSize: 18, lineHeight: 20, letterSpacing: 1 },
  brandCopy: { flex: 1, gap: 2 },
  brandCaption: { color: colors.primary, fontFamily: family.semibold, letterSpacing: 1.1 },
  functionWrap: { zIndex: 2, gap: space.xs },
  functionTrigger: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: space.md, flexDirection: "row", alignItems: "center", justifyContent: "space-between", backgroundColor: colors.surface },
  triggerCopy: { flexDirection: "row", alignItems: "center", gap: space.sm },
  triggerText: { color: colors.primary, fontFamily: family.semibold },
  functionMenu: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface, overflow: "hidden" },
  functionItem: { minHeight: 44, paddingHorizontal: space.md, borderBottomWidth: 1, borderBottomColor: colors.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  guideCard: { backgroundColor: colors.primarySoft, borderColor: colors.primarySoft },
  guideHeading: { flexDirection: "row", alignItems: "center", gap: space.sm },
  guideStep: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
  stepNumber: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, color: colors.onPrimary, textAlign: "center", lineHeight: 22, fontFamily: family.bold, fontSize: 12 },
  guideText: { flex: 1, color: colors.text },
  thread: { gap: space.sm },
  bubble: { maxWidth: "88%", padding: space.md, borderRadius: radius.lg },
  userBubble: { alignSelf: "flex-end", backgroundColor: colors.primary },
  assistantBubble: { alignSelf: "flex-start", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  userText: { color: colors.onPrimary },
  composer: { gap: space.md },
  input: { minHeight: 72, maxHeight: 140, padding: space.md, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, color: colors.text, fontFamily: family.regular, fontSize: 16, textAlignVertical: "top" },
  note: { color: colors.muted, textAlign: "center" },
});
