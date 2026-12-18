import { useState } from "react";
import { View } from "react-native";

import { sendReport, type ReportReason, type ReportTarget } from "@/api/account";
import { Chip } from "@/components/Chip";
import { Field } from "@/components/Field";
import { Text } from "@/components/Text";
import { FormSheet } from "@/features/orders/parts";
import { t } from "@/lib/strings";
import { space } from "@/theme/tokens";

const REASONS: ReportReason[] = ["fake", "unsafe", "not_fresh", "abusive", "other"];

/** Report a listing, a store or a rating. The server limits how many reports one person can send a day. */
export function ReportSheet({ targetType, targetId, onClose, onSent }: { targetType: ReportTarget; targetId: string; onClose: () => void; onSent: () => void }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  return (
    <FormSheet title={t.account.reportTitle} intro={t.account.reportIntro} confirmLabel={t.account.reportSend} ready={!!reason} onClose={onClose}
      onSubmit={async () => { await sendReport({ targetType, targetId, reason: reason!, ...(note.trim() ? { note: note.trim() } : {}) }); onSent(); }}>
      <Text variant="label">{t.account.reportReason}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
        {REASONS.map((r) => <Chip key={r} label={t.account.reasons[r]} selected={reason === r} onPress={() => setReason(r)} />)}
      </View>
      <Field label={t.account.reportNote} value={note} onChangeText={setNote} multiline maxLength={500} autoCapitalize="sentences" />
    </FormSheet>
  );
}
