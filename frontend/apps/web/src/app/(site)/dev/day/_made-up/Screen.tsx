'use client';

// Draws one designed screen from the site's own components and the made-up content beside it. Buttons, Undo and moving
// from screen to screen work; nothing is sent anywhere.

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Ban, Camera, CloudOff, FileText, Lock, QrCode } from 'lucide-react';
import { askAboutToday, AskBar } from '@/components/hub/TodayAskBar';
import { TodayHalfSwitch } from '@/components/hub/AroundYou';
import SkyCard from '@/components/sky/SkyCard';
import type { TodaySkyInput } from '@/components/sky/todaySky';
import AskThread, { type Answer } from '@/components/dayHelp/AskThread';
import { FirstVisit, OneAnswer, WhereAreYou } from '@/components/dayHelp/FirstVisit';
import LinkPage from '@/components/dayHelp/LinkPage';
import { LOOKS } from '@/components/dayHelp/looks';
import { FIELDS } from '@/components/dayHelp/pictures';
import RegularThing from '@/components/dayHelp/RegularThing';
import { DayCard, LocalStories, RightNow } from '@/components/dayHelp/RightNow';
import Trip, { DatedRows } from '@/components/dayHelp/Trip';
import { Added, Face, ForTheHouse, OneAtATime, ThenOneAtATime } from '@/components/dayHelp/YourWeek';
import WithDecision, { type Opened } from '@/components/decision/WithDecision';
import AgeLine from '@/components/takenCareOf/AgeLine';
import { AllSetCard, CouldNotCheckCard, NeedsYouCard, NeedsYouWaiting, TakingCareLine, UndoLine } from '@/components/takenCareOf/NeedsYouCard';
import { CouldNotLoad, PageFrame, Row, RowList, RowsWaiting, Section, TEXT_BUTTON } from '@/components/takenCareOf/parts';
import { TakingCareRows } from '@/components/takenCareOf/TodayNeeds';
import { TheList } from '@/components/takenCareOf/TakenCareOf';
import { useShortWindow, useTwoColumns } from '@/components/takenCareOf/useTwoColumns';
import { GROUPS } from './captions';
import { behind, busyGroups, choices, coffeeNeed, decisions, houseJobs, linkView, nothingYet, others, sent, takenCareOf, WHERE, type LinkAnswer } from './day';
import { LOOP } from './pictures';
import { useKept } from './useKept';

const HOME = '/dev/day';
const COMING = [{ id: 'bins', top: 'Mar', day: '4', title: 'Garbage and recycling', line: 'Thursday' }, { id: 'walk', top: 'Mar', day: '6', title: 'Saturday walk', line: '9:00 AM · 5 going' }, { id: 'trip', top: 'Mar', day: '9', title: 'Denver', line: 'Tuesday to Friday', href: `${HOME}/trip` }];
interface Weather { temp: number; label: string; condition: string; hours: string[][]; at: number }
const day = (time: string, zone = '-08:00', date = '02') => Date.parse(`2027-03-${date}T${time}:00${zone}`);
const SUN = { sunrise: '2027-03-02T06:47', sunset: '2027-03-02T17:56' };
const NOON: Weather = { at: day('12:00'), temp: 60, label: 'Sunny', condition: 'clear', hours: [['Now', '60°'], ['1 PM', '61°'], ['2 PM', '61°'], ['3 PM', '60°'], ['4 PM', '58°'], ['5 PM', '55°']] };
const MORNING: Weather = { at: day('07:05'), temp: 53, label: 'Clearing', condition: 'partly', hours: [['Now', '53°'], ['8 AM', '54°'], ['9 AM', '56°'], ['10 AM', '58°'], ['11 AM', '60°'], ['Noon', '61°']] };
const AFTERNOON: Weather = { at: day('13:00'), temp: 61, label: 'Partly sunny', condition: 'partly', hours: [['Now', '61°'], ['2 PM', '61°'], ['3 PM', '60°'], ['4 PM', '58°'], ['5 PM', '55°'], ['6 PM', '52°']] };

// One object for each weather, so the picture isn't drawn afresh on every render.
const skies = new Map<Weather, TodaySkyInput>();
function skyOf(weather: Weather): TodaySkyInput {
  const made = skies.get(weather) ?? { condition: weather.condition, tempF: weather.temp, timeZone: 'America/Los_Angeles', ...SUN };
  skies.set(weather, made);
  return made;
}
const DENVER_AT = day('08:02', '-07:00', '10');
const DENVER: TodaySkyInput = { condition: 'snow', tempF: 38, timeZone: 'America/Denver', sunrise: '2027-03-10T06:18', sunset: '2027-03-10T18:03' };

/** Today around whatever the screen is about. */
function Day({ half = 'home', onHalf, needs, date = 'Tue, Mar 2', where = WHERE, sky, top, bare = false, weather = NOON, single = false, askHref = askAboutToday(null) }: {
  half?: 'home' | 'around' | null; onHalf?: (half: 'home' | 'around') => void; needs: ReactNode; date?: string; where?: string; sky?: ReactNode; top?: ReactNode; askHref?: string;
  /** Without the Ask bar's neighbors: away, or still loading. */
  bare?: boolean;
  weather?: Weather;
  /** One column: a decision is open beside it. */
  single?: boolean;
}) {
  const two = useTwoColumns() && !single;
  const first = useShortWindow() && !two;
  return (
    <div className="mx-auto max-w-3xl px-4 py-6 xl:max-w-[1200px]">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-xl font-bold text-app-text">Today <span className="text-[15px] font-semibold text-app-text-secondary">{date}</span></h1><p className="text-[14px] font-medium text-app-text-secondary">{where}</p></div>
        {half ? <div className="w-full sm:w-80 [&>div]:mb-0"><TodayHalfSwitch half={half} onChange={(next) => onHalf?.(next)} /></div> : null}
      </div>
      {top}
      {half === 'around' ? <div className="space-y-6">{needs}</div> : (
        <div className="space-y-4 xl:grid xl:grid-cols-[minmax(0,7fr)_minmax(0,6fr)] xl:items-start xl:gap-6 xl:space-y-0">
          <div className="space-y-4">
            {first ? needs : null}
            {sky ?? <SkyCard short className="rounded-2xl" at={weather.at} moment={weather.at} temp={weather.temp} label={weather.label} chips={['High 61°', 'Low 44°']} input={skyOf(weather)} />}
            {bare && half === null ? null : <AskBar href={askHref} />}
            {two || first ? null : needs}
            {bare ? null : <div className="hidden grid-cols-6 rounded-2xl border border-app-border bg-app-surface p-4 text-center xl:grid">{weather.hours.map(([hour, degrees]) => <div key={hour}><p className="text-[13px] font-semibold text-app-text-secondary">{hour}</p><p className="mt-1 text-[16px] font-bold text-app-text">{degrees}</p></div>)}</div>}
            {bare ? null : <Section title="Coming up at home" action={<Link href="/app/place/today" className={TEXT_BUTTON}>Calendar</Link>}><DatedRows rows={COMING} /></Section>}
          </div>
          {two ? <div className="space-y-4">{needs}</div> : null}
        </div>
      )}
    </div>
  );
}

const doing = (count: number) => `Pantopus is taking care of ${count} things`;
const TaskLine = ({ count }: { count: number }) => <TakingCareLine label={doing(count)} href={`${HOME}/list`} />;
/** The line, or on a wide window the things themselves. */
function Doing() {
  return useTwoColumns() ? <TakingCareRows page={takenCareOf(false)} line={doing(4)} path={HOME} repeats={{ coffee: 'Weekdays' }} /> : <TaskLine count={4} />;
}

export default function Screen({ id }: { id: string }) {
  const router = useRouter();
  // Opened by its address, "Added, with Undo" has something added; come to from anywhere but the Add button, nothing was.
  const go = (screen: string) => { if (screen === 'week-added') setAdded(false); router.push(`${HOME}/${screen}`); };
  const [picked, setPicked] = useKept('picked', 'drip');
  const [words, setWords] = useKept<string | null>('words', null);
  const [jobs, setJobs] = useKept<ReadonlySet<string>>('jobs', new Set(houseJobs.map((job) => job.id)));
  const [skipped, setSkipped] = useKept('skipped', false);
  const [added, setAdded] = useKept('added', true);
  const [wrong, setWrong] = useKept('wrong', 'It wasn’t ready');
  const [typed, setTyped] = useKept<string | null>('typed', null);
  const [draft, setDraft] = useKept('draft', '');
  const [step, setStep] = useState(0);
  const [denied] = useState(false);
  const [idea, setIdea] = useState(0);
  const [asked, setAsked] = useKept('asked', 'Lunch before my 1 o’clock, something light');
  const [answer, setAnswer] = useState<LinkAnswer>(null);
  const [reminded, setReminded] = useState(false);

  const going = (id === 'link-yes' && answer !== 'no') || (id === 'link-neighbor' && (answer === 'yes' || answer === 'reminding'));
  const link = linkView(id === 'link-yes' ? 'link-neighbor' : id, answer, setAnswer, reminded, () => { setReminded(true); setAnswer('yes'); }, going);
  if (link) return <LinkPage view={link} />;

  const all = { ...decisions(go, picked, setPicked, wrong, setWrong, () => { setSkipped(true); go('coffee'); }), ...choices(go, picked, setPicked) };
  if (id === 'tell-edit') { const tell = all.tell; all['tell-edit'] = { ...tell, words: words ?? tell.words, onWords: setWords, others: [{ label: 'Put back our words', onPress: () => { setWords(null); go('tell'); } }] }; }
  if (id === 'tell' && words) all.tell = { ...all.tell, words };
  if (id === 'refund-words') all['refund-words'] = { ...all.refund, words: words ?? all.refund.words, onWords: setWords };
  const view = all[id];

  const twoMore = skipped ? '1 more, next by 7:40' : '2 more, next by 7:40';
  const morning = (
    <>
      {skipped ? <UndoLine title="Oat cortado" says="Skipped. You weren’t charged." onUndo={() => setSkipped(false)} /> : null}
      {skipped ? <NeedsYouCard lead={{ ...others(go)[0], buttons: [] }} others={others(go).slice(1)} rows={2} moreHref={`${HOME}/busy`} moreLine={twoMore} incomplete={false} trying={false} onRetry={() => undefined} />
        : <Needs lead={coffeeNeed(() => setSkipped(true), () => go('change'))} rest={others(go)} more={twoMore} />}
      <Doing />
    </>
  );
  const lunch = <><RightNow look={LOOKS.food} title="45 minutes free. Lunch?" lines={['Ginger bowl at Pier Kitchen, $12.40', '6-minute walk from work']} yes={{ label: 'See lunch', onPress: () => go('buy') }} no={{ label: 'Not today', onPress: () => go('quiet') }} /><Doing /></>;
  const half = (next: 'home' | 'around') => go(next === 'around' ? 'around' : 'quiet');
  const today = (needs: ReactNode, more: Partial<Parameters<typeof Day>[0]> = {}) => <Day needs={needs} onHalf={half} {...more} />;
  const ideas = [{ title: 'Riverfront loop', lines: ['18-minute walk · Free', 'Starts 4 minutes from work'] }, { title: 'Mill Pond path', lines: ['25-minute walk · Free', 'Starts 6 minutes from work'] }];

  const list = (page = takenCareOf(false)) => (
    <PageFrame title="Taken care of" back={HOME} testId="made-up-list" action={page.empty ? null : <span className="inline-flex min-h-[44px] items-center rounded-full border border-app-border-strong bg-app-surface px-4 text-[15px] font-semibold text-app-text">Pause all</span>}>
      <TheList page={page} openId={null} controls={{ busy: null, pauseAll: async () => undefined, run: async () => undefined }} repeats={{ coffee: 'Weekdays' }} hrefOf={(row) => `${HOME}/${row}`} onReceipt={go}
        alsoLast={<Row look={{ icon: Lock, tile: 'bg-app-surface-sunken text-app-text-secondary' }} title="What Pantopus can use" onOpen={() => go('permission')} />} />
    </PageFrame>
  );
  const coffee = (
    <PageFrame title="Oat cortado" back={`${HOME}/list`} testId="made-up-coffee">
      <RegularThing onChange={(word) => { setPicked(''); go(`word-${word}`); }}
        sentence={['Order an ', { id: 'drink', label: 'oat cortado' }, ' from ', { id: 'cafe', label: 'Mill Café' }, ' for ', { id: 'time', label: '7:42 pickup' }, ' on ', { id: 'days', label: 'weekdays' }, ', until ', { id: 'until', label: 'March 31' }, '. Never more than ', { id: 'limit', label: '$7 a day' }, '.']}
        next={skipped ? { title: 'Next: Thursday, pickup 7:42', line: 'Tomorrow is skipped. You won’t be charged.' } : { title: 'Next: tomorrow, pickup 7:42', line: 'We tell you at 7:00. Skip by 7:25, or we order it at 7:30.' }}
        skip={{ label: skipped ? 'Undo the skip' : 'Skip tomorrow', onPress: () => setSkipped((was) => !was) }} controls={[{ label: 'Pause', onPress: () => go('list') }, { label: 'Stop for good', onPress: () => go('list') }]}
        lately={[{ id: 'a', day: 'Today', line: 'Picked up at 7:42 · $6.25', onOpen: () => go('receipt') }, { id: 'b', day: 'Monday', line: 'Picked up at 7:44 · $6.25', onOpen: () => go('receipt') }, { id: 'c', day: 'Friday', line: 'You skipped it' }]} />
    </PageFrame>
  );
  const week = (children: ReactNode) => <PageFrame title="Your week" note="March 1 to 7" back={HOME} testId="made-up-week">{children}</PageFrame>;
  const ask = (reply: Answer) => <PageFrame title="Ask Pantopus" back={HOME} testId="made-up-ask"><AskThread turns={[{ id, asked, answer: reply }]} draft={draft} onDraft={setDraft} onStop={() => { setDraft(asked); go('ask'); }} onAsk={(next) => { setAsked(next); setDraft(''); go('ask-looking'); }} /></PageFrame>;
  const firstVisit = (
    <div className="mx-auto max-w-2xl px-4 py-6"><h1 className="text-xl font-bold text-app-text">Today <span className="text-[15px] font-semibold text-app-text-secondary">Tue, Mar 2</span></h1><p className="mb-4 text-[14px] font-medium text-app-text-secondary">No address yet</p>
      <FirstVisit picture={FIELDS} askHref={`${HOME}/ask`} onChoose={(choice) => go(choice === 'friends' ? 'week-added' : 'where')} choices={[{ id: 'lunch', look: LOOKS.food, label: 'Lunch nearby' }, { id: 'do', look: LOOKS.walk, label: 'Something to do' }, { id: 'done', look: LOOKS.help, label: 'Get something done' }, { id: 'friends', look: LOOKS.people, label: 'See friends' }]} /></div>
  );
  const cafe = (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <h1 className="text-xl font-bold text-app-text">Mill Café</h1><p className="mb-5 text-[14px] font-semibold text-violet-700 dark:text-violet-300">Open for orders</p>
      <NeedsYouCard business rows={0} moreHref={`${HOME}/cafe-table`} moreLine="A table for 7 on Saturday?" incomplete={false} trying={false} onRetry={() => undefined} others={[{ ...others(go)[1], id: 'table' }]}
        lead={{ ...coffeeNeed(() => undefined, () => undefined), id: 'orders', look: LOOKS.shop, title: '2 new orders', subtitle: 'The oldest has waited 4 minutes', line: null, buttons: [{ key: 'orders', label: 'See the orders', filled: true, busy: false, waits: false, moves: false, href: '/app/businesses' }] }} />
      <div className="my-2"><TaskLine count={2} /></div>
      <div role="group" aria-label="Quick actions" className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([[QrCode, 'Take payment'], [Ban, 'Mark sold out'], [FileText, 'Send invoice'], [Camera, 'Post a Moment']] as const).map(([Icon, label]) => <Link key={label} href="/app/businesses" className="flex min-h-[92px] flex-col items-start justify-center rounded-xl border border-app-border bg-app-surface p-3.5 hover:border-violet-300"><Icon aria-hidden className="h-5 w-5 text-violet-700 dark:text-violet-300" /><span className="mt-1.5 text-[15px] font-bold text-app-text">{label}</span></Link>)}</div>
    </div>
  );

  // What a decision was opened from.
  const under = (): ReactNode => {
    if (['receipt', 'wrong', 'refund', 'refund-words', 'refund-confirmed'].includes(id)) return list();
    if (id === 'refund-requested') return list(takenCareOf(true));
    if (id.startsWith('word-')) return coffee;
    if (id.startsWith('cafe-')) return cafe;
    if (['buy', 'sending', 'refused', 'unknown', 'price', 'declined', 'offline-order', 'permission', 'harbor', 'other-card', 'buy-other'].includes(id)) return today(lunch, { single: true });
    if (['change', 'skip-failed'].includes(id)) return today(morning, { single: true, weather: MORNING });
    const lead = behind(go)[id];
    return today(<><Needs lead={lead} rest={[]} more={null} /><TaskLine count={4} /></>, { single: true, weather: ['sent', 'sent-once', 'too-late'].includes(id) ? MORNING : NOON });
  };
  const closeTo = ['receipt', 'wrong', 'refund', 'refund-words', 'refund-requested', 'refund-confirmed'].includes(id) ? 'list' : id.startsWith('word-') ? 'coffee' : id.startsWith('cafe-') ? 'cafe' : ['change', 'skip-failed'].includes(id) ? 'today' : id === 'where' ? 'first-visit' : ['buy', 'sending', 'refused', 'price', 'declined', 'offline-order', 'permission', 'harbor', 'other-card', 'buy-other'].includes(id) ? 'idea' : 'quiet';
  const opened: Opened = id === 'sent' || id === 'sent-once' ? { kind: 'sent', view: id === 'sent' ? sent(go) : { ...sent(go), offer: undefined } } : view ? { kind: 'decision', view } : null;
  if (opened || id === 'where') {
    return (
      <WithDecision opened={id === 'where' ? { kind: 'other', name: 'Where are you?', body: (heading) => <WhereAreYou headingId={heading} finding={false} denied={denied} typed={typed} onType={setTyped} onUseLocation={() => go('answer')} onPlace={() => { setTyped(null); go('answer'); }} /> } : opened} onClose={() => go(closeTo)}>
        {id === 'where' ? firstVisit : under()}
      </WithDecision>
    );
  }

  switch (id) {
    case 'first-visit': return firstVisit;
    case 'answer': return <PageFrame title="Something to do" note="Near Waterfront Way, Vancouver" back={`${HOME}/first-visit`} testId="made-up-answer"><OneAnswer picture={LOOP} name={idea ? 'Mill Pond path' : 'Riverfront loop'} line={idea ? 'A 25-minute walk. Free. It starts 6 minutes away.' : 'An 18-minute walk. Free. It starts 4 minutes away.'} go={[{ label: 'Take me there', href: '/app/map' }]} another={{ label: 'Another idea', onPress: () => setIdea((was) => 1 - was) }} /></PageFrame>;
    case 'today': return today(morning, { weather: MORNING });
    case 'still-skip': return today(skipped ? morning : <><Needs lead={{ ...coffeeNeed(() => setSkipped(true), () => undefined), line: 'Sent. You can skip until the café accepts', buttons: coffeeNeed(() => setSkipped(true), () => undefined).buttons.slice(0, 1) }} rest={others(go).slice(0, 1)} more="1 more, next by 7:40" /><Doing /></>, { weather: MORNING });
    case 'no-notices': return today(<><Needs lead={{ ...coffeeNeed(() => undefined, () => undefined), look: LOOKS.noNotices, title: 'No coffee ordered today', subtitle: 'Notifications are off, so we couldn’t tell you first. You weren’t charged.', line: null, buttons: [{ key: 'on', label: 'Turn on notifications', filled: true, busy: false, waits: false, moves: false, href: '/app/settings/notifications' }, { key: 'now', label: 'Order it now for $6.25', filled: false, busy: false, waits: false, moves: true, onPress: () => go('sent-once') }] }} rest={[]} more={null} /><Doing /></>, { weather: MORNING });
    case 'idea': return today(lunch);
    case 'quiet': return today(<><AllSetCard title="You’re all set." body="Enjoy your afternoon." /><Doing /></>, { weather: AFTERNOON });
    case 'around': return today(<><RightNow look={LOOKS.walk} title={ideas[idea].title} lines={ideas[idea].lines} yes={{ label: 'Take me there', href: '/app/map' }} no={{ label: 'Another idea', onPress: () => setIdea((was) => 1 - was) }} /><LocalStories title="Around Camas" stories={[{ id: '1', title: 'Waterfront market opens an hour later this spring', line: 'Events · 4 replies', href: '/app/today?half=around' }, { id: '2', title: 'Mill Road repaving starts Thursday at 8', line: 'Roads & safety · 2 replies', href: '/app/today?half=around' }, { id: '3', title: 'School board picks a new start time', line: 'Kids & schools · 11 replies', href: '/app/today?half=around' }]} /></>, { half: 'around' });
    case 'loading': return today(<NeedsYouWaiting />, { bare: true, sky: <div role="status" aria-label="Loading the weather" className="min-h-[188px] animate-pulse rounded-2xl bg-app-border motion-reduce:animate-none" /> });
    case 'slow': return today(morning, { weather: MORNING, top: <AgeLine always readAt={new Date(2027, 2, 2, 6, 58).getTime()} updating /> });
    case 'today-failed': return today(<CouldNotLoad title="Couldn’t load your day" body="It may be your connection, or it may be us. Things you’ve set up, like weekday coffee, may still go ahead." trying={false} onRetry={() => go('quiet')} />, { bare: true, sky: <div className="flex min-h-[188px] items-center justify-center rounded-2xl bg-app-border"><CloudOff aria-hidden className="h-9 w-9 text-app-text-secondary" /></div> });
    case 'part-failed': return today(<><CouldNotCheckCard heading title="We couldn’t check what needs you" body="Something may be waiting. Things you’ve set up, like weekday coffee, may still go ahead." trying={false} onRetry={() => go('quiet')} /><TaskLine count={4} /></>, { weather: AFTERNOON });
    case 'busy': return <PageFrame title="Needs you" note="3 before 8:00. The rest can wait." back={`${HOME}/today`} testId="made-up-busy">{busyGroups(go).map((group) => <Section key={group.title} title={group.title}><RowList>{group.needs.map((need) => <Row key={need.id} look={need.look} title={need.title} line={need.line} onOpen={need.onOpen} />)}</RowList></Section>)}</PageFrame>;
    case 'list': return list();
    case 'list-empty': return list(nothingYet);
    case 'list-loading': return <PageFrame title="Taken care of" back={HOME} testId="made-up-loading"><Section title="Coming up"><RowsWaiting rows={4} label="Loading what Pantopus is taking care of" /></Section><Section title="Done today"><RowsWaiting rows={2} label="Loading what was done" /></Section></PageFrame>;
    case 'coffee': return coffee;
    case 'week': return week(<><ForTheHouse jobs={houseJobs} picked={jobs} onPick={(job) => setJobs((was) => { const next = new Set(was); if (!next.delete(job)) next.add(job); return next; })} onAdd={() => { setAdded(true); router.push(`${HOME}/week-added`); }} whoSees="Sam will see these too." />
      <ThenOneAtATime note="These send a message, so we ask you one at a time." rows={[{ id: 'friends', look: LOOKS.people, title: '2 friends want to join Saturday', line: 'Lee and Marcus', onOpen: () => go('week-added') }, { id: 'bins', lead: <Face letter="S" tone={2} />, title: 'Ask Sam to take the bins?', line: 'You’re back late on Wednesday', onOpen: () => go('week-added') }]} /></>);
    case 'week-added': return week(<>
      {added ? <Added title={`${jobs.size} added for the house`} line={jobs.size === 1 ? 'Sam sees it too' : 'Sam sees them too'} onUndo={() => { setAdded(false); go('week'); }} /> : null}
      {step === 0 ? <OneAtATime people={['Lee', 'Marcus']} title="Lee and Marcus want to join Saturday" line="That makes 7 of you." yes={{ label: 'Say yes', onPress: () => setStep(1) }} no={{ label: 'Not this time', onPress: () => setStep(1) }} after="1 more after this" />
        : step === 1 ? <OneAtATime people={['Sam']} title="Ask Sam to take the bins?" line="Sam sees only this message." words="Can you put the bins out on Wednesday? By 8:00, just this once. Please answer by 6:00. After that it’s back with Maya." yes={{ label: 'Ask Sam', onPress: () => setStep(2) }} no={{ label: 'I’ll do it', onPress: () => setStep(2) }} after={null} />
          : <AllSetCard title="You’re all set." body="Enjoy your week." />}</>);
    case 'trip': return <PageFrame title="Denver" note="March 9 to 12" back={HOME} testId="made-up-trip"><Trip told="We’ve told only Sam and Priya." days={[{ id: '9', top: 'Tue', day: '9', title: 'Fly at 2:10 PM', line: 'PDX to Denver · $284' }, { id: '10', top: 'Wed', day: '10', title: 'Meeting at 10:00', line: '12-minute walk from your hotel' }, { id: '11', top: 'Thu', day: '11', title: 'Dinner with the team', line: '7:00 PM · near Union Station' }, { id: '12', top: 'Fri', day: '12', title: 'Home by 6:30 PM', line: 'Denver to PDX' }]}
      home={[{ id: 'pet', look: LOOKS.pet, title: 'Biscuit', line: 'Sam is feeding and walking' }, { id: 'packages', look: LOOKS.packages, title: 'Packages', line: 'Priya next door is picking up' }, { id: 'coffee', look: LOOKS.coffee, title: 'Weekday coffee', line: 'Off until Monday the 15th', onOpen: () => go('coffee') }]} /></PageFrame>;
    case 'away': return <Day bare half={null} date="Wed, Mar 10" where="Union Station, Denver" top={<AgeLine always offline readAt={new Date(2027, 2, 10, 8, 2).getTime()} updating={false} />}
      sky={<SkyCard short className="rounded-2xl" at={DENVER_AT} moment={DENVER_AT} temp={38} label="Light snow" chips={['7:02 AM at home']} input={DENVER} />}
      needs={<><DayCard large look={LOOKS.walk} title="You’re free until 9:45" line="Then it’s a 12-minute walk to your 10:00." /><DayCard look={LOOKS.home} title="Home is covered" line="Sam has Biscuit. Priya has the packages." href={`${HOME}/trip`} /><TaskLine count={2} /></>} />;
    case 'ask': return ask({ kind: 'found', line: 'Here’s one that fits.', decision: { ...all.buy, nothing: undefined } });
    case 'ask-looking': return ask({ kind: 'looking', line: 'Looking for lunch near work…' });
    case 'ask-nothing': return ask({ kind: 'nothing', title: 'Nothing fits in 45 minutes', line: 'Harbor Deli is the nearest fit, but you’d be back at 1:10, after your 1:00 meeting starts.', buttons: [{ label: 'See Harbor Deli', onPress: () => go('harbor') }, { label: 'Change my ask', onPress: () => { setDraft(asked); document.querySelector<HTMLInputElement>('[data-testid="askThread"] input')?.focus(); } }] });
    case 'cafe': return cafe;
    default: return <main className="p-8 text-app-text">There is no screen named “{id}”. <Link href={HOME} className="font-semibold text-primary-600">All {GROUPS.reduce((sum, group) => sum + group.screens.length, 0)} screens</Link></main>;
  }
}

/** The first thing, with the others beside it where there is room. */
function Needs({ lead, rest, more }: { lead: Parameters<typeof NeedsYouCard>[0]['lead']; rest: Parameters<typeof NeedsYouCard>[0]['others']; more: string | null }) {
  const two = useTwoColumns();
  return <NeedsYouCard lead={lead} others={rest} rows={two ? 2 : 0} moreHref={`${HOME}/busy`} moreLine={more} incomplete={false} trying={false} onRetry={() => undefined} />;
}
