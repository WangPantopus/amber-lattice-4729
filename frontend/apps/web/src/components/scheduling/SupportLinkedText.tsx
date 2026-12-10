"use client";

/**
 * A sentence of the server's, as it comes, with its "Contact Pantopus support" (or "… Pantopus support") opening the
 * server's `support_url`: a mail to support about this booking or quote. Without a link it is the sentence alone.
 */
export default function SupportLinkedText({ text, url }: { text: string; url?: string | null }) {
  const href = typeof url === "string" && /^(mailto:|https:\/\/)/i.test(url) ? url : null;
  const phrase = href ? (["Contact Pantopus support", "Pantopus support"].find((p) => text.includes(p)) ?? null) : null;
  if (!href || !phrase) return <>{text}</>;
  const at = text.indexOf(phrase);
  return (
    <>
      {text.slice(0, at)}
      <a href={href} className="font-semibold underline underline-offset-2" data-testid="support-link">
        {phrase}
      </a>
      {text.slice(at + phrase.length)}
    </>
  );
}
