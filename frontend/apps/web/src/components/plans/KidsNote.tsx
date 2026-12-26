/** The host didn't turn on "Kids welcome": a guest with a child knows to ask, instead of counting them as an adult. */
export default function KidsNote({ hostFirst }: { hostFirst: string }) {
  return <p className="text-sm leading-5 text-app-text-secondary">{`Bringing children? Ask ${hostFirst} first.`}</p>;
}
