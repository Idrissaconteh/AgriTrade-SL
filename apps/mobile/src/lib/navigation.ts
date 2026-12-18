import { router } from "expo-router";

/** Go back when there is history; direct/deep-linked routes have no history. */
export function goBack(fallback = "/"): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace(fallback as never);
  }
}
