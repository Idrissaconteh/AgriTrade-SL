import { Redirect } from "expo-router";

import { useSession } from "@/session/SessionProvider";
import { Splash } from "@/components/Splash";

/** The front door: send the person to where they belong (browsing, onboarding, or their tabs). */
export default function Index() {
  const { destination, landing } = useSession();
  if (!destination) return <Splash />;
  // right after a sign in that brought a guest cart along, a buyer lands on the cart (the Cart screen clears this when it opens)
  const target = landing && destination === "/(buyer)/home" ? landing : destination;
  return <Redirect href={target as never} />;
}
