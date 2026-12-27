// The drawings' own captions (docs/product/autopilot-v2/08-ui-sketches-all-devices.html), by the screen that shows each.
export const GROUPS: { title: string; screens: [string, string][] }[] = [
  { title: 'The first minute', screens: [['first-visit', 'First visit'], ['where', 'One question, only if it helps'], ['answer', 'One good answer']] },
  { title: 'Today', screens: [['today', 'Today: one thing needs you'], ['busy', 'A very busy day: everything, by when'], ['idea', 'Today: a good idea'], ['quiet', 'Today: nothing to do'], ['around', 'Around you: one pick, then the news']] },
  { title: 'Every decision is the same sheet', screens: [['buy', 'Buying something'], ['tell', 'Telling people'], ['book', 'Booking help'], ['card', 'Sending a card'], ['ask-cafe', 'Asking a café'], ['sent', 'After a few times: “every weekday?”'], ['permission', 'Permission, only when it helps']] },
  { title: 'Taken care of', screens: [['list', 'Everything Pantopus is doing, in one list'], ['coffee', 'One thing: a sentence you can edit'], ['change', 'Change it']] },
  { title: 'When something goes wrong', screens: [['receipt', 'A receipt'], ['wrong', 'Something was wrong'], ['refund', 'Then one clear next step'], ['refund-requested', 'Refund requested'], ['refund-confirmed', 'Only once the refund is confirmed']] },
  { title: 'The week, and time away', screens: [['week', 'Your week, ready on Sunday'], ['week-added', 'Added, with Undo'], ['trip', 'A trip looks after home, too'], ['away', 'Away and offline']] },
  { title: 'Asking', screens: [['ask', 'Or just ask'], ['ask-looking', 'Finding something'], ['ask-nothing', 'Nothing fits']] },
  { title: 'By link, without an account', screens: [['link-neighbor', 'A neighbor’s link: yes or no'], ['link-yes', 'After a yes'], ['link-friend', 'A friend’s link'], ['link-cafe', 'A café that isn’t on Pantopus'], ['link-late', 'A link opened too late']] },
  { title: 'The café’s own Home', screens: [['cafe', 'The café’s own Home: the same card'], ['cafe-table', 'The same sheet, for the café']] },
  { title: 'While it loads, or couldn’t', screens: [['loading', 'First opening: the page takes shape'], ['slow', 'A slow refresh: what was there stays, with its age'], ['list-loading', 'Opening the list'], ['today-failed', 'Today couldn’t open'], ['part-failed', 'One part couldn’t load'], ['list-empty', 'Nothing here yet']] },
  { title: 'An order that didn’t go as planned', screens: [['sending', 'Sending your order'], ['refused', 'It didn’t go through'], ['unknown', 'We don’t know yet'], ['price', 'The price changed'], ['declined', 'The card was declined'], ['offline-order', 'Offline: you can look, not order']] },
  { title: 'Skipping a regular order', screens: [['skip-failed', 'A skip that didn’t go through'], ['still-skip', '7:31: the same card, and you can still skip'], ['too-late', 'Accepted: the only “too late”'], ['no-notices', 'We couldn’t tell you first, so we didn’t order']] },
  { title: 'When the plan falls through', screens: [['table-lost', 'The table fell through'], ['one-missed', 'One person didn’t get it']] },
];

/** Drawn too, and built with the real server. */
export const REAL: [string, string][] = [
  ['/app/today', 'The menu: one new row, and Today with what exists'],
  ['/app/taken-care-of', 'Taken care of, with what exists today, and one thing with the controls it has'],
  ['/app/settings/memory', 'What Pantopus remembers'],
];
