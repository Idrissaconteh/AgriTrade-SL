import { useState } from "react";
import { View } from "react-native";

import { unblockStore, type BlockedStore } from "@/api/account";
import { Button } from "@/components/Button";
import { Header } from "@/components/Header";
import { Screen } from "@/components/Screen";
import { Banner, EmptyState, ErrorState, SkeletonList, errorMessage } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { t } from "@/lib/strings";
import { colors, radius, space } from "@/theme/tokens";

export default function BlockedScreen() {
  const { data, error, loading, reload } = useApi<{ items: BlockedStore[] }>("/blocks");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<unknown>(null);

  async function undo(id: string) {
    setBusy(id); setProblem(null);
    try { await unblockStore(id); reload(); } catch (e) { setProblem(e); }
    setBusy(null);
  }

  return (
    <Screen onRefresh={reload}>
      <Header title={t.account.blocked} />
      {problem ? <Banner tone="error" text={errorMessage(problem)} /> : null}
      {loading ? <SkeletonList count={2} /> : error && !data ? <ErrorState error={error} onRetry={reload} /> : !data || data.items.length === 0 ? (
        <EmptyState icon="block" title={t.account.blockedNone} text={t.account.blockedNoneText} />
      ) : data.items.map((s) => (
        <View key={s.storeId} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
          <Text variant="title" style={{ flex: 1 }}>{s.name}</Text>
          <Button title={t.account.unblock} variant="secondary" onPress={() => undo(s.storeId)} loading={busy === s.storeId} />
        </View>
      ))}
    </Screen>
  );
}
