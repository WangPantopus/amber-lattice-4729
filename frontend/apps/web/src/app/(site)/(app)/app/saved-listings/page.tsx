import { redirect } from 'next/navigation';

/** Saved items are a category of Saved now; this address still opens them. */
export default function Page() {
  redirect('/app/saved?category=items');
}
