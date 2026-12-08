import { getAuthToken, refreshAuthSession } from "@pantopus/api";

/**
 * Booking needs no account, so the server reads a sign-in over an hour old as nobody's, and the booking would be a
 * guest's. This renews one that has run out, and says whether it did; it throws when that can't be done just now. A sign-in
 * that has ended is left as it is: these pages work signed out.
 */
export async function renewSignIn(): Promise<boolean> {
  if (getAuthToken() === null) return false;
  // Asked directly: the API client would leave the page for a sign-in that has ended.
  const res = await fetch("/api/users/profile", { credentials: "same-origin" }).catch(() => null);
  if (res?.status !== 401) return false;
  const renewed = await refreshAuthSession({ trigger: "booking" });
  if (renewed.status === "transient") throw new Error("We couldn't reach Pantopus. Try again.");
  return renewed.status === "success";
}
