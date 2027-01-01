'use client';

import { useEffect, useRef, useState } from 'react';
import * as api from '@pantopus/api';
import { useMe } from '@/lib/me';
import { createBusinessDraft } from '../createDraft';
import { enrichPreview, findCandidate, isFromWebsite, refusalOf, type EnrichPreview, type FindResult } from './claimApi';
import FindStep from './FindStep';
import IsThisYouStep from './IsThisYouStep';
import ProveStep, { StepHeading, type ProveOutcome } from './ProveStep';
import ConfirmStep from './ConfirmStep';

// Find your business and prove it (K1–K6), behind the `business_claim` switch. In create mode it opens the create
// wizard; one that isn't listed starts from its own website, and "Enter it yourself instead" hands over to today's wizard. In claim mode it proves an
// existing business from that business's dashboard.

type Step = 'find' | 'match' | 'prove' | 'confirm';
const STEP_NUMBER: Record<Step, number> = { find: 1, match: 1, prove: 2, confirm: 3 };

function entityTypeFor(candidate: FindResult): string {
  if (candidate.kind === 'nonprofit') return 'nonprofit_501c3';
  if (candidate.kind === 'contractor_licence') return 'home_service';
  return 'for_profit';
}

export default function ClaimFlow({ mode, businessId: givenBusinessId = null, businessName = null, initialQuery = '', initialCandidateId = null, onManual, onExit, onDone }: {
  mode: 'create' | 'claim';
  /** Opened from a listing's "Claim it" on the business map (`cat:<pantopus_id>`): the flow starts at "Is this you?" with it. */
  initialCandidateId?: string | null;
  /** Claim mode: the business's own name, to ask before proving a record under another name. */
  businessName?: string | null;
  businessId?: string | null;
  initialQuery?: string;
  onManual: (query: string) => void;
  onExit: () => void;
  onDone: (businessId: string, published: boolean) => void;
}) {
  const { data: me } = useMe();
  const [step, setStep] = useState<Step>('find');
  const [query, setQuery] = useState(initialQuery);
  const [candidate, setCandidate] = useState<FindResult | null>(null);
  const [businessId, setBusinessId] = useState<string | null>(givenBusinessId);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<ReturnType<typeof refusalOf> | null>(null);
  const [enrich, setEnrich] = useState<EnrichPreview | null>(null);
  const [enrichFailed, setEnrichFailed] = useState(false);
  const [proof, setProof] = useState<ProveOutcome | null>(null);
  const [documentSent, setDocumentSent] = useState(false);
  const enrichFor = useRef<string | null>(null);
  const draftName = useRef<string | null>(null);
  /** The pick the create-mode draft was made for (its username comes from that name). */
  const draftFor = useRef<string | null>(null);

  useEffect(() => { if (initialQuery && !query) setQuery(initialQuery); }, [initialQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  // The business map's "Claim it": that one candidate, asked by id. Until it answers the first step waits; with no answer
  // (gone, or the server doesn't know the id) it is Find, with the name typed in when the link carried one.
  const [opening, setOpening] = useState(!!initialCandidateId);
  useEffect(() => {
    if (!initialCandidateId) return undefined;
    const controller = new AbortController();
    findCandidate(initialCandidateId, controller.signal)
      .then((answer) => {
        const found = (answer.results || []).find((r) => r.candidate_id === initialCandidateId) ?? answer.results?.[0];
        if (found) {
          setCandidate(found);
          setStep('match');
        }
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setOpening(false); });
    return () => controller.abort();
  }, [initialCandidateId]);

  const pick = (result: FindResult) => {
    setCandidate(result);
    setRefusal(null);
    setStep('match');
  };

  // "This is my business": the prefill is asked for in the background, the draft is made (create mode), then the proof.
  const confirmMine = async () => {
    if (!candidate || busy) return;
    setBusy(true);
    setRefusal(null);
    if (enrichFor.current !== candidate.candidate_id) {
      enrichFor.current = candidate.candidate_id;
      setEnrich(null);
      setEnrichFailed(false);
      const asked = candidate.candidate_id;
      enrichPreview({ candidate_id: candidate.candidate_id, source: candidate.source })
        .then((answer) => { if (enrichFor.current === asked) setEnrich(answer); })
        .catch(() => { if (enrichFor.current === asked) setEnrichFailed(true); });
    }
    try {
      let id = businessId;
      // A draft made for another pick and never proved has that pick's username, which can't change later: retire it
      // and make one for this pick. If it can't be retired, keep it and rename it.
      if (id && mode === 'create' && draftFor.current && draftFor.current !== candidate.candidate_id) {
        const retired = await api.businesses.deleteBusiness(id).then(() => true).catch(() => false);
        if (retired) {
          id = null;
          setBusinessId(null);
        }
      }
      if (!id) id = await createDraft(candidate);
      else if (mode === 'create' && draftName.current !== candidate.name) {
        await api.businesses.updateBusiness(id, { name: candidate.name, business_type: entityTypeFor(candidate) });
        draftName.current = candidate.name;
      }
      setBusinessId(id);
      setProof(null);
      setDocumentSent(false);
      // A website alone proves nothing, and the one way left, a document, can wait: on to the page it filled in.
      setStep(isFromWebsite(candidate) ? 'confirm' : 'prove');
    } catch (e) {
      setRefusal(refusalOf(e));
    } finally {
      setBusy(false);
    }
  };

  const createDraft = async (c: FindResult): Promise<string> => {
    const { id } = await createBusinessDraft({
      name: c.name,
      email: (me as { email?: string } | undefined)?.email,
      businessType: entityTypeFor(c),
      categories: c.category ? [c.category] : [],
      website: c.website_domain ? `https://${c.website_domain}` : undefined,
      publicPhone: c.phone_display && !c.phone_masked ? c.phone_display : undefined,
    });
    draftName.current = c.name;
    draftFor.current = c.candidate_id;
    return id;
  };

  const back = () => {
    setRefusal(null);
    if (step === 'find') onExit();
    else if (step === 'match') setStep('find');
    else if (step === 'prove') setStep('match');
    else if (step === 'confirm' && !proof) setStep(candidate && isFromWebsite(candidate) ? 'match' : 'prove');
  };

  // Not said while looking for the business: one that isn't listed goes on to a longer form with its own count.
  const n = STEP_NUMBER[step];

  return (
    <div className="min-h-screen bg-app-surface-raised" data-testid="business-onboarding">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8">
        <div className="flex items-center justify-between mb-5">
          {step === 'confirm' && proof ? <span /> : (
            <button data-testid="business-onboarding-back" onClick={back} className="text-sm text-app-text-secondary hover:text-app-text-strong">← Back</button>
          )}
          <div className="text-xs text-app-text-secondary" data-testid="business-onboarding-step">{step === 'find' ? null : `Step ${n} of 3`}</div>
        </div>
        <div className="h-2 bg-app-surface-sunken rounded-full overflow-hidden mb-6">
          <div className="h-2 bg-violet-600 transition-all" style={{ width: `${(n / 3) * 100}%` }} />
        </div>
        <div className="bg-app-surface rounded-xl border border-app-border p-5 sm:p-6">
          {step === 'find' && opening && <div className="h-40" aria-busy="true" data-testid="claim-opening" />}
          {step === 'find' && !opening && (
            <>
              <StepHeading title="Find your business">
                {mode === 'claim'
                  ? 'Find it in public records or listings, then prove it’s yours. Your page gets the Verified mark.'
                  : 'Type its name. If it’s in public records, we fill in the rest for you.'}
              </StepHeading>
              <FindStep
                query={query}
                onQueryChange={setQuery}
                businessId={businessId}
                onPick={pick}
                onManual={() => onManual(query)}
                claimMode={mode === 'claim'}
              />
            </>
          )}
          {step === 'match' && candidate && (
            <>
              <StepHeading title="Is this you?">{foundIn(candidate)}</StepHeading>
              <IsThisYouStep
                result={candidate}
                businessName={mode === 'claim' ? businessName : null}
                busy={busy}
                refusal={refusal}
                onConfirm={() => void confirmMine()}
                onNotMine={() => { setCandidate(null); setStep('find'); }}
              />
            </>
          )}
          {step === 'prove' && candidate && businessId && (
            <ProveStep
              businessId={businessId}
              candidate={candidate}
              onProved={(outcome) => { setProof(outcome); setStep('confirm'); }}
              onSkip={() => { setProof(null); setStep('confirm'); }}
              onDocumentSent={() => { setDocumentSent(true); setStep('confirm'); }}
            />
          )}
          {step === 'confirm' && candidate && businessId && (
            <ConfirmStep
              mode={mode}
              businessId={businessId}
              candidate={candidate}
              enrich={enrich}
              enrichFailed={enrichFailed}
              proof={proof}
              documentSent={documentSent}
              onDone={(published) => onDone(businessId, published)}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function foundIn(c: FindResult): string {
  if (isFromWebsite(c)) return 'We read this on your website. You can change any of it later.';
  if (c.source === 'public_record') return `We found this in ${c.source_label}${/s$/i.test(c.source_label) ? "'" : "'s"} records.`;
  if (c.source === 'map_place') return 'We found this on the map.';
  return 'We found this in a business listing.';
}
