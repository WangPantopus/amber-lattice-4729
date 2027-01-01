import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Look } from '@/components/takenCareOf/parts';
import type { MapsPlace } from '@/lib/mapsApps';

/** A fact that matters before saying yes: the time, the price, who sees it, what can't be undone. */
export interface Fact { icon: LucideIcon; title: string; line?: string; /** Said, without the weight of the others. */ quiet?: boolean }

export interface DecisionButton {
  label: string;
  onPress?: () => void;
  href?: string;
  /** `href` is another website: it opens in a tab of its own, and isn't told where it was opened from. */
  outside?: boolean;
  /** A place outside Pantopus: the button asks which maps app. */
  maps?: MapsPlace;
  disabled?: boolean;
  /** What it is doing, in place of its label ("Sending to Pier Kitchen…"). */
  working?: string;
}

export interface Option { id: string; label: string; price?: string }

/**
 * Everything a decision says, always in this order: what it is; the exact words or picture when something is sent; two or
 * three facts; the yes, which names the act and the amount; one quiet second choice; what happens if they do nothing.
 */
export interface DecisionView {
  look?: Look;
  /** Done already, before anything is decided again ("You told them at 10:38 PM"). */
  before?: string;
  title: string;
  line?: string;
  /** The exact words that go out. */
  words?: string;
  /** While the person changes them. */
  onWords?: (words: string) => void;
  /** What is asked for, where the words are the person's own; or who gets them ("Sam gets:"). */
  wordsLabel?: string;
  /** The most letters they may be. */
  wordsMax?: number;
  /** A card's picture and words. */
  card?: { picture: ReactNode; words: string };
  facts?: Fact[];
  /** Something to fill in that belongs to the facts (until when a table is held). */
  extra?: ReactNode;
  /** Pick one. */
  options?: { list: Option[]; picked: string; onPick: (id: string) => void };
  /** Each one is its own next step. */
  steps?: { title: string; list: { label: string; onPress: () => void }[] };
  /** Something under way, or why it didn't work, above the buttons. */
  status?: ReactNode;
  /** Why the yes can't be used now. */
  warning?: string;
  /** Nothing left for them to do. */
  good?: string;
  yes?: DecisionButton & { plain?: boolean; /** What the yes also does, right below it. */ note?: string };
  /** The quiet second choices; usually one. */
  others?: DecisionButton[];
  /** What happens if they do nothing. */
  nothing?: string;
  /** Beside the yes instead of under it. */
  sideBySide?: DecisionButton;
  /** A business decides in violet. */
  business?: boolean;
}

/** Just sent, and an offer that follows from it ("Every weekday?"). */
export interface SentView {
  title: string;
  line: string;
  offer?: { title: string; line: string; yes: DecisionButton; no: DecisionButton };
  /** Nothing more to ask: the way out. */
  close?: DecisionButton;
}
