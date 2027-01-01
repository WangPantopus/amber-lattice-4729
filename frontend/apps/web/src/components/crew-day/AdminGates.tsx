import { CircleAlert, CircleCheck, CircleX } from 'lucide-react';
import type { crewDays } from '@pantopus/api';
import { Card } from './parts';

const NAMES: Record<string, string> = { money: 'Money', people: 'People on duty', product: 'The product' };

/** Money, people and product: all three have to be open for anything new that is paid. Nobody opens one from here. */
export default function Gates({ gates, title = 'Before anything new is paid' }: { gates: crewDays.AdminCrewDayGate[]; title?: string }) {
  if (!gates.length) return null;
  return (
    <Card title={title}><ul className="divide-y divide-app-border-subtle">{gates.map((gate) => (
      <li key={gate.key} className="flex items-start gap-2.5 py-3 first:pt-0 last:pb-0">{gate.open && gate.no_new_day ? <CircleAlert className="mt-0.5 h-5 w-5 flex-none text-app-warning" aria-hidden /> : gate.open ? <CircleCheck className="mt-0.5 h-5 w-5 flex-none text-app-success" aria-hidden /> : <CircleX className="mt-0.5 h-5 w-5 flex-none text-app-warning" aria-hidden />}
        <div className="min-w-0"><p className="text-sm font-semibold leading-5 text-app-text">{NAMES[gate.key] ?? gate.key}: {gate.open ? (gate.no_new_day ? 'open for homes only' : 'open') : 'closed'}</p>{gate.open && gate.no_new_day && <p className="text-sm leading-5 text-app-text-strong">{gate.no_new_day} Homes can still reserve on days that are open.</p>}{gate.reasons.map((reason) => <p key={reason} className="text-sm leading-5 text-app-text-strong">{reason}</p>)}</div></li>))}</ul></Card>
  );
}
