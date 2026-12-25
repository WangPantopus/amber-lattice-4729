'use strict';

/**
 * Every place in Pantopus that search can take somebody to, and the everyday words for it. One list for the web, the
 * iPhone and Android: `key` names the screen (the phones open their own screen for it), `path` is its web address.
 *
 * Add a row when a feature gets a screen of its own, and change it when the screen moves.
 *
 *   say     what people type. Every word of a phrase must be typed, in any order; small words ("my", "the", "how do I")
 *           never count. A phrase ending in "~" also matches with a few words more ("pay ~" finds "pay maria").
 *   detail  where the screen is, so that the next time they find it by themselves.
 *   when    launch keys or per-person switches it waits for (all of them).
 *   home    it belongs to a home: the permissions that open it (any one of them), 'lives' for everybody whose home it
 *           is, 'owner', 'payer' for its owner and whoever rents it, or 'unproven' for somebody who hasn't confirmed the
 *           address yet. `default`: only of their default home. `needed`: what a home, or a confirmed one, is needed for.
 *   title   the screen's name; "{name}" is the business's.
 *   business  it belongs to a business: the permissions that open it (any one), or 'team' for everybody on its team.
 */

const HOUSEHOLD = ['wife', 'husband', 'spouse', 'partner', 'roommate', 'housemate', 'family', 'kid', 'child', 'son', 'daughter', 'mom',
  'dad', 'member', 'household', 'someone home', 'person home', 'tenant'];
const each = (verbs, things) => verbs.flatMap((verb) => things.map((thing) => `${verb} ${thing}`));

const launch = (key) => ({ launch: key });
const flag = (name) => ({ flag: name });
const home = (id) => encodeURIComponent(id);
const tab = (key) => (id) => `/app/businesses/${encodeURIComponent(id)}/dashboard?tab=${key}`;
const homePage = (page) => (id) => `/app/homes/${home(id)}/${page}`;

const IN_ACTIVITY = 'In Orders, bookings & rewards';
const IN_WALLET = 'In Pay & Wallet';
const IN_SETTINGS = 'In Settings';
const ON_PLACE = 'On Place';
const IN_HOME = 'In Home tools';

const DESTINATIONS = [
  // ── Money ────────────────────────────────────────────────────────────────
  { key: 'pay', icon: 'pay', title: 'Pay someone', detail: IN_WALLET, path: '/app/wallet?do=pay',
    say: ['pay ~', 'send money ~', 'transfer money', 'pay person', 'pay friend', 'pay back ~', 'venmo', 'zelle', 'cash app', 'paypal'] },
  { key: 'request_money', icon: 'pay', title: 'Request money', detail: IN_WALLET, path: '/app/wallet?do=request',
    say: ['request money ~', 'ask money ~', 'request payment ~', 'collect money', 'split bill', 'owe me', 'owes me'] },
  { key: 'scan_qr', icon: 'qr', title: 'Scan a QR code to pay', detail: IN_WALLET, path: '/app/wallet?do=scan',
    say: ['scan', 'scan qr', 'qr code', 'scan code'] },
  { key: 'wallet', icon: 'wallet', title: 'Pay & Wallet', detail: 'Your balance, payments and payouts', path: '/app/wallet',
    say: ['wallet', 'balance', 'money', 'withdraw', 'cash out', 'payments', 'wallet payments', 'transfer to bank'] },
  { key: 'payment_methods', icon: 'card', title: 'Cards and payouts', detail: IN_SETTINGS, path: '/app/settings/payments',
    say: ['payment method', 'payment settings', 'credit card', 'debit card', 'add card', 'change card', 'remove card', 'bank account',
      'payout', 'payouts', 'get paid', 'stripe', 'apple pay', 'google pay'] },

  // ── What they have with businesses ───────────────────────────────────────
  { key: 'bills_to_pay', icon: 'receipt', title: 'Bills to pay', detail: IN_ACTIVITY, path: '/app/activity?tab=active',
    say: ['bill pay', 'bills', 'invoice', 'owe', 'what owe', 'money owe', 'unpaid', 'due bill', 'quote', 'active order'] },
  { key: 'receipts', icon: 'receipt', title: 'Receipts', detail: IN_ACTIVITY, path: '/app/activity?tab=receipts',
    say: ['receipt', 'receipts', 'order receipt', 'proof of payment', 'past payment', 'payment history', 'purchase history', 'refund', 'refund status', 'transaction'] },
  { key: 'orders', icon: 'bag', title: 'Your orders', detail: IN_ACTIVITY, path: '/app/activity?tab=orders',
    say: ['order', 'orders', 'order status', 'track order', 'where order', 'pickup order', 'pick up order', 'cancel order', 'change order',
      'order again', 'reorder', 'past order', 'order history'] },
  { key: 'bookings', icon: 'calendar', title: 'Your bookings', detail: IN_ACTIVITY, path: '/app/activity?tab=bookings', when: [launch('public_scheduling')],
    say: ['booking', 'bookings', 'cancel booking', 'change booking', 'move booking', 'reschedule', 'reschedule booking', 'appointment',
      'cancel appointment', 'change appointment', 'reschedule appointment', 'reservation', 'cancel reservation'] },
  { key: 'rewards', icon: 'gift', title: 'Punch cards and rewards', detail: IN_ACTIVITY, path: '/app/activity?tab=rewards',
    say: ['reward', 'rewards', 'punch card', 'loyalty', 'loyalty card', 'stamp card', 'points', 'gift card balance', 'gift card'] },
  { key: 'activity', icon: 'receipt', title: 'Orders, bookings & rewards', detail: 'In the side menu', path: '/app/activity',
    say: ['orders bookings', 'orders bookings rewards', 'activity'] },
  { key: 'shop', icon: 'store', title: 'Order, book & shop', detail: 'Businesses near you', path: '/app/discover?view=list', when: [launch('business_directory')],
    say: ['order book shop', 'shop', 'shops', 'order food', 'order pickup', 'book service', 'book appointment', 'make appointment', 'find business',
      'businesses near', 'local business', 'ask quote', 'get quote', 'request quote'] },

  // ── Making something ─────────────────────────────────────────────────────
  { key: 'new_post', icon: 'pen', title: 'Write a post', detail: 'On Pulse, from the + button', path: '/app/feed?compose=1',
    say: ['post', 'write post', 'new post', 'create post', 'make post', 'share post', 'ask question', 'ask people', 'post question', 'ask around',
      'recommendation', 'ask recommendation', 'lost dog', 'lost cat', 'lost pet', 'found dog', 'found cat', 'report outage', 'yard sale', 'garage sale'] },
  { key: 'new_moment', icon: 'camera', title: 'Post a Moment', detail: 'On Pulse, from the + button', path: '/app/moments?create=1', when: [flag('moments')],
    say: ['moment', 'moments', 'post moment', 'new moment', 'post photo', 'share photo', 'post video', 'share video', 'story', 'post picture'] },
  { key: 'new_plan', icon: 'plans', title: 'Start a Plan', detail: 'In Plans', path: '/app/plans/new', when: [flag('plans')],
    say: ['new plan', 'start plan', 'create plan', 'make plan', 'host plan', 'host', 'plan party', 'host party', 'invite plan ~', 'create event', 'new event',
      'watch party', 'coffee walk', 'pickup game', 'study group', 'get together', 'plan dinner', 'host dinner'] },
  { key: 'support_train_new', icon: 'heart', title: 'Start a Support Train', detail: 'Meals and help for someone', path: '/app/support-trains/new',
    say: ['start support train', 'new support train', 'meal train', 'organize meals', 'bring meals', 'help sick', 'meals for', 'help family'] },
  { key: 'support_trains', icon: 'heart', title: 'Support Trains', detail: 'Yours, and the ones you help with', path: '/app/support-trains',
    say: ['support train', 'support trains'] },
  { key: 'sell', icon: 'tag', title: 'Sell something', detail: 'List it on the Marketplace', path: '/app/marketplace?create=true', when: [launch('marketplace')],
    say: ['sell', 'sell ~', 'sell something', 'sell stuff', 'list item', 'new listing', 'create listing', 'give away', 'free stuff'] },
  { key: 'my_listings', icon: 'tag', title: 'Your listings', detail: 'What you are selling', path: '/app/my-listings', when: [launch('marketplace')],
    say: ['listing', 'my listing', 'listings', 'things selling'] },
  { key: 'marketplace', icon: 'tag', title: 'Marketplace', detail: 'Things for sale near you', path: '/app/marketplace', when: [launch('marketplace')],
    say: ['marketplace', 'for sale', 'used stuff', 'secondhand', 'second hand'] },
  { key: 'post_task', icon: 'hammer', title: 'Post a task', detail: 'Get help from people nearby', path: '/app/gigs/new', when: [launch('open_gigs')],
    say: ['post task', 'new task', 'hire help', 'hire someone', 'get help', 'post job', 'post gig'] },
  { key: 'my_tasks', icon: 'hammer', title: 'Tasks you posted', detail: 'In the side menu', path: '/app/my-gigs', when: [launch('open_gigs')],
    say: ['posted task', 'my gigs', 'gig', 'job'] },

  // ── People and messages ──────────────────────────────────────────────────
  { key: 'messages', icon: 'chat', title: 'Messages', detail: 'The chat button at the top', path: '/app/chat',
    say: ['message', 'messages', 'chat', 'chats', 'inbox', 'conversation', 'dm', 'dms', 'text'] },
  { key: 'new_message', icon: 'chat', title: 'New message', detail: 'In Messages', path: '/app/chat?new=message',
    say: ['new message', 'send message ~', 'write message', 'start chat', 'new chat', 'message ~', 'message person', 'chat with ~'] },
  { key: 'new_group', icon: 'people', title: 'Start a group chat', detail: 'In Messages', path: '/app/chat?new=group', when: [flag('group_chats')],
    say: ['group chat', 'start group chat', 'new group', 'create group', 'make group', 'group message', 'start group'] },
  { key: 'connections', icon: 'people', title: 'Connections', detail: 'In the side menu', path: '/app/connections',
    say: ['connection', 'connections', 'friend', 'friends', 'contacts', 'add friend', 'add connection', 'friend request', 'connection request', 'people know'] },
  { key: 'invite_people', icon: 'people', title: 'Invite people to Pantopus', detail: 'On your profile', path: '/app/profile',
    say: ['invite friend', 'invite people', 'invite neighbor', 'refer friend', 'referral', 'invite link', 'share pantopus'] },
  { key: 'notifications', icon: 'bell', title: 'Notifications', detail: 'What happened lately', path: '/app/notifications',
    say: ['notification', 'notifications', 'alerts'] },

  // ── Kept ─────────────────────────────────────────────────────────────────
  { key: 'saved_posts', icon: 'bookmark', title: 'Saved posts', detail: 'In Saved, on your profile', path: '/app/saved?category=posts',
    say: ['saved post', 'saved posts', 'bookmarked post'] },
  { key: 'saved', icon: 'bookmark', title: 'Saved', detail: 'Everything you saved, on your profile', path: '/app/saved',
    say: ['saved', 'saves', 'bookmark', 'bookmarks', 'favorites', 'saved item', 'saved plan', 'saved business', 'saved place', 'saved offer', 'saved coupon',
      'saved search', 'saved product', 'saved recipe'] },
  { key: 'my_posts', icon: 'pen', title: 'Your posts', detail: 'What you posted on Pulse', path: '/app/my-pulse',
    say: ['my posts', 'posts', 'own post', 'edit post', 'delete post', 'old post', 'post history'] },

  // ── The tabs ─────────────────────────────────────────────────────────────
  { key: 'today', icon: 'today', title: 'Today', detail: 'Weather, reminders and what needs you', path: '/app/today',
    say: ['today', 'weather', 'forecast', 'briefing', 'need me', 'needs me', 'needs attention', 'reminders', 'air quality', 'rain'] },
  { key: 'place', icon: 'home', title: 'Place', detail: 'Everything about your address', path: '/app/place',
    say: ['place', 'about address', 'address report', 'my address', 'house report'] },
  { key: 'pulse', icon: 'pulse', title: 'Pulse', detail: 'What is going on around you', path: '/app/feed',
    say: ['pulse', 'feed', 'news', 'local news', 'whats happening', 'happening near', 'going on', 'posts near'] },
  { key: 'plans', icon: 'plans', title: 'Plans', detail: 'Things to do with people near you', path: '/app/plans', when: [flag('plans')],
    say: ['plan', 'plans', 'event', 'events', 'things to do', 'what to do', 'meetup', 'meet people', 'cancel plan', 'change plan', 'join plan'] },
  { key: 'mail', icon: 'mail', title: 'Mail', detail: 'Your Pantopus mailbox', path: '/app/mailbox/personal', when: [launch('mailbox')],
    say: ['mail', 'mailbox', 'letters', 'letter', 'sent mail', 'sent card'] },

  // ── Homes ────────────────────────────────────────────────────────────────
  { key: 'home_invite', icon: 'people', title: 'Invite to your home', detail: IN_HOME, home: ['members.manage'], path: homePage('members?invite=1'), needed: 'inviting your household',
    say: ['invite ~', ...each(['invite', 'add'], HOUSEHOLD), 'share home', 'new member'] },
  { key: 'home_members', icon: 'people', title: 'Household members', detail: IN_HOME, home: ['members.view'], path: homePage('members'), needed: 'household members',
    say: ['member', 'members', 'household', 'household member', 'who lives', 'who lives here', 'remove member', 'roommates'] },
  { key: 'pickup_days', icon: 'trash', title: 'Garbage and recycling days', detail: 'On Today', home: 'lives', default: true, path: '/app/today#pickup-schedule', needed: 'garbage and recycling days',
    say: ['garbage', 'garbage day', 'trash', 'trash day', 'recycling', 'recycling day', 'recycle', 'pickup day', 'pick up day', 'garbage pickup', 'trash pickup',
      'recycling pickup', 'bin', 'bins', 'bin day', 'yard waste', 'yard debris', 'compost', 'bulk pickup', 'garbage schedule', 'pickup schedule', 'garbage truck'] },
  { key: 'home_tasks', icon: 'check', title: 'Household tasks', detail: IN_HOME, home: ['tasks.view'], path: homePage('tasks'), needed: 'household tasks',
    say: ['task', 'tasks', 'chore', 'chores', 'to do', 'todo', 'todo list', 'to do list', 'household task', 'home task', 'add task', 'add chore', 'reminder',
      'set reminder', 'remind me ~', 'shopping list', 'grocery list'] },
  { key: 'home_calendar', icon: 'calendar', title: 'Family calendar', detail: IN_HOME, home: ['calendar.view'], path: homePage('calendar'), when: [launch('household_extras')], needed: 'the family calendar',
    say: ['calendar', 'family calendar', 'home calendar', 'household calendar'] },
  { key: 'home_documents', icon: 'file', title: 'Home documents', detail: IN_HOME, home: ['docs.view'], path: homePage('docs'), needed: 'home documents',
    say: ['document', 'documents', 'docs', 'home document', 'lease', 'deed', 'warranty', 'manual', 'upload document', 'insurance', 'home insurance', 'files', 'paperwork'] },
  { key: 'home_emergency', icon: 'alert', title: 'Emergency info', detail: IN_HOME, home: ['sensitive.view'], path: homePage('emergency'), needed: 'emergency info',
    say: ['emergency', 'emergency info', 'emergency contact', 'medical info', 'shutoff', 'shut off', 'water shutoff', 'gas shutoff'] },
  { key: 'home_access', icon: 'key', title: 'Wi-Fi and door codes', detail: IN_HOME, home: ['access.view_wifi', 'access.view_codes'], path: homePage('access'), needed: 'Wi-Fi and door codes',
    say: ['wifi', 'wi fi', 'wifi password', 'wi fi password', 'internet password', 'door code', 'gate code', 'garage code', 'alarm code', 'access code', 'access codes', 'lock code'] },
  { key: 'home_guests', icon: 'key', title: 'Guest passes', detail: IN_HOME, home: ['members.manage'], path: homePage('members/add-guest'), needed: 'guest passes',
    say: ['guest', 'guests', 'guest pass', 'invite guest', 'add guest', 'babysitter', 'house sitter', 'visitor', 'cleaner access'] },
  { key: 'home_maintenance', icon: 'hammer', title: 'Repairs and maintenance', detail: IN_HOME, home: ['maintenance.view'], path: homePage('maintenance'), needed: 'repairs and maintenance',
    say: ['maintenance', 'repair', 'repairs', 'home repair', 'something broken', 'filter', 'furnace filter', 'maintenance log', 'home issue', 'issue'] },
  { key: 'home_bills', icon: 'receipt', title: 'Household bills', detail: IN_HOME, home: ['finance.view'], path: homePage('bills'), when: [launch('household_extras')], needed: 'household bills',
    say: ['household bill', 'home bill', 'utility bill', 'electric bill', 'water bill', 'rent', 'utilities', 'split rent'] },
  { key: 'home_packages', icon: 'bag', title: 'Packages', detail: IN_HOME, home: ['packages.view'], path: homePage('packages'), when: [launch('household_extras')], needed: 'packages',
    say: ['package', 'packages', 'delivery', 'deliveries', 'track package'] },
  { key: 'home_pets', icon: 'pet', title: 'Pets', detail: IN_HOME, home: ['home.view'], path: homePage('pets'), when: [launch('household_extras')], needed: 'pets',
    say: ['pet', 'pets', 'add pet', 'pet info'] },
  { key: 'home_polls', icon: 'check', title: 'Household polls', detail: IN_HOME, home: ['home.view'], path: homePage('polls'), when: [launch('household_extras')], needed: 'household polls',
    say: ['poll', 'polls', 'vote', 'household vote'] },
  { key: 'property_tax', icon: 'tax', title: 'Property tax comparison', detail: ON_PLACE, home: 'owner', default: true, path: '/app/place/money', when: [{ tax: true }], needed: 'the property tax comparison',
    say: ['property tax', 'property taxes', 'tax', 'taxes', 'tax bill', 'tax comparison', 'appeal tax', 'tax appeal', 'assessed value', 'assessment', 'check property tax'] },
  { key: 'home_value', icon: 'tax', title: 'Money signals', detail: 'Your home’s value, taxes and exemptions', home: 'payer', default: true, path: '/app/place/money', needed: 'your home’s value and money signals',
    say: ['home value', 'house value', 'house worth', 'home worth', 'property value', 'mortgage', 'rent value', 'money signals', 'exemption', 'homestead', 'property tax', 'tax',
      'tax bill', 'appeal tax', 'assessed value', 'assessment'] },
  { key: 'home_risk', icon: 'shield', title: 'Risk and readiness', detail: 'Flood, fire, radon and water, on Place', home: 'lives', default: true, path: '/app/place/risk', needed: 'flood, fire and radon risk',
    say: ['flood', 'flood zone', 'flood risk', 'earthquake', 'wildfire', 'fire risk', 'radon', 'lead', 'lead paint', 'drinking water', 'water quality', 'risk', 'evacuation'] },
  { key: 'home_civic', icon: 'civic', title: 'Civic', detail: 'Elections and districts, on Place', home: 'lives', default: true, path: '/app/place/civic', needed: 'your districts and elections',
    say: ['election', 'elections', 'ballot', 'voting', 'where vote', 'representative', 'representatives', 'school district', 'school', 'district', 'city council', 'congress'] },
  { key: 'home_record', icon: 'file', title: 'Your home’s record', detail: 'What the county keeps about it', home: ['home.view'], path: homePage('record'), needed: 'your home’s record',
    say: ['home record', 'property record', 'county record', 'public record', 'lot size', 'year built', 'square feet', 'parcel', 'permit', 'permits', 'property details'] },
  { key: 'verify_address', icon: 'shield', title: 'Confirm your address', detail: 'It opens your household’s part of Pantopus', home: 'unproven', path: homePage('verify-residency'),
    say: ['verify address', 'verify home', 'verify', 'verification', 'confirm address', 'prove address', 'postcard', 'postcard code', 'enter code', 'verify residency', 'claim home'] },
  { key: 'home_settings', icon: 'gear', title: 'Home settings', detail: IN_HOME, home: 'lives', path: homePage('settings'), needed: 'home settings',
    say: ['home settings', 'house settings', 'home photo', 'home name', 'leave home', 'move out', 'moving out'] },
  { key: 'home_transfer', icon: 'key', title: 'Owners of your home', detail: IN_HOME, home: ['ownership.view'], path: homePage('owners'), needed: 'owners',
    say: ['owner', 'owners', 'add owner', 'transfer home', 'transfer ownership', 'sold house', 'co owner'] },
  { key: 'homes', icon: 'home', title: 'Your homes', detail: 'Add one, or change which one is your default', path: '/app/homes',
    say: ['home', 'homes', 'my home', 'my house', 'change address', 'new address', 'update address', 'edit address', 'moved', 'moving', 'switch home', 'default home', 'remove home',
      'wrong address'] },
  { key: 'add_home', icon: 'home', title: 'Add a home', detail: 'By its address', path: '/app/homes/new',
    say: ['add home', 'add house', 'add address', 'add apartment', 'new home', 'join home', 'find home', 'claim address', 'claim house'] },

  // ── Their own account ────────────────────────────────────────────────────
  { key: 'profile', icon: 'person', title: 'Your profile', detail: 'As others see it', path: '/app/profile',
    say: ['profile', 'my profile', 'account', 'my account'] },
  { key: 'edit_profile', icon: 'person', title: 'Edit your profile', detail: 'Photo, name and about you', path: '/app/profile/edit',
    say: ['edit profile', 'change name', 'change username', 'username', 'profile picture', 'profile photo', 'change photo', 'change picture', 'bio', 'avatar', 'change phone number', 'phone number'] },
  { key: 'settings', icon: 'gear', title: 'Settings', detail: 'In the side menu', path: '/app/profile/settings',
    say: ['setting', 'settings', 'preferences', 'log out', 'logout', 'sign out', 'signout', 'dark mode', 'account settings', 'change email'] },
  { key: 'notification_settings', icon: 'bell', title: 'Notification settings', detail: IN_SETTINGS, path: '/app/settings/notifications',
    say: ['notification settings', 'turn off notifications', 'stop notifications', 'mute notifications', 'quiet hours', 'change notifications', 'push notifications', 'email notifications',
      'stop emails', 'unsubscribe', 'too many notifications', 'morning briefing', 'evening briefing'] },
  { key: 'privacy', icon: 'lock', title: 'Privacy', detail: IN_SETTINGS, path: '/app/profile/settings/privacy',
    say: ['privacy', 'privacy settings', 'who can see', 'hide profile', 'hide me', 'visibility', 'location sharing'] },
  { key: 'blocked', icon: 'lock', title: 'Blocked people', detail: IN_SETTINGS, path: '/app/profile/settings/blocked',
    say: ['block', 'blocked', 'blocked people', 'unblock', 'block person', 'block someone', 'blocked users'] },
  { key: 'password', icon: 'lock', title: 'Change your password', detail: IN_SETTINGS, path: '/app/profile/settings/password',
    say: ['password', 'change password', 'reset password', 'forgot password', 'new password'] },
  { key: 'security', icon: 'shield', title: 'Devices and sign-ins', detail: IN_SETTINGS, path: '/app/settings/security',
    say: ['device', 'devices', 'security', 'signed in', 'sessions', 'log out other devices', 'lost phone', 'passkey', 'face id', 'hacked'] },
  { key: 'memory', icon: 'sparkles', title: 'What Pantopus remembers', detail: IN_SETTINGS, path: '/app/settings/memory',
    say: ['memory', 'what pantopus remembers', 'what remembers', 'forget me', 'ai memory'] },
  { key: 'taken_care_of', icon: 'sparkles', title: 'Taken care of', detail: 'What Pantopus does for you', path: '/app/taken-care-of', when: [flag('taken_care_of')],
    say: ['taken care of', 'autopilot', 'automations', 'pause all', 'standing rules'] },
  { key: 'delete_account', icon: 'gear', title: 'Delete your account', detail: 'At the end of Settings', path: '/app/profile/settings',
    say: ['delete account', 'close account', 'remove account', 'cancel account', 'deactivate account', 'deactivate'] },
  { key: 'help', icon: 'help', title: 'Help', detail: 'In the side menu', path: '/help',
    say: ['help', 'support', 'contact', 'contact support', 'contact us', 'customer service', 'report problem', 'report bug', 'feedback', 'faq', 'how it works'] },
  { key: 'assistant', icon: 'sparkles', title: 'Pantopus AI', detail: 'Ask it anything', path: '/app/chat/ai-assistant',
    say: ['ai', 'pantopus ai', 'assistant', 'ask pantopus', 'chatbot', 'ask ai'] },

  // ── Running a business ───────────────────────────────────────────────────
  { key: 'biz_home', icon: 'store', title: 'Open {name}', detail: 'Business Mode', business: 'team', path: tab('overview'),
    say: ['business', 'my business', 'manage business', 'run business', 'business home', 'business mode', 'business dashboard', 'open business', 'my shop', 'my store', 'switch business'] },
  { key: 'biz_orders', icon: 'bag', title: 'Business orders', business: ['orders.manage'], path: tab('orders'),
    say: ['order', 'orders', 'customer order', 'business order', 'incoming order', 'new order'] },
  { key: 'biz_bookings', icon: 'calendar', title: 'Business bookings', business: 'team', when: [launch('public_scheduling')], path: tab('bookings'),
    say: ['booking', 'bookings', 'appointments', 'business booking', 'customer booking'] },
  { key: 'biz_catalog', icon: 'tag', title: 'Business catalog', business: ['catalog.view'], path: tab('catalog'),
    say: ['catalog', 'menu', 'edit menu', 'inventory', 'stock', 'sold out', 'mark sold out', 'add product', 'add item', 'add service', 'change price', 'prices', 'products', 'services'] },
  { key: 'biz_money', icon: 'pay', title: 'Business money', business: ['finance.view'], when: [{ moneyHub: true }], path: tab('money'),
    say: ['business money', 'send invoice', 'new invoice', 'create invoice', 'invoice customer', 'take payment', 'payment link', 'pay link', 'charge customer', 'business payout', 'sales',
      'revenue', 'invoice', 'invoices', 'payouts', 'counter qr'] },
  { key: 'biz_quotes', icon: 'receipt', title: 'Business quotes', business: ['quotes.manage', 'finance.view'], path: tab('quotes'),
    say: ['quotes sent', 'send quote', 'business quote', 'estimate', 'send estimate'] },
  { key: 'biz_customers', icon: 'people', title: 'Customers', business: ['insights.view'], when: [flag('business_insights_v2')], path: tab('customers'),
    say: ['customer', 'customers', 'client', 'clients', 'customer list'] },
  { key: 'biz_reviews', icon: 'star', title: 'Business reviews', business: ['reviews.view', 'reviews.respond'], path: tab('reviews'),
    say: ['review', 'reviews', 'business review', 'answer review', 'reply review', 'rating'] },
  { key: 'biz_insights', icon: 'chart', title: 'Business insights', business: ['insights.view'], path: tab('insights'),
    say: ['insights', 'analytics', 'stats', 'business stats', 'page views', 'statistics'] },
  { key: 'biz_loyalty', icon: 'gift', title: 'Business punch card', business: ['catalog.view', 'orders.manage'], path: tab('loyalty'),
    say: ['business punch card', 'punch card', 'loyalty program', 'set up punch card'] },
  { key: 'biz_inbox', icon: 'chat', title: 'Business inbox', business: ['inbox.reply'], path: tab('inbox'),
    say: ['business inbox', 'customer message', 'business message', 'business messages'] },
  { key: 'biz_hours', icon: 'pin', title: 'Business locations and hours', business: 'team', path: tab('locations'),
    say: ['hours', 'opening hours', 'shop hours', 'business hours', 'change hours', 'holiday hours', 'location', 'locations', 'business address', 'business location'] },
  { key: 'biz_team', icon: 'people', title: 'Business team', business: ['team.view'], path: tab('team'),
    say: ['team', 'staff', 'employee', 'employees', 'add employee', 'invite employee', 'invite staff', 'add staff', 'invite team'] },
  { key: 'biz_registers', icon: 'store', title: 'Registers', business: ['catalog.edit'], path: tab('registers'),
    say: ['register', 'registers', 'square', 'shopify', 'pos', 'connect square', 'connect shopify', 'cash register'] },
  { key: 'biz_mail', icon: 'mail', title: 'Mail & Offers', business: ['ads.view'], when: [flag('business_mail_campaigns')], path: tab('mail'),
    say: ['mail offers', 'send coupon', 'coupon', 'advertise', 'ad', 'ads', 'promote business', 'marketing', 'mail campaign', 'campaign'] },
  { key: 'biz_settings', icon: 'gear', title: 'Business settings', business: ['profile.edit'], path: tab('settings'),
    say: ['business settings', 'edit business', 'business page', 'edit business page', 'business profile', 'business logo', 'business photo', 'close business'] },
  { key: 'businesses', icon: 'store', title: 'Your businesses', detail: 'In the side menu', path: '/app/businesses', when: [{ hasBusiness: true }],
    say: ['businesses', 'my businesses', 'other business'] },
  { key: 'add_business', icon: 'store', title: 'List your business', detail: 'Free, in a few minutes', path: '/app/business/new',
    say: ['add business', 'list business', 'new business', 'create business', 'register business', 'claim business', 'open shop', 'start business', 'own business'] },
];

module.exports = { DESTINATIONS };
