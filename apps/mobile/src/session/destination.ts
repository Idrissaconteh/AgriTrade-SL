import type { AuthUser, OnboardingStatus } from "@/api/types";

export type Phase = "loading" | "signedOut" | "signedIn" | "offline";

/** Where the person belongs right now. Pure, so it is easy to check. */
export type Destination =
  | "/welcome" | "/onboarding/buyer" | "/onboarding/vendor" | "/onboarding/waiting" | "/(buyer)/home" | "/(vendor)/dashboard";

export function destinationFor(phase: Phase, user: AuthUser | null, onboarding: OnboardingStatus | null): Destination | null {
  // A person who is not signed in is a guest: they browse the buyer tabs and sign in only when they need an account (checkout, orders).
  if (phase === "signedOut") return "/(buyer)/home";
  if (phase !== "signedIn" || !user || !onboarding) return null;
  if (user.activeRole === "vendor") {
    if (onboarding.reviewStatus === "approved") return "/(vendor)/dashboard";
    if (onboarding.reviewStatus === "pending_review" || onboarding.reviewStatus === "rejected") return "/onboarding/waiting";
    return "/onboarding/vendor";
  }
  return onboarding.onboardingStatus === "complete" ? "/(buyer)/home" : "/onboarding/buyer";
}

