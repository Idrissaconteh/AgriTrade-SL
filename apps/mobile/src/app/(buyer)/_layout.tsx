import { Tabs } from "expo-router";

import { FloatingTabBar } from "@/components/FloatingTabBar";
import { Icon, type IconName } from "@/components/Icon";
import { t } from "@/lib/strings";
import { colors } from "@/theme/tokens";

const icon = (name: IconName) => function TabIcon({ focused }: { focused: boolean }) {
  return <Icon name={name} size="lg" color={focused ? colors.primaryDark : colors.muted} strong={focused} />;
};

export default function BuyerTabs() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <FloatingTabBar {...props} />}>
      <Tabs.Screen name="home" options={{ title: t.tabs.home, tabBarIcon: icon("home") }} />
      <Tabs.Screen name="search" options={{ title: 'Market', tabBarIcon: icon("store") }} />
      <Tabs.Screen name="cart" options={{ title: t.tabs.cart, tabBarIcon: icon("cart") }} />
      <Tabs.Screen name="orders" options={{ title: t.tabs.orders, tabBarIcon: icon("orders") }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarIcon: icon("mail") }} />
      <Tabs.Screen name="profile" options={{ title: t.tabs.profile, tabBarIcon: icon("profile") }} />
    </Tabs>
  );
}
