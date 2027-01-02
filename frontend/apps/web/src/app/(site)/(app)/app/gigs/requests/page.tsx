import { redirect } from 'next/navigation';

/** Requests are listed among their person's tasks. */
export default function GigRequestsPage() {
  redirect('/app/my-gigs');
}
