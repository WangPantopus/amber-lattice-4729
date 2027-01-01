import { Users } from 'lucide-react';

/** Group chats go by this mark, in the Messages list and in their own header. */
export default function GroupFace({ size = 'h-10 w-10' }: { size?: string }) {
  return <span className={`flex ${size} shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700`} aria-hidden><Users className="h-5 w-5" /></span>;
}
