import { Tabs } from "expo-router";

import { FloatingTabBar } from "@/components/FloatingTabBar";
import { Icon, type IconName } from "@/components/Icon";
import { t } from "@/lib/strings";
import { colors } from "@/theme/tokens";

const icon = (name: IconName) => function TabIcon({ focused }: { focused: boolean }) {
  return <Icon name={name} size="lg" color={focused ? colors.primaryDark : colors.muted} strong={focused} />;
};

export default function VendorTabs() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <FloatingTabBar {...props} />}>
      <Tabs.Screen name="dashboard" options={{ title: t.tabs.dashboard, tabBarIcon: icon("dashboard") }} />
      <Tabs.Screen name="listings" options={{ title: t.tabs.listings, tabBarIcon: icon("sprout") }} />
      <Tabs.Screen name="orders" options={{ title: t.tabs.orders, tabBarIcon: icon("orders") }} />
      <Tabs.Screen name="store" options={{ title: t.tabs.store, tabBarIcon: icon("store") }} />
      <Tabs.Screen name="profile" options={{ title: t.tabs.profile, tabBarIcon: icon("profile") }} />
    </Tabs>
  );
}
