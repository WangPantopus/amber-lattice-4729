"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { chatFromHere } from '@/lib/chatReturn';
import { ChevronRight, MessageCircle } from "lucide-react";
import clsx from "clsx";
import { chat } from "@pantopus/api";
import { pillarTokens, type Pillar } from "@/components/scheduling";
import { apiError } from "@/components/money/money";
import { toast } from "@/components/ui/toast-store";

/** The customer's chat with the business they booked: the same one Message on its page opens. */
export default function MessageBusiness({ business, pillar }: { business: { id: string; name: string }; pillar: Pillar }) {
  const router = useRouter();
  const tk = pillarTokens(pillar);
  const [busy, setBusy] = useState(false);
  const open = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await chat.createDirectChat(business.id);
      router.push(chatFromHere(`/app/chat/conversation/${encodeURIComponent(business.id)}`));
    } catch (err) {
      toast.error(apiError(err).message);
      setBusy(false);
    }
  };
  return (
    <button type="button" onClick={() => void open()} aria-busy={busy} data-testid="booking-message"
      className="flex w-full items-center gap-3 rounded-xl border border-app-border-strong bg-app-surface px-3 py-3 text-left shadow-sm hover:bg-app-hover aria-busy:opacity-60">
      <span className={clsx("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", tk.bgSoft, tk.text)}>
        <MessageCircle className="h-4 w-4" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 break-words text-[13px] font-bold text-app-text">Message {business.name}</span>
      <ChevronRight className="h-[15px] w-[15px] shrink-0 text-app-text-muted" aria-hidden />
    </button>
  );
}
