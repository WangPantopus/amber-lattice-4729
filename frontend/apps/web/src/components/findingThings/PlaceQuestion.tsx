'use client';

import { WhereAreYou, WhichPlace } from '@/components/dayHelp/FirstVisit';
import { WORDS } from '@/lib/findingThings';
import { Looking, TroubleLine } from './parts';
import type { Ideas } from './useIdeas';

/** "Where are you?" and "Which Springfield?", in the server's words. `bare`: without what happens to the place (in Ask Pantopus, where the question itself is kept). */
export default function PlaceQuestion({ ideas, typed, onType, headingId, bare = false }: {
  ideas: Ideas;
  /** The words being typed, held by the screen while the question is open, so resizing keeps them. */
  typed: string | null; onType: (words: string) => void;
  headingId?: string; bare?: boolean;
}) {
  const { question, busy } = ideas;
  if (!question) return null;
  const title = question.message?.title ?? WORDS.where.title;
  const line = question.message?.line ?? null;
  const note = bare ? null : question.message?.note ?? null;
  const trouble = busy && ideas.slow ? <Looking onStop={ideas.stop} /> : ideas.trouble && !busy ? <TroubleLine trouble={ideas.trouble} /> : null;
  const named = (kind: string) => question.actions.find((action) => action.kind === kind)?.label;
  const type = named('type_place') ?? null;
  if (question.state === 'which') {
    // Back to the field, with what they typed still in it.
    const typeAgain = () => {
      ideas.askWhere();
      onType(typed ?? '');
      // They asked to type: the keyboard is in the field, after what is there, not on the new question's name.
      setTimeout(() => {
        // In this card: another one can have its own question open.
        const field = document.getElementById(headingId ?? '')?.closest('[data-testid="whereAreYou"]')?.querySelector('input');
        field?.focus();
        field?.setSelectionRange(field.value.length, field.value.length);
      }, 60);
    };
    return <WhichPlace headingId={headingId} title={title} line={line} note={note} places={question.places} under={question.places_line} type={type === null ? null : { label: type, onPress: typeAgain }} busy={busy} trouble={trouble} onPick={(id) => ideas.lookIn({ kind: 'picked', id })} />;
  }
  return (
    <WhereAreYou headingId={headingId} title={title} line={line} note={note} use={named('use_location') ?? 'Use my location'} type={type} field={WORDS.field}
      deniedWords={type === null ? WORDS.deniedFriends : WORDS.denied} finding={ideas.locating} denied={ideas.denied} busy={busy} typed={typed} onType={(words) => { ideas.typing(); onType(words); }}
      onUseLocation={ideas.locate} onPlace={(text) => ideas.lookIn({ kind: 'typed', text })} trouble={trouble}
      instead={type === null ? { label: WORDS.startPlan, href: '/app/plans/new' } : undefined} />
  );
}
