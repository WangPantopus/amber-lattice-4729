// ============================================================
// A PERSON'S OWN INSIGHTS (docs/product/insights-2026-12-25, part 3)
// Their money (Pay & Wallet), and what happened to a post, a Moment, a plan, a listing or a task of theirs. The server
// writes the whole page, words and all (backend/services/insights/page.js); an app draws it and works nothing out.
// ============================================================

import { get, post } from '../client';

/** What a button does. `insights` opens another of these pages (`path`); an app leaves out a kind it doesn't know. */
export interface InsightAction {
  kind: string;
  label: string;
  id?: string;
  path?: string;
  /** `came`: how many people came. */
  count?: number;
  /** `see_offers`: whose, a `listing` or a `task`. `plan_again`: `same_people` when they can be asked again. */
  about?: string;
  /** `find_tasks`: only this kind of task. */
  category?: string;
}

export type InsightRow =
  | { kind: 'line'; label: string; sub: string | null; value: string }
  | { kind: 'item'; label: string; sub: string | null; value: string; action: InsightAction }
  | { kind: 'rule' };

export interface InsightCard {
  key: string;
  column: 'leading' | 'trailing';
  wide: boolean;
  icon: string | null;
  kicker: string | null;
  total: { text: string; tone: string } | null;
  title: string | null;
  size: string | null;
  body: string | null;
  tiles: Array<{ label: string; value: string }>;
  rows: InsightRow[];
  choices: InsightAction[];
  note: string | null;
  actions: InsightAction[];
}

export interface InsightTab {
  key: string;
  label: string;
  selected: boolean;
  path: string;
}

export interface InsightPage {
  version: number;
  title: string;
  sub: string | null;
  tabs: InsightTab[] | null;
  cards: InsightCard[];
  footer: Array<{ icon: string; text: string }>;
}

/** GET /api/insights/<path>: "money?period=month", "post/<id>", "moment/<id>", "plan/<id>", "listing/<id>", "listings", "task/<id>", "tasks?view=did". */
export async function getInsights(path: string): Promise<InsightPage> {
  const { page } = await get<{ page: InsightPage }>(`/api/insights/${path}`);
  return page;
}

/** POST /api/insights/plan/:id/came: the host's answer to "How many people came?", or null to skip it. */
export async function sayWhoCame(planId: string, count: number | null): Promise<InsightPage> {
  const { page } = await post<{ page: InsightPage }>(`/api/insights/plan/${planId}/came`, { count });
  return page;
}
