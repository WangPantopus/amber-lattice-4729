import PlanForm from '@/components/plans/PlanForm';

export default async function NewPlanPage({
  searchParams,
}: {
  searchParams: Promise<{ again?: string; samePeople?: string; moment?: string; draft?: string; agreed?: string }>;
}) {
  const { again, samePeople, moment, draft, agreed } = await searchParams;
  // `moment`: "Want to come?" from the person's own Moment (Pulse, reinvented); `draft`: signed-out /plans builder draft;
  // `agreed`: a time two people agreed on in their chat (the message it stands in).
  return <PlanForm againId={again} samePeople={samePeople === '1'} fromMoment={moment || undefined} draftId={draft || undefined} agreedId={agreed || undefined} />;
}
