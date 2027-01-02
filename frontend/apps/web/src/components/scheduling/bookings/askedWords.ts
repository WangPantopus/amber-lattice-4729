// What became of a new time a business asked its customer about, in the business's words. Until a yes, the old time stands.

import type { AskedNewTime, Booking } from "@pantopus/types";
import { formatDayTime } from "./format";

export type AskedTone = "waiting" | "good" | "quiet" | "problem";

export function askedWords(asked: AskedNewTime, startAt: string, tz: string): { label: string; line: string; tone: AskedTone } {
  const from = formatDayTime(asked.from, tz);
  const to = formatDayTime(asked.to, tz);
  switch (asked.state) {
    case "asked":
      return { label: "Waiting", tone: "waiting", line: `Asked about ${to}. No answer yet, so it stays ${from}.` };
    case "not_told":
      return { label: "Not delivered", tone: "problem", line: `We couldn’t send the question about ${to}. It stays ${from}.` };
    case "agreed":
      return { label: "Moved", tone: "good", line: `Said yes to ${to}. It was ${from}.` };
    case "moved":
      return { label: "Moved", tone: "good", line: `Moved to another time, ${formatDayTime(startAt, tz)}. It was ${from}.` };
    case "kept":
      return { label: "Said no", tone: "quiet", line: `Said no to ${to}. It stays ${from}.` };
    case "taken":
      return { label: "Time taken", tone: "problem", line: `Said yes to ${to}, but that time isn’t free any more. It stays ${from}.` };
    case "unanswered":
      return { label: "No answer", tone: "problem", line: `Didn’t answer about ${to}. It stays ${from}.` };
    case "canceled":
      return { label: "Canceled", tone: "quiet", line: "This visit was canceled." };
  }
}

/** The same line for a list of bookings, while the visit is still to come. */
export const askedLine = ({ asked, start_at }: Booking, tz: string): string | null =>
  asked && asked.state !== "canceled" && Date.parse(start_at) > Date.now() ? askedWords(asked, start_at, tz).line : null;
