import type { dealLearning } from '@pantopus/api';
import Link from '@/components/takenCareOf/OnlineLink';
import { FOCUS } from '@/components/takenCareOf/parts';
import { preferencePath } from './paths';

/** Beside a field that came from a preference: which one, what it does, and the way to change it (drawing 68). */
export default function UsedHere({ uses, field }: { uses: dealLearning.Used[] | undefined; field: string }) {
  const here = (uses ?? []).filter((one) => one.field === field);
  if (!here.length) return null;
  return (
    <div className="space-y-2" data-testid={`used.${field}`}>
      {here.map((one) => (
        <p key={one.memory_id} className="border-l-4 border-primary-200 py-0.5 pl-3 text-[14px] leading-5 text-app-text-secondary">
          <span className="font-semibold text-app-text">{one.title}.</span> {one.line} <Link href={preferencePath(one.memory_id)} className={`rounded font-semibold text-primary-600 hover:underline ${FOCUS}`}>See this preference</Link>
        </p>
      ))}
    </div>
  );
}
