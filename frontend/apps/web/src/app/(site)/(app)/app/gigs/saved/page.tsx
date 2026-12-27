import { redirect } from 'next/navigation';

/** Saved tasks are a category of Saved now; this address still opens them. */
export default function Page() {
  redirect('/app/saved?category=tasks');
}
