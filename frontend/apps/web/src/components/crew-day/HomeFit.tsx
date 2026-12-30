'use client';

import { useQuery } from '@tanstack/react-query';
import { crewDays } from '@pantopus/api';
import { Card, Picks, Rows } from './parts';

const STORIES: { value: 1 | 2 | 3 | null; label: string }[] = [{ value: 1, label: 'One' }, { value: 2, label: 'Two' }, { value: 3, label: 'Three or more' }, { value: null, label: 'Not sure' }];
const YES_NO: { value: boolean | null; label: string }[] = [{ value: false, label: 'No' }, { value: true, label: 'Yes' }, { value: null, label: 'Not sure' }];
const DAYS: { value: 'weekday' | 'weekend' | 'any'; label: string }[] = [{ value: 'weekday', label: 'Weekdays' }, { value: 'weekend', label: 'Weekends' }, { value: 'any', label: 'Either' }];
/** The work a home's height changes the price of, on a server from before each kind of work had its own questions. */
const HIGH = ['gutter_cleaning', 'roof_moss', 'window_washing', 'holiday_lights'];

/** What a home is asked for this work, in the server's words and order. Null on a server that doesn't have them yet; undefined while they are read. */
export function useQuestions(service: string) {
  const { data, isError } = useQuery({ queryKey: ['crew-days', 'questions'], queryFn: crewDays.questions, staleTime: 3_600_000, retry: false });
  return isError ? null : data ? data.services.find((one) => one.service === service)?.questions ?? [] : undefined;
}

/** The few things about a home that change a crew's price or day. Unanswered is not the same as "Not sure": it isn't sent. */
export default function HomeFit({ service, fit, onFit }: { service: string; fit: crewDays.CrewDayFit; onFit: (fit: crewDays.CrewDayFit) => void }) {
  const questions = useQuestions(service);
  return (
    <div className="space-y-5">
      {questions === undefined && <p role="status" className="text-sm text-app-text-secondary">Loading the questions…</p>}
      {questions && questions.length > 0 && <p className="text-sm leading-5 text-app-text-secondary">These help a crew set its price. Skip any you like.</p>}
      {questions?.map(({ key, ask, options }) => <Picks key={`${service}.${key}`} legend={ask} name={`crew-day-${key}`} options={[...options, { value: null, label: 'Not sure' }]} value={fit[key]} onPick={(value) => onFit({ ...fit, [key]: value })} />)}
      {questions === null && HIGH.includes(service) && <Picks legend="How many stories?" name="crew-day-stories" options={STORIES} value={fit.stories} onPick={(stories) => onFit({ ...fit, stories })} />}
      {questions === null && service === 'gutter_cleaning' && <Picks legend="Gutter guards?" name="crew-day-guards" options={YES_NO} value={fit.guards} onPick={(guards) => onFit({ ...fit, guards })} />}
      <Picks legend="Which days?" name="crew-day-days" options={DAYS} value={fit.days ?? 'any'} onPick={(days) => onFit({ ...fit, days })} />
    </div>
  );
}

/** What this home answered, question by question. Nothing where its work asks nothing. */
export function Answers({ service, fit }: { service: string; fit: crewDays.CrewDayFit }) {
  const questions = useQuestions(service);
  if (!questions?.length) return null;
  return <Card title="Your answers"><Rows rows={questions.map(({ key, ask, options }) => ({ label: ask, value: options.find((one) => one.value === fit[key])?.label ?? 'Not sure', wide: true }))} /></Card>;
}

/** "Two stories, no gutter guards, weekends": what a home said, in a line. */
export function fitText(fit: crewDays.CrewDayFit = {}): string {
  return [fit.stories === 1 ? 'One story' : fit.stories === 2 ? 'Two stories' : fit.stories === 3 ? 'Three or more stories' : '',
    fit.guards === true ? 'gutter guards' : fit.guards === false ? 'no gutter guards' : '', fit.days === 'weekday' ? 'weekdays' : fit.days === 'weekend' ? 'weekends' : fit.days === 'any' ? 'any day' : ''].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
}
