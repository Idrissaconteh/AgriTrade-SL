import { View } from "react-native";

import { getDistricts } from "@/api/auth";
import { Chip } from "@/components/Chip";
import { ErrorState, SkeletonList } from "@/components/States";
import { Text } from "@/components/Text";
import { useApi } from "@/hooks/useApi";
import { space } from "@/theme/tokens";

/** Pick one district by tapping (no typing), grouped by province. */
export function DistrictPicker({ value, onChange, label }: { value: string | null; onChange: (id: string) => void; label: string }) {
  const { data, error, loading, reload } = useApi<{ items: Awaited<ReturnType<typeof getDistricts>>["items"] }>("/catalog/districts");
  if (loading) return <SkeletonList count={2} />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const provinces = [...new Set(data.items.map((d) => d.province ?? "Other"))];
  return (
    <View style={{ gap: space.md }}>
      <Text variant="label">{label}</Text>
      {provinces.map((p) => (
        <View key={p} style={{ gap: space.sm }}>
          <Text variant="muted">{p}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
            {data.items.filter((d) => (d.province ?? "Other") === p).map((d) => (
              <Chip key={d.id} label={d.name} selected={value === d.id} onPress={() => onChange(d.id)} />
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}
