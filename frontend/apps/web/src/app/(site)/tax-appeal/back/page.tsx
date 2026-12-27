// Where Stripe sends somebody who paid for the appeal packet from the iPhone app (backend/services/appealPacket.js returnPages):
// it only takes them back to the app, which checks the payment itself. No sign-in, and nothing about the purchase is on it.
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Back to Pantopus', robots: { index: false, follow: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function BackToTheApp({ searchParams }: { searchParams: Promise<{ home?: string; cancelled?: string }> }) {
  const { home, cancelled } = await searchParams;
  const link = `pantopus://tax-appeal${home && UUID.test(home) ? `?home=${home}` : ''}`;
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col items-center justify-center px-5 py-12 text-center">
      <h1 className="text-[24px] font-bold -tracking-[0.02em] text-app-text">{cancelled ? 'Nothing was charged' : 'Thank you'}</h1>
      <p className="mt-2 text-[16px] leading-[23px] text-app-text-secondary">
        {cancelled ? 'You left the payment page. Go back to the app whenever you like.' : 'Go back to the Pantopus app. Your packet is on the Tax appeal page there, ready to download.'}
      </p>
      <a href={link} className="mt-6 inline-flex min-h-[50px] w-full items-center justify-center rounded-xl bg-primary-600 px-5 text-[17px] font-semibold text-white hover:bg-primary-700">Open Pantopus</a>
      <a href={`/app/tax-appeal${home && UUID.test(home) ? `?home=${home}` : ''}`} className="mt-4 inline-flex min-h-[44px] items-center text-[14px] font-semibold text-app-link hover:underline">Continue on this website instead</a>
    </main>
  );
}
