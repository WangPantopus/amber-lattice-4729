import { getAuthToken, refreshAuthSession } from "@pantopus/api";

/**
 * Booking needs no account, so the server reads a sign-in over an hour old as nobody's, and the booking would be a
 * guest's. This renews one that has run out, and says whether it did; it throws when that can't be done just now. A sign-in
 * that has ended is left as it is: these pages work signed out.
 */
export async function renewSignIn(): Promise<boolean> {
  if (getAuthToken() === null) return false;
  return (await profile())?.status === 401 && refreshSignIn();
}

// Asked directly: the API client would leave the page for a sign-in that has ended.
const profile = () => fetch("/api/users/profile", { credentials: "same-origin", cache: "no-store" }).catch(() => null);

async function refreshSignIn() {
  const renewed = await refreshAuthSession({ trigger: "booking" });
  if (renewed.status === "transient") throw new Error("We couldn't reach Pantopus. Try again.");
  return renewed.status === "success";
}

/** Only the original account may continue after a refresh. An unavailable read is not a sign-out. */
export async function matchesBookingAccount(id: string): Promise<boolean> {
  let response = await profile();
  if (response?.status === 401) {
    if (!await refreshSignIn()) return false;
    response = await profile();
  }
  if (response?.status === 401) return false;
  const current = response?.ok ? (await response.json().catch(() => null))?.user?.id : null;
  if (!current) throw new Error("We couldn’t check your sign-in. Try again.");
  return current === id;
}
