import { BookOpen, CalendarDays, Coffee, Footprints, House, MapPin, TreePine, Users, Utensils, type LucideIcon } from 'lucide-react';

/** The first visit, before anyone has said where they are: fields under a clear sky. */
export const FIELDS = (
  <svg viewBox="0 0 600 170" preserveAspectRatio="xMidYMid slice" className="block h-36 w-full sm:h-44">
    <defs><linearGradient id="first-visit-sky" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#0B5FA5" /><stop offset=".6" stopColor="#1D8FD8" /><stop offset="1" stopColor="#7CC8F2" /></linearGradient></defs>
    <path fill="url(#first-visit-sky)" d="M0 0h600v170H0z" /><circle cx="370" cy="48" r="24" fill="#FFE08A" />
    <path fill="#5FA877" d="M0 128c120-28 250 10 370-10s170-6 230 4v48H0z" /><path fill="#3F8F5E" d="M0 150c150-14 300 8 600-6v26H0z" />
  </svg>
);

const TABLE = { sky: '#FCE7C8', far: '#F4C98B', near: '#E0A458', ink: '#7A4310' };
const GREEN = { sky: '#D7EEF8', far: '#8CC79B', near: '#4E9A6A', ink: '#1F5A3A' };
const HALL = { sky: '#DCEBFA', far: '#A9CBEB', near: '#6FA3D4', ink: '#1E4B7A' };
const KINDS: Record<string, { icon: LucideIcon; colors: typeof TABLE }> = {
  food: { icon: Utensils, colors: TABLE }, coffee: { icon: Coffee, colors: TABLE },
  park: { icon: TreePine, colors: GREEN }, trail: { icon: Footprints, colors: GREEN }, home: { icon: House, colors: GREEN },
  library: { icon: BookOpen, colors: HALL }, event: { icon: CalendarDays, colors: HALL }, people: { icon: Users, colors: HALL },
};

/** An idea's picture is one for its kind: never a map (each one opened costs) and never a photo we don't have. */
export function KindPicture({ look }: { look: string }) {
  const { icon: Icon, colors } = KINDS[look] ?? { icon: MapPin, colors: HALL };
  return (
    <div aria-hidden className="relative flex min-h-[150px] items-center justify-center overflow-hidden dark:brightness-75 sm:min-h-[220px]" style={{ background: colors.sky }}>
      <svg viewBox="0 0 400 220" preserveAspectRatio="xMidYMax slice" className="absolute inset-0 h-full w-full"><path fill={colors.far} d="M0 160c80-24 170-6 250-20s110-4 150 2v78H0z" /><path fill={colors.near} d="M0 190c100-16 200 6 400-10v40H0z" /></svg>
      <span className="relative flex h-20 w-20 items-center justify-center rounded-full bg-white shadow-sm" style={{ color: colors.ink }}><Icon className="h-9 w-9" strokeWidth={1.9} /></span>
    </div>
  );
}
