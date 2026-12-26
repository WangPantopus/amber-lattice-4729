'use client';

import { useRouter } from 'next/navigation';
import { type ReactNode } from 'react';
import { Home, Link2, ShieldCheck, Settings, ChevronLeft } from 'lucide-react';

interface HomeHeaderProps {
  homeName: string;
  homeAddress?: string;
  roleBadge?: string | null;
  isOwner?: boolean;
  homeId: string;
  activeTab: string;
  /** Tabs this person has nothing in. The open one always shows, so a link that names it still has its place. */
  hiddenTabs?: string[];
  onTabChange: (tab: string) => void;
}

// The role names the Members page shows. Any other value reads as words, never as its snake_case code.
const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin', manager: 'Manager', lease_resident: 'Resident', member: 'Member',
  restricted_member: 'Restricted', guest: 'Guest', service_provider: 'Service provider',
};
const roleLabel = (role: string) => {
  const words = role.replace(/_/g, ' ');
  return ROLE_LABELS[role] || words.charAt(0).toUpperCase() + words.slice(1);
};

const TABS: { key: string; label: string; icon: ReactNode }[] = [
  { key: 'dashboard', label: 'Dashboard', icon: <Home className="w-4 h-4" /> },
  { key: 'share', label: 'Share', icon: <Link2 className="w-4 h-4" /> },
  { key: 'security', label: 'Members & Security', icon: <ShieldCheck className="w-4 h-4" /> },
  { key: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
];

export default function HomeHeader({
  homeName,
  homeAddress,
  roleBadge,
  isOwner,
  homeId: _homeId,
  activeTab,
  hiddenTabs = [],
  onTabChange,
}: HomeHeaderProps) {
  const router = useRouter();

  return (
    <div className="mb-6">
      {/* Top row: back + title */}
      <div className="flex items-center gap-3 mb-1">
        <button
          onClick={() => router.push('/app/homes')}
          className="text-app-text-muted hover:text-app-text-secondary transition text-sm"
        >
          <ChevronLeft className="w-4 h-4 inline" /> Homes
        </button>
      </div>

      <div className="flex items-center gap-3 mb-4">
        <div className="min-w-0 flex-1">
          {/* Long names and unit addresses wrap: a clipped line can hide which unit this is. */}
          <h1 className="text-xl font-bold text-app-text break-words">
            {homeName || 'Home Dashboard'}
          </h1>
          {homeAddress && (
            <p className="text-xs text-app-text-secondary break-words">{homeAddress}</p>
          )}
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {roleBadge && !(isOwner && roleBadge === 'owner') && (
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-app-surface-sunken text-app-text-secondary">
              {roleLabel(roleBadge)}
            </span>
          )}
          {isOwner && (
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">
              Owner
            </span>
          )}
        </div>
      </div>

      {/* High-level tab bar */}
      <div className="flex gap-1 overflow-x-auto pb-1">
        {TABS.filter((t) => t.key === activeTab || !hiddenTabs.includes(t.key)).map((t) => (
          <button
            key={t.key}
            onClick={() => onTabChange(t.key)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap transition ${
              activeTab === t.key
                ? 'bg-gray-900 text-white'
                : 'text-app-text-secondary hover:bg-app-hover'
            }`}
          >
            <span>{t.icon}</span>
            <span>{t.label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
