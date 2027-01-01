'use client';

// After the county records a sale (VERIFY2): "Do you still live here?" on Place and on the home's dashboard, where
// its notification opens. Nothing is removed here: "I moved out" opens the leave-this-home step.

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import * as api from '@pantopus/api';
import type { SaleQuestion as SaleQuestionAnswer, VerifyOptions } from '@pantopus/api';
import { IconTile } from '@/components/archetypes/place';
import { toast } from '@/components/ui/toast-store';
import { failureMessage } from '@/components/home/share/shareFailure';
import { removalLink } from '@/components/home/member-removals/removalModel';
import { isVersion2 } from './version2';
import { invalidateVerifyOptions, useVerifyOptions } from './useVerifyOptions';
import { CONFIRM_WORDS, plainDay } from './fastVerifyWords';

const VerifyPromptSheet = dynamic(() => import('../VerifyPromptSheet'), { ssr: false });

const solid = 'min-h-11 rounded-xl bg-primary-600 px-4 text-[14.5px] font-semibold text-white hover:bg-primary-700 disabled:opacity-50';
const quiet = 'min-h-11 rounded-xl border border-app-border px-4 text-[14.5px] font-semibold text-app-text hover:bg-app-hover disabled:opacity-50';

interface SaleQuestionProps<Options> { homeId: string; address: string; options: Options; className?: string }

/** Nothing at all without a version 2 answer and its question. */
export default function SaleQuestionCard({ options, ...rest }: SaleQuestionProps<VerifyOptions | null | undefined>) {
  if (!isVersion2(options) || !options.sale_question) return null;
  return <SaleQuestion options={options} question={options.sale_question} {...rest} />;
}

function SaleQuestion({ homeId, address, options, question, className = '' }: SaleQuestionProps<VerifyOptions> & { question: SaleQuestionAnswer }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState(false);
  // They said yes and a check has to pass once more, until the server's next answer says so itself.
  const [saidYes, setSaidYes] = useState(false);
  useEffect(() => { setSheet(false); setSaidYes(false); }, [homeId, question.sale_date]);
  const answered = saidYes || question.answer === 'still_here';

  const answer = async (which: 'still_here' | 'moved_out') => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.homeVerify.answerSaleQuestion(homeId, which);
      if (which === 'moved_out' || result.leave) { router.push(removalLink(homeId, 'self')); return; }
      if (result.needs_check) setSaidYes(true);
      else toast.success('Thanks. Nothing changes for you.');
      await invalidateVerifyOptions(queryClient, homeId);
    } catch (failure) {
      toast.error(failureMessage(failure, 'Your answer couldn’t be saved. Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Do you still live here?" data-testid="sale-question" className={`rounded-2xl border border-app-border bg-app-surface p-4 shadow-sm ${className}`}>
      <div className="flex items-start gap-3">
        <IconTile icon={ShieldCheck} tone="sky" size={38} />
        <p className="min-w-0 flex-1 pt-0.5 text-[14.5px] font-semibold leading-5 text-app-text">
          {answered ? CONFIRM_WORDS.onceMore
            : <>County records show this home was sold on {plainDay(question.sale_date)}. Do you still live here?</>}
        </p>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 sm:pl-[50px]">
        {answered ? (
          <button type="button" className={solid} onClick={() => setSheet(true)}>{CONFIRM_WORDS.main}</button>
        ) : (
          <>
            <button type="button" disabled={busy} className={solid} onClick={() => void answer('still_here')}>Yes, I live here</button>
            <button type="button" disabled={busy} className={quiet} onClick={() => void answer('moved_out')}>I moved out</button>
          </>
        )}
      </div>
      {sheet ? <VerifyPromptSheet open onClose={() => setSheet(false)} homeId={homeId} address={address} verifyOptions={options} /> : null}
    </section>
  );
}

/** The same card where the page doesn't read verify-options itself (the home's dashboard). */
export function HomeSaleQuestion({ homeId, address, className }: { homeId: string; address: string; className?: string }) {
  const { data } = useVerifyOptions(homeId);
  return <SaleQuestionCard homeId={homeId} address={address} options={data} className={className} />;
}
