import { useEffect, useRef, useState } from 'react';

// The slips people make in the few addresses most of them have. Only these: a small company's own domain is never questioned.
const MEANT: Record<string, string[]> = {
  'gmail.com': ['gmial.com', 'gmal.com', 'gmai.com', 'gmil.com', 'gamil.com', 'gnail.com', 'gmaill.com', 'gmaul.com', 'gmail.co', 'gmail.cm', 'gmail.om'],
  'hotmail.com': ['hotmial.com', 'hotmal.com', 'hotmai.com', 'hotmil.com', 'hotmaill.com', 'hotmail.cm'],
  'yahoo.com': ['yaho.com', 'yahooo.com', 'yhoo.com', 'yahho.com', 'yahoo.cm'],
  'outlook.com': ['outlok.com', 'outloo.com', 'outlock.com', 'outlook.cm'],
  'icloud.com': ['iclod.com', 'icoud.com', 'iclould.com', 'icloud.cm'],
};
const RIGHT = new Map(Object.entries(MEANT).flatMap(([right, slips]) => slips.map((slip) => [slip, right] as const)));
// No address in the world ends like these.
const NO_ENDING = /\.(con|cmo|ocm|comm|vom|xom)$/;

/** The address somebody may have meant, or null when nothing speaks against the one they typed. */
export function emailMeant(typed: string): string | null {
  const email = typed.trim();
  const at = email.lastIndexOf('@');
  if (at < 1 || /\s/.test(email)) return null;
  const domain = email.slice(at + 1).toLowerCase();
  const ending = domain.replace(NO_ENDING, '.com');
  const meant = RIGHT.get(ending) ?? ending;
  return meant === domain ? null : `${email.slice(0, at)}@${meant}`;
}

// Long enough that "gmail.co" on its way to "gmail.com" isn't asked about.
const STILL_TYPING_MS = 900;

/** "Did you mean anna@gmail.com?", under an email field: a question, and nothing changes unless they tap it. */
export default function EmailSlip({ email, field, onUse, disabled = false }: {
  email: string;
  /** The id of the field it stands under: whoever answers with the keyboard is back there, since the question goes. */
  field: string;
  onUse: (email: string) => void;
  disabled?: boolean;
}) {
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(email), STILL_TYPING_MS);
    return () => clearTimeout(timer);
  }, [email]);
  const meant = asked === email ? emailMeant(email) : null;
  // In a bag the field may stand at the very edge of what scrolls: the question isn't asked out of sight.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (meant) box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [meant]);
  return (
    <div ref={box} role="status" className="text-sm text-app-text" data-testid="email-slip">
      {meant && <p>Did you mean <button type="button" disabled={disabled} onClick={(e) => { onUse(meant); if (e.detail === 0) document.getElementById(field)?.focus(); }} className="inline-block break-all py-2 text-left font-semibold underline">{meant}</button>?</p>}
    </div>
  );
}
