import { Bell, CalendarDays, Clock, CloudRain, Coffee, CreditCard, Eye, Hand, House, Mail, MapPin, MessageCircle, Store, Sun, CloudSun, Users } from 'lucide-react';
import type { ai } from '@pantopus/api';
import type { DecisionView, SentView } from '@/components/decision/types';
import { LOOKS } from '@/components/dayHelp/looks';
import type { HouseJob } from '@/components/dayHelp/YourWeek';
import type { LinkView } from '@/components/dayHelp/LinkPage';
import type { Need } from '@/components/takenCareOf/NeedsYouCard';
import { FLOWER } from './pictures';

// Everything made up is in this file. None of these people, places, orders or prices are real.

type Go = (screen: string) => void;
export const WHERE = '14 Alder Lane, Camas';

const button = (key: string, label: string, onPress: () => void, filled = false) => ({ key, label, onPress, filled, busy: false, waits: false, moves: true });
export const coffeeNeed = (skip: () => void, change: () => void): Need => ({
  id: 'coffee', type: 'coffee', group: 'soon', look: LOOKS.coffee, title: 'Oat cortado, pickup 7:42', subtitle: 'Mill Café · $6.25', line: 'We’ll order it unless you skip by 7:25',
  buttons: [button('skip', 'Skip today', skip), button('change', 'Change', change)], href: null,
});
/** What a decision on Today was opened from, so the page beside it tells the same story. */
export const behind = (go: Go): Record<string, Need> => {
  const walk = (line: string): Need => ({ ...row('walk', 'today', LOOKS.people, 'Saturday walk', line, () => go('tell')), subtitle: 'Saturday at 9:00 · 7 of you' });
  return {
    tell: walk('Rain looks likely'), 'tell-edit': walk('Rain looks likely'), 'one-missed': walk('Jordan hasn’t heard yet'), 'table-lost': walk('Mill Café can’t hold your table'), 'ask-cafe': walk('It has no place to meet yet'),
    book: row('gutters', 'today', LOOKS.help, 'New day for the gutter crew', 'Answer by Thursday at noon', () => go('book')), 'book-days': row('gutters', 'today', LOOKS.help, 'New day for the gutter crew', 'Answer by Thursday at noon', () => go('book')),
    card: row('card', 'today', LOOKS.card, 'Mom’s birthday is March 14', 'Mail a card by Friday', () => go('card')),
    sent: { ...row('coffee', 'soon', LOOKS.coffee, 'Oat cortado, pickup 7:42', 'Sent. Waiting for Mill Café', () => go('coffee')), subtitle: 'Mill Café · $6.25' }, 'sent-once': { ...row('coffee', 'soon', LOOKS.coffee, 'Oat cortado, pickup 7:42', 'Sent. Waiting for Mill Café', () => go('coffee')), subtitle: 'Mill Café · $6.25' },
    'too-late': { ...row('coffee', 'soon', LOOKS.coffee, 'Oat cortado, pickup 7:42', 'Mill Café accepted it', () => go('coffee')), subtitle: 'Mill Café · $6.25' },
  };
};
const row = (id: string, group: string, look: Need['look'], title: string, line: string, onOpen: () => void): Need => ({ id, type: id, group, look, title, subtitle: null, line, buttons: [], href: null, onOpen });
export const others = (go: Go): Need[] => [
  row('bag', 'soon', LOOKS.bag, 'Put out Sam’s sports bag', 'By the door by 7:40', () => go('busy')),
  row('friends', 'today', LOOKS.people, '2 friends want to join Saturday', 'Lee and Marcus', () => go('week-added')),
];
export const busyGroups = (go: Go): { title: string; needs: Need[] }[] => [
  { title: 'Before 8:00', needs: [row('orders', 'soon', LOOKS.shop, '2 new orders at Chen Ceramics', 'Waiting 4 minutes', () => go('cafe')), row('coffee', 'soon', LOOKS.coffee, 'Oat cortado, pickup 7:42', 'Skip by 7:25', () => go('coffee')), row('bag', 'soon', LOOKS.bag, 'Put out Sam’s sports bag', 'By the door by 7:40', () => go('today'))] },
  { title: 'Today', needs: [row('friends', 'today', LOOKS.people, '2 friends want to join Saturday', 'Lee and Marcus', () => go('week-added')), row('gutters', 'today', LOOKS.help, 'New day for the gutter crew', 'Monday, March 8 · $145', () => go('book')), row('water', 'today', LOOKS.money, 'Water bill', '$61.20, due today', () => go('today'))] },
];

const FOOD = { icon: Clock, title: 'Ready at 12:15', line: 'Back by 12:45, before your 1:00 meeting' };
const VISA = (amount: string) => ({ icon: CreditCard, title: `${amount} on your Visa`, line: 'Can’t be canceled once the kitchen accepts' });
const NOTHING_ORDERED = 'If you do nothing, nothing is ordered.';

/** What was wrong, and the words that go to the café. */
export const WRONG: Record<string, string> = {
  'It wasn’t ready': 'My oat cortado wasn’t ready at 7:42 today.',
  'It was the wrong drink': 'I ordered an oat cortado today and got a different drink.',
  'I was charged the wrong amount': 'My oat cortado was charged at the wrong amount today.',
  'Something else': 'Something was wrong with my oat cortado today.',
};

export const decisions = (go: Go, picked: string, onPick: (id: string) => void, wrong = 'It wasn’t ready', onWrong: (reason: string) => void = () => undefined, skipTomorrow: () => void = () => undefined): Record<string, DecisionView> => {
  const bowl: DecisionView = {
    look: LOOKS.food, title: 'Ginger bowl', line: 'Pier Kitchen · 6-minute walk from work', facts: [FOOD, VISA('$12.40')],
    yes: { label: 'Order for $12.40', onPress: () => go('sending') }, others: [{ label: 'Show me something else', onPress: () => go('ask-nothing') }], nothing: NOTHING_ORDERED,
  };
  const coffee = { look: LOOKS.coffee, title: 'Oat cortado', line: 'Picked up at 7:42 · $6.25' };
  return {
    buy: bowl,
    sending: { ...bowl, yes: { label: 'Order for $12.40', working: 'Sending to Pier Kitchen…' }, others: undefined, nothing: 'You can close this. Your Visa is charged only if they say yes, and we’ll tell you either way.' },
    'offline-order': { ...bowl, facts: [{ ...FOOD, line: 'As of 11:52' }, VISA('$12.40')], warning: 'You’re offline, so you can’t order right now.', yes: { label: 'Order for $12.40', disabled: true }, others: undefined, nothing: undefined },
    harbor: { look: LOOKS.food, title: 'Turkey sandwich', line: 'Harbor Deli · 11-minute walk from work', facts: [{ icon: Clock, title: 'Ready at 12:35', line: 'You’d be back at 1:10, after your 1:00 meeting starts' }, VISA('$11.50')], yes: { label: 'Order for $11.50', onPress: () => go('quiet') }, others: [{ label: 'Not this one', onPress: () => go('ask-nothing') }], nothing: NOTHING_ORDERED },
    'other-card': { look: LOOKS.money, title: 'Which card?', line: 'Ginger bowl · $12.40', options: { list: [{ id: 'mastercard', label: 'Your Mastercard' }, { id: 'amex', label: 'Your Amex' }], picked: picked === 'amex' ? 'amex' : 'mastercard', onPick }, facts: [{ icon: CreditCard, title: 'Nothing is charged yet', line: 'You see the order once more first' }], yes: { label: 'Use this card', onPress: () => go('buy-other') }, others: [{ label: 'Not now', onPress: () => go('idea') }] },
    'buy-other': { ...bowl, facts: [FOOD, { ...VISA('$12.40'), title: `$12.40 on your ${picked === 'amex' ? 'Amex' : 'Mastercard'}` }] },
    refused: { look: LOOKS.food, title: 'Lunch wasn’t ordered', line: 'Pier Kitchen just stopped taking orders. You weren’t charged.', yes: { label: 'Show me something else', onPress: () => go('ask-nothing') }, others: [{ label: 'Close', onPress: () => go('idea') }] },
    unknown: {
      look: { ...LOOKS.coffee, icon: Clock }, title: 'We don’t know yet if lunch was ordered', line: 'Pier Kitchen hasn’t answered.',
      facts: [{ icon: CreditCard, title: 'If they accepted, you paid $12.40' }, { icon: Hand, title: 'Please don’t order again yet', line: 'You could pay twice' }, { icon: Bell, title: 'We’ll check again at 12:10', line: 'And tell you what we find, even if we still don’t know' }],
      yes: { label: 'Call Pier Kitchen', plain: true, href: 'tel:+15035550100' }, others: [{ label: 'OK', onPress: () => go('quiet') }],
    },
    price: { look: LOOKS.price, title: 'Your ginger bowl is $13.90 now', line: 'It was $12.40 when we found it.', facts: [VISA('$13.90')], yes: { label: 'Order for $13.90', onPress: () => go('sending') }, others: [{ label: 'No, thanks', onPress: () => go('idea') }], nothing: NOTHING_ORDERED },
    declined: { look: LOOKS.moneyTrouble, title: 'Your Visa was declined', line: 'Lunch wasn’t ordered and you weren’t charged.', yes: { label: 'Choose another card', onPress: () => go('other-card') }, others: [{ label: 'Not now', onPress: () => go('idea') }] },
    tell: {
      look: LOOKS.people, title: 'Tell your walking group?', line: 'Rain looks likely on Saturday', words: 'It looks like rain on Saturday. Meet at Mill Café at 9:00 instead? They’re holding a table for us.',
      facts: [{ icon: Users, title: 'Goes to 6 people in your walk chat', line: 'Dana, Jordan, Lee, Marcus, Priya and Sam' }],
      yes: { label: 'Send to 6 people', onPress: () => go('one-missed') }, others: [{ label: 'Edit the message', onPress: () => go('tell-edit') }], nothing: 'If you do nothing, no one is told and the café lets the table go Friday at noon.',
    },
    book: {
      look: LOOKS.help, title: 'Gutter crew, new day', line: 'Monday, March 8 at 10 AM',
      facts: [{ icon: CloudRain, title: 'Thursday is too wet', line: 'Clearwater Gutters offered Monday instead' }, { icon: CreditCard, title: '$145, the same price', line: 'Pay after the work. Free to cancel until Sunday.' }, { icon: House, title: 'You’ll need to open the side gate', line: 'You’re home that morning' }],
      yes: { label: 'Book Monday for $145', onPress: () => go('quiet') }, others: [{ label: 'See other days', onPress: () => go('book-days') }], nothing: 'If you do nothing, nothing is booked. The offer ends Thursday at noon.',
    },
    card: {
      look: LOOKS.card, title: 'A birthday card for Mom', line: 'Should arrive by March 12', card: { picture: FLOWER, words: 'Happy birthday, Mom. We can’t wait to see you.\nLove, Maya and Sam' },
      facts: [{ icon: Mail, title: 'To Linda Chen', line: '402 Harbor Street, Portland' }, { icon: CreditCard, title: '$4.00 on your Visa', line: 'Can be stopped until Friday at 5' }],
      yes: { label: 'Mail it for $4.00', onPress: () => go('quiet') }, others: [{ label: 'Change the card', href: '/cards' }], nothing: 'If you do nothing, it stays a draft.',
    },
    'ask-cafe': {
      look: LOOKS.shop, title: 'Ask Alder Cup for a table?', line: 'Saturday at 9:00 AM',
      facts: [{ icon: Eye, title: 'Alder Cup sees your first name and group size (7)', line: 'Nothing else about you or your friends' }, { icon: Clock, title: 'They have until Wednesday at 5:00 to answer', line: 'Then you decide. Asking is free.' }],
      yes: { label: 'Ask Alder Cup', onPress: () => go('quiet') }, others: [{ label: 'Not now', onPress: () => go('quiet') }], nothing: 'If you do nothing, no one is asked.',
    },
    permission: { look: LOOKS.calendar, title: 'Want lunch to fit around your meetings?', line: 'Pantopus would see when you’re busy. Not what the meeting is, and not who’s in it.', yes: { label: 'Connect my calendar', onPress: () => go('idea') }, others: [{ label: 'Not now', onPress: () => go('idea') }], nothing: 'Lunch still works without it.' },
    change: {
      title: 'What would you like?', line: 'If you do nothing, we order your oat cortado.',
      options: { list: [{ id: 'oat', label: 'Oat cortado', price: '$6.25' }, { id: 'drip', label: 'Drip coffee', price: '$3.75' }, { id: 'iced', label: 'Iced oat latte', price: '$6.50' }], picked, onPick },
      yes: { label: 'Just today', onPress: () => go('today') }, sideBySide: { label: 'Every weekday', onPress: () => go('coffee') },
    },
    receipt: { ...coffee, facts: [{ icon: Store, title: 'Mill Café', line: '221 Mill Road' }, { icon: CreditCard, title: '$6.25 paid with your Visa' }], yes: { label: 'Something was wrong', plain: true, onPress: () => go('wrong') }, others: [{ label: 'Close', onPress: () => go('list') }] },
    wrong: { ...coffee, steps: { title: 'Was something wrong?', list: Object.keys(WRONG).map((label) => ({ label, onPress: () => { onWrong(label); go(label === 'Something else' ? 'refund-words' : 'refund'); } })) } },
    refund: { look: LOOKS.coffee, title: 'Ask for your $6.25 back?', line: 'Mill Café decides', words: WRONG[wrong], facts: [{ icon: Store, title: 'Only Mill Café sees this', line: 'We’ll tell you when they answer' }], yes: { label: 'Ask for a refund', onPress: () => go('refund-requested') }, others: [{ label: 'Just let them know', onPress: () => go('list') }] },
    'refund-requested': { look: LOOKS.coffee, title: 'Refund requested', line: 'Waiting for Mill Café to answer', facts: [{ icon: CreditCard, title: '$6.25, not refunded yet', line: 'We’ll tell you what they decide' }, { icon: Coffee, title: 'Your coffee orders wait until this is settled' }], yes: { label: 'OK', plain: true, onPress: () => go('list') } },
    'refund-confirmed': { look: LOOKS.money, title: 'Your $6.25 is coming back', line: 'Mill Café refunded your coffee', facts: [{ icon: CreditCard, title: 'Going back to your Visa', line: 'A bank can take a few days to show it' }, { icon: Coffee, title: 'Your weekday coffee starts again tomorrow' }], good: 'You don’t need to do anything.', yes: { label: 'OK', plain: true, onPress: () => go('list') } },
    'skip-failed': { look: LOOKS.coffee, title: 'Not skipped yet', line: 'We couldn’t reach Pantopus. Unless this goes through, your coffee will be ordered at 7:30.', yes: { label: 'Try again', onPress: () => go('quiet') }, others: [{ label: 'Leave it on', onPress: () => go('today') }] },
    'too-late': { look: LOOKS.coffee, title: 'It’s too late to skip today', line: 'Mill Café accepted your coffee and charged your Visa $6.25. Pickup is at 7:42.', yes: { label: 'OK', plain: true, onPress: () => go('quiet') }, others: [{ label: 'Skip tomorrow instead', onPress: skipTomorrow }] },
    'table-lost': { look: LOOKS.peopleWaiting, title: 'Mill Café can’t hold your table', line: 'Your 6 friends think you’re meeting there on Saturday at 9:00.', yes: { label: 'Tell them', onPress: () => go('tell') }, others: [{ label: 'Find another place first', onPress: () => go('ask-cafe') }], nothing: 'No one is told until you see the message.' },
    'one-missed': { look: LOOKS.people, title: 'Sent to 5 of 6 people', line: 'It didn’t go to Jordan.', facts: [{ icon: MessageCircle, title: 'Trying again sends it only to Jordan' }], yes: { label: 'Try Jordan again', onPress: () => go('quiet') }, others: [{ label: 'I’ll tell Jordan', onPress: () => go('quiet') }] },
    'cafe-table': {
      look: LOOKS.shop, business: true, title: 'A table for 7?', line: 'Saturday at 9:00 AM', facts: [{ icon: Users, title: 'Maya, group of 7' }, { icon: Clock, title: 'Please answer by Wednesday at 5:00' }, { icon: CalendarDays, title: 'You’d hold it until Friday at noon' }],
      yes: { label: 'Yes, we’ll hold it', onPress: () => go('cafe') }, others: [{ label: 'Offer another time', onPress: () => go('cafe-times') }, { label: 'We can’t', onPress: () => go('cafe') }], nothing: 'If you do nothing, the request ends Wednesday at 5:00.',
    },
  };
};

export const sent = (go: Go): SentView => ({
  title: 'Sent to Mill Café', line: '$6.25. We’ll tell you if they say yes or no.',
  offer: { title: 'That’s 4 mornings. Every weekday?', line: 'We’d order it at 7:30 unless you skip by 7:25. Your Visa is charged each time, up to $7 a day, until March 31.', yes: { label: 'Yes, every weekday', onPress: () => go('coffee') }, no: { label: 'No, just when I ask', onPress: () => go('quiet') } },
});

const care = (id: string, kind: string, title: string, line: string): ai.TakenCareRow => ({ id, kind, title, line, next_at: null, state: 'on', why: null, detail: { sentence: '', next: null, note: null }, lately: [], controls: [] });
export const takenCareOf = (waiting: boolean): ai.TakenCareOf => ({
  as_of: '', time_zone: 'America/Los_Angeles', paused: null, count: 4, empty: false, done_problem: null, has_earlier: true, off: [],
  coming_up: [care('coffee', 'coffee', 'Oat cortado', waiting ? 'Waits for your refund' : 'Tomorrow, pickup 7:42'), care('today', 'people', 'Saturday walk', 'Checking the rain again Friday at 8'), care('busy', 'plan_alert', 'Friday golf', 'Under $60. We’ll ask first.'), care('week', 'pickup_reminder', 'Bins on Wednesday', 'Sam said yes')],
  done_today: [{ id: 'receipt', kind: 'coffee', title: 'Oat cortado', line: 'Picked up at 7:42 · $6.25', at: '', day: 'Today', link: null }, { id: 'list', kind: 'bag', title: 'Sam’s sports bag', line: 'Out by the door at 7:31', at: '', day: 'Today', link: null }],
});
export const nothingYet: ai.TakenCareOf = { ...takenCareOf(false), count: 0, empty: true, has_earlier: false, coming_up: [], done_today: [] };

export const houseJobs: HouseJob[] = [
  { id: 'lawn', day: 'Tue', weather: Sun, weatherLabel: 'Sunny', temperature: '61°', title: 'Mow the front lawn', reason: 'Dry until Thursday’s rain' },
  { id: 'smoke', day: 'Wed', weather: CloudSun, weatherLabel: 'Partly sunny', temperature: '57°', title: 'Test the smoke alarms', reason: 'It’s been six months' },
  { id: 'filter', day: 'Sat', weather: CloudRain, weatherLabel: 'Rain', temperature: '51°', title: 'Swap the furnace filter', reason: 'It’s been three months' },
];

const picks = (title: string, line: string, labels: string[], picked: string, onPick: (id: string) => void): Pick<DecisionView, 'title' | 'line' | 'options'> => ({ title, line, options: { list: labels.map((label) => ({ id: label, label })), picked: labels.includes(picked) ? picked : labels[0], onPick } });
/** The choices behind a word of the sentence, another day, another time. */
export const choices = (go: Go, picked: string, onPick: (id: string) => void): Record<string, DecisionView> => {
  const save = { yes: { label: 'Save', onPress: () => go('coffee') }, others: [{ label: 'Leave it as it is', onPress: () => go('coffee') }] };
  return {
    'word-drink': { ...picks('What would you like?', 'Mill Café', ['Oat cortado', 'Drip coffee', 'Iced oat latte'], picked, onPick), ...save },
    'word-cafe': { ...picks('From where?', 'Your usual, or one nearby', ['Mill Café', 'Alder Cup'], picked, onPick), ...save },
    'word-time': { ...picks('Pickup at?', 'We order it 12 minutes before', ['7:42 · skip by 7:25', '8:00 · skip by 7:43', '8:15 · skip by 7:58'], picked, onPick), ...save },
    'word-days': { ...picks('Which days?', 'You can skip any one of them', ['Weekdays', 'Mondays and Fridays', 'Every day'], picked, onPick), ...save },
    'word-until': { ...picks('Until when?', 'It always has an end', ['March 31', 'April 30', 'May 31'], picked, onPick), ...save },
    'word-limit': { ...picks('Never more than?', 'If it costs more, we don’t order it', ['$7 a day', '$8 a day', '$10 a day'], picked, onPick), ...save },
    'book-days': { ...picks('Which day suits you?', 'Clearwater Gutters · $145', ['Monday, March 8 at 10 AM', 'Tuesday, March 9 at 2 PM', 'Friday, March 12 at 9 AM'], picked, onPick), facts: [{ icon: CreditCard, title: '$145, the same price', line: 'Pay after the work. Free to cancel until the day before.' }, { icon: House, title: 'You’ll need to open the side gate' }], yes: { label: 'Book it for $145', onPress: () => go('quiet') }, others: [{ label: 'Back', onPress: () => go('book') }], nothing: 'If you do nothing, nothing is booked. The offer ends Thursday at noon.' },
    'cafe-times': { ...picks('Offer another time', 'Maya, group of 7', ['Saturday at 9:30 AM', 'Saturday at 10:00 AM', 'Sunday at 9:00 AM'], picked, onPick), business: true, yes: { label: 'Offer it', onPress: () => go('cafe') }, others: [{ label: 'Back', onPress: () => go('cafe-table') }], nothing: 'If you do nothing, the request ends Wednesday at 5:00.' },
  };
};

export type LinkAnswer = 'yes' | 'no' | 'times' | 'stopped' | 'reminding' | `offered ${string}` | null;
const NO_ACCOUNT = 'No account needed.';
/** What a link shows, and what it shows after its answer. */
export const linkView = (id: string, answer: LinkAnswer, answerWith: (answer: LinkAnswer) => void, reminded: boolean, remind: () => void, going: boolean): LinkView | null => {
  const change = { label: 'Change my answer', quiet: true, onPress: () => answerWith(null) };
  const no: LinkView = { done: true, title: 'Thanks. Maya has your answer.', line: 'You don’t need to do anything.', others: [change], foot: NO_ACCOUNT };
  const yes = (line: string): LinkView => ({ done: true, title: 'Thanks. Maya has your yes.', line, others: [change], foot: NO_ACCOUNT });
  if (going && answer === 'reminding') {
    return { done: true, title: 'Remind you at 7:30?', line: 'Bins out by 8:00 tonight.', field: { label: 'Your mobile number or email', note: 'Used for this reminder, then forgotten. Maya doesn’t see it.', send: 'Remind me', onSend: remind, onCancel: () => answerWith('yes') } };
  }
  if (going) {
    return { done: true, title: 'Thanks. Maya has your yes.', line: 'Bins out by 8:00 tonight.', others: [{ label: reminded ? 'We’ll remind you at 7:30' : 'Send me a reminder', icon: Bell, disabled: reminded, onPress: () => answerWith('reminding') }, { label: 'I can’t after all', quiet: true, onPress: () => answerWith('no') }], foot: 'Maya keeps her own reminder, too.' };
  }
  if (answer === 'no') return no;
  if (id === 'link-neighbor') return { from: { letter: 'M', line: 'Maya asks' }, title: 'Can you put our bins out tonight?', line: 'By 8:00, just this once. Please answer by 6:00. After that it’s back with Maya.', yes: { label: 'Yes, I’ll do it', onPress: () => answerWith('yes') }, others: [{ label: 'I can’t tonight', onPress: () => answerWith('no') }], foot: 'No account needed. Maya sees only your answer.' };
  if (id === 'link-friend') {
    return answer === 'yes' ? yes('Mill Café, Saturday at 9:00.')
      : { from: { letter: 'M', line: 'Maya changed Saturday’s walk' }, title: 'It looks like rain. Meet at Mill Café at 9:00 on Saturday?', facts: [{ icon: MapPin, text: 'Mill Café, 221 Mill Road' }, { icon: Users, text: '7 of you. The café is holding a table.' }], yes: { label: 'I’ll be there', onPress: () => answerWith('yes') }, others: [{ label: 'Can’t make it', onPress: () => answerWith('no') }], foot: NO_ACCOUNT };
  }
  if (id === 'link-cafe') {
    if (answer === 'yes') return yes('A table for 7, Saturday at 9:00. You’re holding it until Friday at noon.');
    if (answer === 'stopped') return { done: true, title: 'You won’t get requests like this', line: 'Maya will hear that you can’t.', others: [change] };
    if (answer?.startsWith('offered ')) return { done: true, title: 'Thanks. Maya has your offer.', line: `${answer.slice(8)}, for 7. You don’t need to hold anything until she says yes.`, others: [change], foot: NO_ACCOUNT };
    if (answer === 'times') return { from: { line: 'Maya is asking Alder Cup, through Pantopus' }, title: 'Which time could you hold?', others: ['Saturday at 9:30', 'Saturday at 10:00', 'Sunday at 9:00'].map((label) => ({ label, onPress: () => answerWith(`offered ${label}`) })).concat([{ label: 'Back', onPress: () => answerWith(null) }]) };
    return { from: { line: 'Maya is asking Alder Cup, through Pantopus' }, title: 'A table for 7, Saturday at 9:00?', facts: [{ icon: Users, text: 'Maya, group of 7' }, { icon: Clock, text: 'Please answer by Wednesday at 5:00' }, { icon: CalendarDays, text: 'You’d hold it until Friday at noon' }], yes: { label: 'Yes, we’ll hold it', onPress: () => answerWith('yes') }, others: [{ label: 'Offer another time', onPress: () => answerWith('times') }, { label: 'We can’t', onPress: () => answerWith('no') }], stop: { label: 'Stop getting requests like this', onPress: () => answerWith('stopped') } };
  }
  if (id === 'link-late') return { from: { letter: 'M', line: 'Maya asked' }, title: 'This request has closed', line: 'It needed an answer by 6:00, so it’s back with Maya. You don’t need to do anything.', foot: NO_ACCOUNT };
  return null;
};
