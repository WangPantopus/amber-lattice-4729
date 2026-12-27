/** Where a business would be paid, until its Stripe sign-up is finished: the way there for its owner, whom to ask for everybody else. */
export default function PayoutsFirst({ before, onSetUpPayouts }: {
  /** What has to wait: "you send an invoice or a payment link". */
  before: string;
  /** Opens the business's payouts, for its owner. */
  onSetUpPayouts?: () => void;
}) {
  return (
    <>
      <p className="text-base font-semibold text-app-text">Set up payouts first</p>
      <p className="mt-2 text-sm text-app-text-secondary">
        Customers pay by card, and Stripe pays the business. Finish Stripe&apos;s sign-up before {before}.
      </p>
      {onSetUpPayouts ? (
        <button type="button" onClick={onSetUpPayouts}
          className="mt-5 h-10 w-full rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700">
          Set up payouts
        </button>
      ) : (
        <p className="mt-4 text-sm font-medium text-app-text">Ask the business owner to set up payouts.</p>
      )}
    </>
  );
}
