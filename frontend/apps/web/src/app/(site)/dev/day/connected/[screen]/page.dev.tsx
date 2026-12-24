// /dev/day/connected/<name>: the real components of contracts 15 and 16, answered by a made-up server in the page. For
// looking at every state before, and without, a server that has them. Development only, like the rest of /dev/day.
import Connected from '../../_made-up/connected/Connected';

export default async function Page({ params }: { params: Promise<{ screen: string }> }) {
  return <Connected id={(await params).screen} />;
}
