import { type IconName } from "./Icon";
import { Screen } from "./Screen";
import { EmptyState } from "./States";
import { t } from "@/lib/strings";

/** A tab that is not built yet. It says so plainly instead of showing a broken screen. */
export function ComingSoon({ icon = "leaf", title }: { icon?: IconName; title: string }) {
  return (
    <Screen>
      <EmptyState icon={icon} title={`${title}: ${t.soon.title.toLowerCase()}`} text={t.soon.text} />
    </Screen>
  );
}
