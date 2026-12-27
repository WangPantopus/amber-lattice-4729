import { Lock } from 'lucide-react';

/** "Private match": over the name of a thing that only people it fits can see. The words are the server's. */
export default function PrivateLabel({ children }: { children: string }) {
  return <span className="mb-1 inline-flex items-center gap-1 rounded-full bg-app-success-bg px-2 py-0.5 text-[13px] font-semibold leading-5 text-app-success" data-testid="private.label"><Lock aria-hidden className="h-3.5 w-3.5" />{children}</span>;
}
