import { launchFeatures } from '@/lib/featureFlags';
import { dealsInUse } from '@/lib/site/dealsInUse';
import Link from 'next/link';
import { LayoutDashboard } from 'lucide-react';
import { jsonLd, webPageLd } from '@/lib/site/jsonLd';
import { publicPageMetadata } from '@/lib/site/pageMetadata';
import SiteFooter from '@/components/site/SiteFooter';

// ─────────────────────────────────────────────────────────────────────────────
// Pantopus — /privacy
// frontend/apps/web/src/app/(site)/privacy/page.tsx
// ─────────────────────────────────────────────────────────────────────────────


export const metadata = publicPageMetadata({
  path: '/privacy',
  title: 'Privacy policy: what we collect and why',
  description:
    'How Pantopus collects, uses and shares your information, what others see, how long we keep it, and your rights and choices. We do not sell your personal data.',
});

// What the deal agent may do is said only while it may (lib/site/dealsInUse), so the page is written at each visit.
export const dynamic = 'force-dynamic';

export default async function PrivacyPage() {
  const deals = await dealsInUse();
  return (
    <div className="min-h-screen bg-app-surface">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLd(
            webPageLd({
              path: '/privacy',
              name: 'Privacy policy: what we collect and why',
              description:
                'How Pantopus collects, uses and shares your information, what others see, how long we keep it, and your rights and choices. We do not sell your personal data.',
              breadcrumb: [{ name: 'Privacy', path: '/privacy' }],
            }),
          ),
        }}
      />
      <SiteNav />

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden bg-gradient-to-b from-indigo-50 via-white to-white dark:from-gray-900 dark:via-gray-950 dark:to-gray-950 pt-20 pb-16">
          <div className="absolute inset-0 pointer-events-none">
            <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] rounded-full bg-indigo-100/50 dark:bg-indigo-900/20 blur-3xl" />
          </div>
          <div className="relative max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200/60 dark:border-indigo-700/30 bg-app-surface/80 px-4 py-1.5 text-sm text-indigo-700 dark:text-indigo-300 font-medium mb-8">
              Your data, your control
            </div>
            <h1 className="text-5xl md:text-6xl font-extrabold text-app-text dark:text-white leading-tight tracking-tight mb-6">
              Privacy Policy
            </h1>
            <p className="text-xl text-app-text-secondary dark:text-app-text-muted leading-relaxed max-w-2xl mx-auto mb-4">
              We built Pantopus around real homes and real people, so we treat privacy as a default — not a setting you have to hunt for.
            </p>
            <p className="text-sm text-app-text-muted dark:text-app-text-secondary">
              Last updated: December 2026
            </p>
          </div>
        </section>

        {/* Plain-English Summary */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
          <div className="bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-800/30 rounded-2xl p-8">
            <h2 className="text-lg font-bold text-indigo-900 dark:text-indigo-200 mb-4 flex items-center gap-2">
              <span>📋</span> The short version
            </h2>
            <div className="grid sm:grid-cols-3 gap-6">
              {[
                { icon: '📦', label: 'Minimum data', text: 'We collect only what we need to run the platform.' },
                { icon: '🔒', label: 'Private by default', text: 'Household and home information stays private unless you choose otherwise.' },
                { icon: '🚫', label: 'No selling', text: 'We do not sell your personal data. Ever.' },
              ].map(({ icon, label, text }) => (
                <div key={label} className="flex items-start gap-3">
                  <span className="text-2xl flex-shrink-0">{icon}</span>
                  <div>
                    <p className="font-semibold text-indigo-900 dark:text-indigo-200 text-sm">{label}</p>
                    <p className="text-indigo-800/80 dark:text-indigo-300/80 text-sm mt-0.5">{text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Policy content */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 pb-20 space-y-12">

          <PolicySection title="1. Who we are">
            <p>
              Pantopus is a real-world network that connects verified people, homes, local work, businesses, and Beacons. We are the data controller for information collected through Pantopus.
            </p>
            <p>
              For privacy questions, contact us at{' '}
              <a href="mailto:privacy@pantopus.com" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">
                privacy@pantopus.com
              </a>.
            </p>
          </PolicySection>

          <PolicySection title="2. What we collect">
            <p>We collect the minimum data needed to operate the platform and keep communities safe. Here is what that includes:</p>
            <PolicyList items={[
              { label: 'Account information', detail: 'Name, email address or phone number, and profile details you choose to provide (bio, photo, skills, interests).' },
              { label: 'Content you create', detail: 'Posts, messages, gig listings, offers, reviews, any files you upload, what you ask the Pantopus assistant, anything you ask it to remember, and the Christmas card signature you choose to keep for your next cards (only you see it until you send a card, and you can forget it any time).' },
              { label: 'Voice calls', detail: 'When you call someone in Pantopus we keep who called whom, when, and how long you talked, as a line in your chat. The sound is encrypted between your two devices and passes through a relay service, so neither of you sees the other’s internet address. We never record or listen to calls.' },
              { label: 'Cards made without an account', detail: 'When you make a card on our website without signing in, we keep what you put on it: your note, the names you type, a signature if you draw one, your own picture if you put one on the front (without its location or camera details), on a card for any occasion, what you say it’s for and, on a “We’ve moved” card, your new address if you choose to add it. Anyone who has the card’s link can open it. The link stops working 90 days after the card can be opened, or as soon as you take the card back, and your picture is then removed.' },
              { label: 'Home and residency information (optional)', detail: 'If you claim or join a home, we collect address details and residency relationship (owner, tenant, etc.) used for home features and mailbox routing. Your precise address is not publicly displayed.' },
              { label: 'Location data (optional)', detail: 'General location for map and local discovery features, only if you grant permission. You can use most features without sharing precise location.' },
              { label: 'Usage and device data', detail: 'We count page visits and how often features are used, without cookies and without linking them to your account, and we keep error logs with the device type to fix what breaks and prevent abuse. Before you have an account, a random number kept in your browser joins the steps of an address lookup or a card, and shows whether they led to an account. Linking how you use Pantopus to your account is off unless you turn it on in Settings → Privacy; turning it off again unlinks what was linked.' },
              { label: 'Payment information', detail: 'If you use gig payments or wallet features, payment details are handled through our payment provider (Stripe). We do not store full card numbers.' },
            ]} />
          </PolicySection>

          <PolicySection title="3. How we use your information">
            <PolicyList items={[
              { label: 'Core features', detail: 'Powering the Pulse, gig marketplace, messaging, home management tools, mailbox, and business profiles.' },
              { label: 'Verification and trust', detail: 'Confirming residency, calculating reliability scores, and surfacing verified signals to other users appropriately.' },
              { label: 'Safety and moderation', detail: 'Detecting fraud, preventing abuse, enforcing community standards, and responding to reports.' },
              { label: 'Product improvement', detail: 'Understanding how features are used so we can make the platform more reliable and useful.' },
              { label: 'Communications', detail: 'Sending you notifications, important updates, and (with your consent) relevant product announcements.' },
              { label: 'AI features', detail: 'Answering your questions in the Pantopus assistant, preparing posts, plans, reminders and Christmas card notes for you to check, remembering what you ask it to, checking back when you ask, carrying out standing rules you turn on, writing your daily briefings and optional suggestions, and reading photos and PDFs you choose to share with it. Section 5 explains what this involves.' },
            ]} />
          </PolicySection>

          <PolicySection title="4. How sharing works">
            <p>
              This is the most important section for a real-world trust platform, so we want to be clear.
            </p>
            <div className="space-y-4 mt-4">
              <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                <p className="font-semibold text-app-text dark:text-white text-sm mb-1">Your address is not publicly displayed by default.</p>
                <p className="text-app-text-secondary dark:text-app-text-muted text-sm">Home claim and residency information is used internally for routing and feature access. Area-level presence (e.g., posts shown as &quot;nearby&quot;) does not reveal your exact address.</p>
              </div>
              <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                <p className="font-semibold text-app-text dark:text-white text-sm mb-1">Audience controls are yours to set.</p>
                <p className="text-app-text-secondary dark:text-app-text-muted text-sm">When you post, you choose the audience: Nearby, Followers, Household, or Connections. Household posts are only visible to verified household members.</p>
              </div>
              <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                <p className="font-semibold text-app-text dark:text-white text-sm mb-1">Posting under a made-up name.</p>
                <p className="text-app-text-secondary dark:text-app-text-muted text-sm">Others see the made-up name and that you have a verified home nearby. They don&apos;t see your name, photo, profile, home or how far away you are. We keep who wrote each post and reply in a separate, locked record that the app&apos;s ordinary screens can&apos;t read. Our staff can look it up only to handle a report or a legal request, and each lookup is logged with its reason. We disclose it only when the law requires it.</p>
              </div>
              {launchFeatures.openGigs || launchFeatures.marketplace ? (
                <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                  <p className="font-semibold text-app-text dark:text-white text-sm mb-1">Your public listings and tasks, and search engines.</p>
                  <p className="text-app-text-secondary dark:text-app-text-muted text-sm">A public listing and an open task have a page that anybody with its link can read without signing in: the title, description, photos, price and a town or area, never your name, your street or a point on the map. Search engines may list that page, except when it is meant for the closest homes only, its words include an address, a phone number or an email address, or it is a home for rent, care for a child or an older person, or a task that says nobody is home. When it is sold, done or taken down the page closes and tells search engines to remove it. A copy they already made can stay with them for a while.</p>
                </div>
              ) : null}
              <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                <p className="font-semibold text-app-text dark:text-white text-sm mb-1">We do not sell your data.</p>
                <p className="text-app-text-secondary dark:text-app-text-muted text-sm">We do not sell, rent, or trade your personal information to third parties for advertising or any commercial purpose.</p>
              </div>
              <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                <p className="font-semibold text-app-text dark:text-white text-sm mb-1">Third-party service providers.</p>
                <p className="text-app-text-secondary dark:text-app-text-muted text-sm">We use trusted vendors (e.g., Stripe for payments, Supabase for database infrastructure, and Anthropic for AI features) who process data on our behalf and are bound by data processing agreements.</p>
              </div>
              <div className="bg-app-surface-raised/60 border border-app-border-subtle rounded-xl p-5">
                <p className="font-semibold text-app-text dark:text-white text-sm mb-1">Proving a link is yours with GitHub or YouTube.</p>
                <p className="text-app-text-secondary dark:text-app-text-muted text-sm">
                  If you choose to prove that a page linked from your Work is yours by signing in to GitHub or YouTube, that site tells Pantopus once which account or channel you signed in with so we can compare it with the page. We keep only that the link was proven, with which site, and when — not your account or channel name, your access token, or anything else from the site. People who can see that piece see that the link was proven, with which site, and in which month; we do not share any GitHub or YouTube data with third parties. We revoke that access straight after and never post or change anything on your account. Removing the link, removing the piece, or deleting your account deletes the record. Proving a YouTube video or channel uses YouTube API Services and is also covered by the{' '}
                  <a href="https://policies.google.com/privacy" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">Google Privacy Policy</a>. Pantopus&apos;s use and transfer to any other app of information received from Google APIs adheres to the{' '}
                  <a href="https://developers.google.com/terms/api-services-user-data-policy" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">Google API Services User Data Policy</a>, including the Limited Use requirements. You can also view or revoke access at your{' '}
                  <a href="https://security.google.com/settings/security/permissions" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">Google security settings</a>. Questions:{' '}
                  <a href="mailto:privacy@pantopus.com" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">privacy@pantopus.com</a>.
                </p>
              </div>
            </div>
          </PolicySection>

          <PolicySection title="5. AI features and the Pantopus assistant">
            <p>
              Pantopus has an assistant, called Pantopus in the app, that answers questions about your home, your area and what you have in Pantopus, explains how the app works, and prepares posts, plans, reminders and replies for you to check. It is not a general chatbot: it declines requests about anything else. AI also writes the text of your daily briefings and reads photos and PDFs you choose to share, such as a hauler&apos;s flyer, a radon lab report or a warranty.
            </p>
            <p>
              These features run on Claude, an AI model made by Anthropic. Anthropic processes this information on our behalf, as our service provider. When you use them, we send Anthropic what the feature needs to answer you:
            </p>
            <PolicyList items={[
              { label: 'What you send', detail: 'Your messages to the assistant and any photos or files you attach.' },
              { label: 'What you were looking at', detail: 'When you tap Ask on a screen, what that screen shows you, such as a plan, a post, a section of your home, or your day on Today.' },
              { label: 'What it looks up to answer you', detail: "Only what you can already see in Pantopus, checked the same way as the app's own screens: your homes and the facts on your Place tab, your household's tasks and members' names, your plans and plans near you, posts and replies on your Pulse feed, what's waiting on you (such as invitations and requests to join your plans, your home or your connections, with the names of the people who sent them), and your notification settings." },
              { label: 'Your mail, chats, Moments and Wallet, when you ask about them', detail: "When your request is about them, the assistant also looks up, with the same checks as those screens: the mail in your Mail (who it is from, what it says, what is due, and what you sent), including your home's mail only where your Mail shows it to you; the list of your chats and the messages in a chat you are part of; Moments you posted, with who saw them, and Moments you are able to see; and your Wallet's balance, money on hold, and the payments you made or received. It never sees card or bank account numbers." },
              { label: 'What you asked it to remember', detail: 'Facts you saved, added to a request when they help answer it (private ones only when the request is about them), and your check-backs and standing rules when you ask about them.' },
              { label: 'Your general area', detail: 'Your city and, if you share your location with the app, an approximate location, so answers fit where you are.' },
              { label: 'Help writing a Christmas card', detail: "When you tap Help me write it on a card: the first names of the people the card is to, anything you ask it to mention, what you have written so far and the caption of the picture you picked. Pantopus does not keep the notes it suggests; the note you send is kept with your card like any note you type." },
              { label: 'The note above your mail', detail: 'The first time you open a letter, bill or notice, its text, so that AI can write the short note above it ("Pantopus read this for you"). Mail to your whole household counts from the first time any of you opens it. Christmas cards are not sent.' },
              { label: 'Your morning brief', detail: "If you turned Suggestions on: what's on your day, such as your plans and what's due at home." },
              { label: 'Lost and found', detail: "The words of lost, found and missing-pet posts near each other, compared so that we can tell you about a likely match. We don't add names, photos or places." },
              { label: 'Questions about your record', detail: 'When someone asks Pantopus AI about your record, the lines of it they can already see. You can also stop these questions with "Let people ask about my record".' },
              { label: 'Things you mark in a photo', detail: 'The first time someone taps a thing you marked in your photo, that part of the photo and the name you typed for it, to say what it likely is.' },
              { label: 'Showing where you live', detail: 'When you send a bill, bank statement or lease to confirm your home, AI reads it for the name, address and date. With Pantopus AI off, a person reads it instead.' },
              { label: 'Posts under a made-up name', detail: "The words of each post, reply and edit you write under a made-up name, and a name you type yourself, are checked by AI before they show. If the check can't run, nothing is posted under a made-up name." },
              { label: 'Pictures you share', detail: "When you share a Moment, its photo, or for a video its cover and two frames from it, is checked by AI for nudity, violence, hate symbols and self-harm. One that looks unsafe is held until a person on our team has looked at it. Photos added to a plan get the same check, and one that looks unsafe isn't added." },
              { label: 'The words of your post', detail: "When you tap Post, the words of your post and what kind of post it is are checked by AI for a heated tone, and a Heads-up for whether it is about a crime. You see what the check found and can change your post or post it anyway." },
            ]} />
            <p>
              The note above your mail, your morning brief, lost and found, questions about your record, things you mark in a photo and the reading of a bill start without a request from you. Turning Pantopus AI off in Settings stops them.
            </p>
            <p>
              The checks of names, words and pictures are there for everyone&apos;s safety. They run for everyone, also when Pantopus AI is off in Settings.
            </p>
            <p>
              The assistant reads a chat only when you ask it about that chat, and only a chat you are part of. It never reads chats in the background, and chats are never used for briefings or suggestions. When someone you chat with asks the assistant about your conversation, the messages you sent them, which they can already read, are part of what it reads. Mail, chats, Moments and the Wallet are read-only for the assistant: it cannot send a message or mail, pay, withdraw or refund. It does not look up your home&apos;s emergency and medical details or anyone else&apos;s mail. Pantopus does not supply it with your password or payment credentials; information you choose to include in an assistant message or attachment is processed as described above. When Suggestions is on, Pantopus can prepare a morning brief and up to two nudges a day using information available to your account. You can turn Suggestions off in notification settings or choose “Fewer like this” on a suggestion. Saving or sending something the assistant prepares requires you to review and confirm its card. The one exception is a standing rule you turned on, described below.
            </p>
            <PolicyList items={[
              { label: 'What Pantopus remembers', detail: "When you ask the assistant to remember something, such as your furnace filter size, it shows the fact on a card and saves it only when you tap Remember. Only you see the list, in Settings → What Pantopus remembers, where you can edit a fact, delete any item or forget everything. Your household doesn't see it, and the assistant never tells another member what you saved. Facts about health, children, money or beliefs are kept as private and used only when a request is about them. Pantopus won't save passwords, PINs, codes or long numbers such as account or ID numbers. If you ask to hear about new plans near you, such as pickup games, that request is saved in the same list, and new public plans near your home are checked against it without AI." },
              { label: 'Check-backs', detail: 'When you ask Pantopus to check back on something, it keeps what to check and when, up to 30 days ahead, and sends you one notification at that time.' },
              { label: 'Standing rules', detail: 'A standing rule, such as posting your weekly pickup game or reminding a household member the night before pickup, starts only when you turn it on from a card that shows its exact terms. From then on Pantopus does that one thing on its own, within those limits, and tells you each time it posts a plan. A household member you set a reminder for sees that you set it. You can see what a rule did, switch it off or delete it in Settings → What Pantopus does for you.' },
              // Hiring help, finding work and negotiating with Pantopus (docs/product/deal-agent), said only where Gigs is open. What has a switch of its
              // own (`deals`) is said only while that is on, and what it changes in another paragraph is changed there.
              ...(launchFeatures.openGigs ? [
                { label: 'What a job includes', detail: 'When you post a task you can list what it includes, and everyone who can see the task sees that list. What a helper answers to it, their time and what an extra costs are part of their bid: only whoever posted the task, and the business’s team when it is a business’s task, sees them.' },
                { label: 'Comparing the bids on your task', detail: 'Only after you tap Use these instructions does Pantopus compare the bids on that task, until the time you chose. It reads the task, the bids and what you told it: your limit, what must be included and what matters most. Fixed rules make the comparison, not AI, and it says why it suggests a bid. It can draft a change to ask a helper for; nothing goes out until you send it. Unless you choose Negotiate for me, it does not write to anyone' + (deals.books_helpers_by_itself ? '. It never pays. It books a helper for you, and holds your card for it, only if you allowed that for this task, as described below' : ', and it never hires anyone or pays') + '. Only you see your limit, your instructions and its suggestion. Helpers see the task and its time window, and your limit is never used to work out an amount it drafts.' },
                { label: 'Finding work for you', detail: 'Only after you tap Find matching jobs does Pantopus look through open tasks near your home for the kinds of work, days and distance you chose, until the day you chose. It uses fixed rules, not AI, and tells you about new tasks at most once a day. ' + (deals.says_yes_to_jobs ? 'Unless you turn on Handle everything, described below, it sends no bid, and unless you choose' : 'It never sends a bid, and unless you choose') + ' Negotiate for me it does not write to anyone. Your search, your minimum pay, the travel numbers you give and your estimated take-home pay are yours alone: posters and other helpers never see them.' },
                { label: 'Offers for discussion', detail: 'Where this is available, a helper and the person who posted a task can make each other offers before anything is booked: a total, a time, what is included and who brings what. An offer has no place for a message. Both of you see every offer, question and answer, who made it and when, and whether each of you liked the terms or passed. When one of you passes, the other is told that, not why. Nobody else sees them, except the business’s team when it is a business’s task. What an offer would cost you or pay you is shown only to you.' },
                { label: 'Negotiate for me', detail: 'Only if you choose Negotiate for me, and turn it on after reading what Pantopus may do and never does, can it send offers and questions for you, inside the terms you set. Fixed rules decide, not AI. For the person who posted a task it can make each helper up to two offers, ask what a bid leaves open, like terms inside the limit, or pass. For a helper it can suggest terms on a few tasks a day that fit, and answer there. ' + (deals.books_helpers_by_itself ? 'In a discussion it never hires, pays or shares an address, and it writes nothing but these offers and questions. ' + (deals.says_yes_to_jobs ? 'It sends a bid only if you also turned on Handle everything. ' : 'It never sends a bid. ') + 'It books a helper only if you allowed that apart from this, as described below.' : deals.says_yes_to_jobs ? 'It never hires, pays or shares an address, and sends a bid only if you also turned on Handle everything. In a discussion it writes nothing but these offers and questions.' : 'It never sends a bid, hires, pays or shares an address, and it writes nothing but these offers and questions.') + ' The other person sees each offer, question, yes and pass, and that Pantopus sent it for you. They never see your limit or your minimum, what you aim for, your last offer before it is made, your travel numbers, or why Pantopus liked terms or passed. You can take over a discussion at any time.' },
                ...(deals.says_yes_to_jobs ? [
                  { label: 'Say yes to jobs for you', detail: 'Where this is available, and only after you turn on Handle everything for one search, say how many jobs at most and read what Pantopus may do, does it say yes for you to jobs that fit: at the price that was posted, or, if you also chose Negotiate for me, by sending a bid whose terms you and the poster settled. Fixed rules decide, not AI. They read the task, your hours, your minimum, your travel numbers, what you said you do and bring, and your other bookings and bids, and leave out what they can’t be sure of. You are told of each yes at once and can take it back for free until the poster picks. Nothing is booked before the poster picks and pays. The poster sees your yes as they would any other, and that Pantopus sent it for you. They never see your minimum, your travel numbers, how many jobs you allowed, or what Pantopus passed over. Pantopus stops saying yes when that number is reached, when you pause or stop the search, and when a job it got you is called off.' },
                ] : []),
                ...(deals.reserves_tasks ? [
                  { label: 'Reserving an offer on your task', detail: 'Where this is available, Pantopus can reserve one helper for you for up to two hours before you pay, if you turned on Handle everything for that task. Nothing is held on your card, and you can release the reservation for free. The helper sees that they are reserved for you, until when, and that you still have to pay. Your limit is checked before anybody is reserved, and the helper never sees it. Other helpers are not told. You keep a receipt of what was reserved and what became of it, which only you see.' },
                ] : []),
                ...(deals.books_helpers_by_itself ? [
                  { label: 'When Pantopus may book a helper by itself', detail: 'Where this is available, you can allow Pantopus to book one helper for one task in your name, and to hold your credit card for it once, without you being there. You need a verified home and a verified identity for it, and so does the helper. It is off until you allow it for that task, apart from everything else: you read the exact words and then sign in again, or use your face or fingerprint. A hold is not a charge. You are charged when you confirm the work. If you have opened the booking and do not answer, the work counts as confirmed three days after the helper says it is done, or after you first opened the booking if that was later, and sooner if the hold ends before that. You are told the day and the time first. If you never opened the booking, or the two of you do not agree, a person at Pantopus decides. As for every task, a late or no-show fee can be charged, too. You set the most it may cost, up to $250 for one booking and $500 in a month, counted together with what else you pay by card in Pantopus, except stamps, appeal packets and memberships. The hours are yours: 8 AM to 9 PM, unless you choose others or any time. Fixed rules decide, not AI. They read the task and the bids with their notes, and check that the helper is an adult with a verified home and a verified identity, can be paid, is free at that time and has not left this task before, that neither of you has blocked the other, and whether the helper wrote to you since their bid. That last check sees only that there is a message or a question, not what it says. You are not told which of these private checks failed. The helper can read your address, and what you wrote about getting in, half an hour after the booking, or later after one at night. Until you have opened the booking, the helper sees that you have not. They never see your limit, your hours, which card it is or what you allowed. Until the card is held, you can take this back on the page of the task. After that, you can cancel for free for at least 30 minutes. The hold is placed by Stripe, our payment provider, on a card you saved with it, and Pantopus does not store the full card number. Pantopus keeps a record of what you allowed: the exact words, when, for which task, your limits and hours, the card’s brand and last four digits, and how and on which device you showed that it was you. The helper’s bid and the task as they were, why this helper was chosen, when you opened the booking, and what was held, let go or charged are added to it. You can read what you allowed and what happened under See permission and receipt. The record is kept for as long as your account.' },
                  { label: 'Being booked by Pantopus', detail: 'When you answer a task, the app sends with your answer which version of the task you had read, so that nobody is booked for something they have not seen. The person who posted the task may have allowed Pantopus to book for them. It books only people whose home and identity are verified, and only for people who are verified in the same way. Then you read that Pantopus booked you for them, and that the money is held. You can leave for free until the work starts. If you leave two booked tasks less than a day before they begin, or a no-show counts against you, Pantopus books you for nobody by itself for 30 days. People can still pick you themselves. They are not told about this.' },
                ] : []),
                ...(deals.checks_identity ? [
                  { label: 'Checking who you are', detail: 'Pantopus books a helper by itself, or says yes to a job for a helper by itself, only when both people have a verified home and a verified identity. Hiring and working by hand need neither. The check starts only when you tap Verify my identity. Stripe takes a photo of your ID and a selfie on its own page, compares the two, and tells us whether they match and which name is on the ID. We compare that name with the name on your account. We keep that your identity was confirmed and when, Stripe’s number for the check, how often you tried and where in the app you started. We do not keep the pictures, the number of the ID, your date of birth, or the name and address on it. Stripe handles those under its own privacy policy. A check you passed for your home counts here, too, so you do not have to show your ID twice. If you change your name in Pantopus, we ask Stripe about the same check once more. A person who posts a task is never told that a certain helper is not verified.' },
                ] : []),
                { label: 'Drafts of a task or a bid', detail: 'When you tap Save draft, what you wrote, your limit and travel numbers included, is kept in that app or browser on that device. Saving sends us nothing. A draft goes when you post or send it, when you sign out or someone else signs in there, and after a month, or the next time you open Pantopus after that.' },
                { label: 'What we read while you write', detail: 'To help before you post or send anything, Pantopus reads your description to suggest the kind of work and what it includes, your travel numbers to work out what you would take home, and the instructions you are writing for Pantopus to show you what it would do with them. If you describe a task in a few words and let Pantopus fill in the rest, those words go to Anthropic as well, as described above. We do not keep what we read for this, with one exception: instructions for a task that is already posted, or for finding work, are kept for you alone for up to two days after you looked at them, even if you never turn them on.' },
              ] : []),
              // Buying and selling with Pantopus (phase 4A), said only where the Marketplace is open.
              ...(launchFeatures.marketplace ? [
                { label: 'What you say about an item', detail: 'When you sell something you can confirm facts about it, such as its size or whether everything works, and say when it can be picked up, how far you deliver and for how much, and who loads it. Everyone who can see the listing sees that. Pantopus reads your title and description to suggest answers; only what you tap becomes a fact. Your exact address is not part of it. You share that yourself, with one person at a time, in Messages.' },
                { label: 'Questions about an item', detail: 'When you ask what a listing doesn’t say, the seller sees the question and how many people want to know, not who. Pantopus keeps your question with the listing, so that it can tell you the answer. An answer the seller gives only to the people who asked is shown to them and nobody else.' },
                { label: 'Offers on an item', detail: 'Only you and the seller see your offer: its price, day and time, who loads, and a note if you add one. The seller also sees what each offer leaves them after fees, and their other offers. You are never shown those. When a sale is paid by card in Pantopus, its price can be counted, without a name, in what similar things sold for nearby. That is shown only when at least five different sellers have sold one.' },
                { label: 'Finding an item for you', detail: 'Only after you tap Start looking does Pantopus look through listings near your home for what you described, until the time you chose. It uses fixed rules, not AI, and tells you when something new fits. When a listing doesn’t say something you need to know, you can tap to ask the seller. Pantopus asks by itself only if you turn that on, or choose Negotiate for me and leave it on. A seller is never told who asked. Unless you choose Negotiate for me it makes no offer' + (deals.holds_items_by_itself ? '. It never pays. It agrees on an item for you, or holds your card, only if you allowed that for this search, as described below' : ', and it never buys or pays') + '. Your search, the most you would pay, what a delivery or having it today is worth to you, and what else you look at are yours alone' + (deals.shared_searches ? ', unless you share the search with your home, as described below' : '') + '. A saved search stays an alert, and nothing more, until you tap Let Pantopus handle it and start it.' },
                { label: 'Selling with Pantopus', detail: 'Only after you turn it on for a listing does Pantopus compare the offers you get, until the time you chose. It reads the offers and what you told it: your minimum, the day it should be gone, who loads and what counts most. Fixed rules put the offers in order, not AI, and it says why it would accept one. Only you see your minimum, that order and the reasons. It does not accept an offer, with one exception you have to turn on yourself, where it is available: Say yes for me accepts one offer that meets the price and terms you set, once, and tells you. ' + (deals.holds_items_by_itself ? 'The buyer is charged only when they confirm that they have the item.' : 'The buyer still pays by hand.') },
                { label: 'Discussing an item', detail: 'Where this is available, a buyer and a seller can make each other offers before anything is sold: a price, pickup or delivery, a time and who loads. An offer for discussion has no place for a message. Both of you see every offer, who made it and when, and whether each of you liked the terms or passed. Nobody else sees them. If you choose Negotiate for me, Pantopus can make up to two of these offers to each person for you and answer theirs, inside the terms you set, by fixed rules. The other person sees that Pantopus sent it for you. They never see your limit or your minimum, or your last offer before it is made. ' + (deals.holds_items_by_itself ? 'It never sells or pays. It agrees on an item for you, or holds your card, only if you allowed that for one search, as described below. You can take over at any time.' : 'It never buys, sells or pays, and you can take over at any time.') },
                ...(deals.reserves_items ? [
                  { label: 'An item that is reserved, and handing it over', detail: 'Where this is available, a buyer and a seller who agreed on an item both see until when it is reserved, and whether the buyer’s card is held for it. The seller never sees the card. The buyer is charged when they confirm that they have the item, never because time passed. For a place without a connection the buyer’s app can keep a code of six digits: giving it to the seller counts as that confirmation. If one of you cancels while a card is held, the other sees that and the reason that was picked. If one of you says something is wrong, a person at Pantopus looks at it. That person sees both names, the item, the amount, the time you agreed on and what each of you said with a button, not your messages, and every step they take is kept in a log.' },
                ] : []),
                ...(deals.holds_items_by_itself ? [
                  { label: 'When Pantopus may hold your card by itself', detail: 'Where this is available, you can allow Pantopus to agree on one item in your name and, as a second and separate choice, to hold your credit card for it once, without you being there. Both are off until you allow them for one search: you read the exact words and then sign in again, or use your face or fingerprint. A hold is not a charge. You are charged only when you confirm that you have the item. You set the most it may cost, up to $250 for one purchase and $500 in a month, counted together with what else you pay by card in Pantopus, except stamps, appeal packets and memberships. The hours are yours, too: 8 AM to 9 PM, unless you choose others or any time. Fixed rules decide, not AI. Until the card is held, you can take this back on the page of the search. After that, you can cancel for free until the handover: for 30 minutes without a reason, and then with one. If you cancel late twice in 30 days, Pantopus holds nothing by itself for you for the next 30 days. The hold is placed by Stripe, our payment provider, on a card you saved with it, and Pantopus does not store the full card number. Pantopus keeps a record of what you allowed: the exact words, when, for which search, your limits and hours, the card’s brand and last four digits, and how and on which device you showed that it was you. What was held, let go or charged is added to it. You can read it on the page of the search, and after a hold under See permission and receipt. It is kept for as long as your account. The seller sees that a card is held, but never this record, which card it is, your limits or your hours.' },
                ] : []),
                ...(deals.private_matches ? [
                  { label: 'Private matches', detail: 'Where this is available, you can offer something as a private match instead of a public listing. It has no public page and is in no public search or count. Only people it fits, with a verified home nearby, can see it: what it is, its photos, its price, when it can be picked up and about how far away it is, not who you are or where you live. Someone who makes an offer on it is shown to you only as someone with a verified home and about how far away. Each of you learns who the other is, and the buyer learns where to come, once the pickup is booked. You are not told how many people looked, how many want to know something, or that an offer under your lowest price was turned away. If you look for something with Pantopus and your home is verified, private matches near you are included in what it finds, and their owners never learn that you are looking. Their prices are not used to say what things sold for nearby.' },
                ] : []),
                ...(deals.shared_searches ? [
                  { label: 'A search you share with your home', detail: 'Where this is available, a search for an item is yours alone unless you choose Our home’s. Then the people who live at your home on Pantopus can see that you are looking, for what and by when, and can follow the search. Whoever follows it sees what fits with its asking price, and hears when something is reserved and for when. They never see your limits, your card, your offers or discussions, or a price you agreed on. You see the first names of those who follow it, and nobody else does. Pantopus tells nobody at home about a search you did not share. You can stop sharing at any time, and it ends when you move out.' },
                ] : []),
                { label: 'What we read while you buy or sell', detail: 'To show you what an offer or an instruction would mean, Pantopus reads it while you write it. We do not keep that, with one exception: instructions for a listing that is already posted, or for finding an item, are kept for you alone for up to two days after you looked at them, even if you never turn them on. When you tap Save draft on a listing, what you wrote is kept in that app or browser on that device, without your minimum, and goes when you post it, when you sign out or after a month.' },
              ] : []),
              ...(launchFeatures.openGigs || launchFeatures.marketplace ? [
                { label: 'Learning from what you chose', detail: 'Where this is available, Pantopus can suggest a preference, such as delivery for large items, when at least two of your own choices agree. You choose what it may count, one by one, and each is off at first: what you bought, sold and got done in the last 12 months, searches you turned on, and tasks you saved. It counts what kind of thing or work it was and how and when it was done, with fixed rules, not AI, and never reads your chats, mail, calendar, prices or balances for this. It keeps a preference only when you tap Remember, in What Pantopus remembers, and shows you where each one is used. A preference only decides between two choices that are otherwise equal, or fills in a form you can change. It is not sent to Anthropic, nobody else sees it, and it never lets Pantopus agree, pay, share something or go over a limit. When you turn off what it came from, it is no longer used unless you tap Keep using it. Pantopus may also ask whether you would choose something again: your answer is yours alone, is not a review, and is kept for a year.' },
                { label: 'Repeating and planning a weekend', detail: 'Where this is available, you can have a search, or your instructions for new tasks you post, start again each week or month, inside the caps, the quiet hours and the end date you set. To keep to a cap, Pantopus counts what you bought, booked or posted yourself. It never goes on after its end date by itself, and each purchase, bid, hire and payment still needs you. If you plan a weekend around an earnings goal, Pantopus works out a schedule from open tasks, your bookings, your bids and what you were paid for those jobs. Only you see your goal, the schedule and the caps.' },
                { label: 'Changing or stopping it', detail: 'Taken care of shows every search, comparison and negotiation. You can change, pause or stop each one there, delete one that has ended, or pause everything at once. One that was paused starts again only after you have looked at its terms again, and each ends by itself at the time you chose. An offer that was already sent stays until it runs out.' },
              ] : []),
              { label: 'Cards on all your devices', detail: 'Pantopus records which cards the assistant showed you and what you did with them, so a card you used on one phone shows as done on your others. For each request it also logs which lookups ran, whether they worked and how long they took, but not what they returned.' },
              { label: 'Siri and shortcuts', detail: "On iPhone, Siri can tell you your next pickup, what's on today or what's new nearby in Pantopus, only while your iPhone is unlocked. Apple handles the voice request under its own terms; the answer comes from your Pantopus account. Starting a plan or reminding your household from Siri opens Pantopus with your words, and nothing is posted or saved until you tap the card. On Android, the shortcuts open the app, and the catch-up one also asks the assistant what's new nearby." },
              { label: 'Notification buttons', detail: 'Some assistant notifications have buttons, such as Mark done, Mark solved or Fewer like this. Tapping one does that one thing for your account, as the same button in the app would.' },
            ]} />
            {/* Founder to confirm before this ships: the Anthropic account's data-retention setting
                and that Anthropic's commercial terms (no training on API data, data processing
                addendum) cover this account. Adjust this paragraph if either differs. */}
            <p>
              Anthropic may use this information only to provide the service to us. It does not use it to train its models, and it keeps it only for a limited time, to run the service and to detect misuse.
            </p>
            <p>
              We save your conversations with the assistant so you can continue them. Photos and PDFs you send it are kept privately and removed after processing. A cleanup job removes leftover uploads more than an hour old. We also log which AI feature you used, when, and how much it used, but not what you wrote, to run daily limits and keep costs in check.
            </p>
            <p>
              AI can make mistakes. The assistant tells you where its facts come from, and the screen a fact comes from is the source.
            </p>
          </PolicySection>

          <PolicySection title="6. Data retention">
            <p>
              We keep your data for as long as your account is active and as needed to provide services, comply with legal obligations, resolve disputes, and enforce agreements.
            </p>
            <p>
              When you delete your account, we begin the process of removing your personal information from our systems. Some data may be retained in anonymized or aggregated form for platform safety and analytics purposes. Deleting your account deletes your made-up-name posts, empties your made-up-name replies and retires your name.
            </p>
            <p>
              You can delete your assistant conversation in the app; this also removes earlier assistant chats for your account. Deleting a conversation does not undo posts, tasks or other records you already chose to save. Conversations are also deleted with your account. You can request deletion at{' '}
              <a href="mailto:privacy@pantopus.com" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">
                privacy@pantopus.com
              </a>. Assistant photos and PDFs are removed after processing, with a cleanup job for leftover uploads more than an hour old.
            </p>
            <p>
              What Pantopus remembers stays until you delete it or your account; deleting a conversation doesn&apos;t remove it, and once a year we remind you to review the list. Check-backs stay with their conversation, and deleting the conversation cancels one that hasn&apos;t run yet. Standing rules stay until you delete them, and the record of what each rule did is kept for a year.{launchFeatures.openGigs ? ' When you say No thanks to a preference Pantopus suggests, or forget one, it keeps only that you did, so that it does not ask again, until you tell it to or delete your account. A comparison, a negotiation, a search or a plan that has ended stays in Taken care of for a month, unless you delete it sooner. Offers for discussion are kept for 90 days after the discussion ends, or for a year when they led to a booking, and longer while its payment is disputed. A draft you save of a task or a bid stays on that device only, for up to a month, and is removed when you post or send it or sign out.' : ''} The cards the assistant showed you stay with their conversation, and the log of its steps for each request is kept for 90 days.
            </p>
          </PolicySection>

          <PolicySection title="7. Your rights and choices">
            <PolicyList items={[
              { label: 'Update your profile', detail: 'Edit or remove profile details, bio, skills, and interests at any time from account settings.' },
              { label: 'Control post audiences', detail: 'Every post lets you choose exactly who can see it: Nearby, Followers, Household, or Connections.' },
              { label: 'Location permissions', detail: 'Grant or revoke location access from your device settings at any time.' },
              { label: 'Review what the assistant keeps', detail: 'See, edit or delete what Pantopus remembers, and switch off or delete standing rules, in Settings in the iPhone and Android apps.' },
              { label: 'Request your data', detail: 'You can request a copy of the personal data we hold about you.' },
              { label: 'Request deletion', detail: 'You can request account deletion and removal of associated personal data.' },
            ]} />
            <p>
              To exercise any of these rights, contact us at{' '}
              <a href="mailto:privacy@pantopus.com" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2">
                privacy@pantopus.com
              </a>.
            </p>
          </PolicySection>

          <PolicySection title="8. Children's privacy">
            <p>
              Pantopus is not directed at children under 13 years of age. We do not knowingly collect personal information from children under 13. If you believe a child has provided us with personal information, please contact us and we will promptly delete it.
            </p>
          </PolicySection>

          <PolicySection title="9. Changes to this policy">
            <p>
              We may update this Privacy Policy as our features evolve. When we make material changes, we will notify you through the platform or by email. Continued use of Pantopus after a change constitutes acceptance of the updated policy.
            </p>
          </PolicySection>

          <PolicySection title="10. Contact">
            <p>
              For privacy-related questions, data requests, or concerns, reach us at:{' '}
              <a href="mailto:privacy@pantopus.com" className="text-indigo-600 dark:text-indigo-400 underline underline-offset-2 hover:decoration-2 font-medium">
                privacy@pantopus.com
              </a>
            </p>
          </PolicySection>

        </section>
      </main>

      <SiteFooter />
    </div>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────────

function PolicySection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-app-border-subtle pt-10">
      <h2 className="text-2xl font-bold text-app-text dark:text-white mb-5">{title}</h2>
      <div className="space-y-4 text-app-text-secondary dark:text-app-text-muted leading-relaxed text-base">
        {children}
      </div>
    </div>
  );
}

function PolicyList({ items }: { items: { label: string; detail: string }[] }) {
  return (
    <ul className="space-y-3">
      {items.map(({ label, detail }) => (
        <li key={label} className="flex items-start gap-3">
          <span className="text-indigo-400 mt-1.5 flex-shrink-0">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
            </svg>
          </span>
          <span>
            <span className="font-semibold text-app-text dark:text-white">{label}: </span>
            {detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

function SiteNav() {
  return (
    <nav className="sticky top-0 z-50 bg-app-surface/90 backdrop-blur-md border-b border-app-border-subtle">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center h-16">
          <Link href="/" className="flex items-center gap-2.5">
            <LayoutDashboard className="w-7 h-7 text-primary-600" />
            <div className="flex flex-col leading-none">
              <span className="text-xl font-bold tracking-tight text-primary-700 dark:text-primary-400">Pantopus</span>
              <span className="hidden sm:block text-[10px] font-medium text-app-text-muted dark:text-app-text-secondary tracking-wide uppercase">Real life, connected</span>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            <Link href="/login" className="text-sm font-medium text-app-text-strong hover:text-primary-700 dark:hover:text-primary-300 px-3 py-2 transition">Sign in</Link>
            <Link href="/register" className="text-sm font-semibold bg-primary-600 text-white px-4 py-2 rounded-lg hover:bg-primary-700 transition shadow-sm">Get started free</Link>
          </div>
        </div>
      </div>
    </nav>
  );
}
