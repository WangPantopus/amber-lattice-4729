'use client';

import { useRouter, useParams } from 'next/navigation';
import Image from 'next/image';
import { useInvitationPreview } from '@/components/homes/useInvitationPreview';
import { usernameHandle } from '@pantopus/utils';
import { invitationRoleLabel } from '../invitationPreviewModel';

const ROLE_LABELS: Record<string, { label: string; icon: string; desc: string }> = {
  roommate: { label: 'Roommate', icon: '🏠', desc: 'Household role with assigned permissions' },
  family: { label: 'Family', icon: '👨‍👩‍👧', desc: 'Family member in the household' },
  tenant: { label: 'Tenant', icon: '🔑', desc: 'Residency access follows household permissions' },
  guest: { label: 'Guest', icon: '🎒', desc: 'Temporary stay, limited access' },
  caregiver: { label: 'Caregiver', icon: '💚', desc: 'Support role with assigned permissions' },
  property_manager: { label: 'Property Manager', icon: '🏢', desc: 'Management access follows assigned permissions' },
  member: { label: 'Member', icon: '👤', desc: 'General household member' },
};

const HOME_TYPE_ICONS: Record<string, string> = {
  house: '🏡',
  apartment: '🏢',
  condo: '🏬',
  townhouse: '🏘️',
  studio: '🏠',
  room: '🚪',
  other: '🏠',
};

export default function PublicInvitationPage() {
  const router = useRouter();
  const params = useParams();
  const token = params.token as string;

  const { data, loading, failure, refresh } = useInvitationPreview(token);

  const handleLogin = () => {
    const next = encodeURIComponent(`/invite/${token}`);
    router.push(`/login?redirectTo=${next}`);
  };

  const handleSignUp = () => {
    const next = encodeURIComponent(`/invite/${token}`);
    // An emailed invitation only works for that address, so sign-up starts with it filled in.
    const email = data?.invitation.invitee_email;
    const prefill = typeof email === 'string' && email.includes('@') ? `&email=${encodeURIComponent(email)}` : '';
    router.push(`/register?redirectTo=${next}${prefill}`);
  };

  // ==========================================
  //  RENDER
  // ==========================================

  if (loading) {
    return (
      <div className="min-h-screen bg-app-surface-raised flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-gray-900 mx-auto" />
          <p className="mt-3 text-sm text-app-text-secondary">Loading invitation...</p>
        </div>
      </div>
    );
  }

  // Error state — no data at all
  if (!data && failure) {
    return (
      <div className="min-h-screen bg-app-surface-raised flex items-center justify-center p-4">
        <div className="bg-app-surface rounded-2xl shadow-lg p-8 max-w-md w-full text-center">
          <div className="text-5xl mb-4">🔗</div>
          <h1 className="text-xl font-semibold text-app-text mb-2">{failure.title}</h1>
          <p className="text-sm text-app-text-secondary mb-6">
            {failure.message}
          </p>
          <button type="button" onClick={() => void refresh()}
            className="block w-full mb-3 px-6 py-2.5 border border-app-border rounded-lg text-sm font-semibold">Retry</button>
          <button
            onClick={() => router.push('/')}
            className="px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm font-semibold hover:bg-gray-800 transition"
          >
            Go Home
          </button>
        </div>
      </div>
    );
  }

  if (!data) return null;

  const invite = data.invitation;
  const home = data.home;
  const inviter = data.inviter;
  const roleInfo = ROLE_LABELS[invite.proposed_role || 'member'] ?? {
    label: invitationRoleLabel(invite.proposed_role), icon: '🏠', desc: 'Access follows the permissions assigned to this role.',
  };
  const homeIcon = HOME_TYPE_ICONS[home?.home_type || 'other'] || '🏠';

  // Expired
  if (data.expired || invite.status === 'expired') {
    return (
      <div className="min-h-screen bg-app-surface-raised flex items-center justify-center p-4">
        <div className="bg-app-surface rounded-2xl shadow-lg p-8 max-w-md w-full text-center">
          <div className="text-5xl mb-4">⏰</div>
          <h1 className="text-xl font-semibold text-app-text mb-2">Invitation Expired</h1>
          <p className="text-sm text-app-text-secondary mb-6">
            This invitation has expired. Ask {inviter?.name || 'the host'} to send a new one.
          </p>
          <button
            onClick={() => router.push('/')}
            className="px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm font-semibold hover:bg-gray-800 transition"
          >
            Go Home
          </button>
        </div>
      </div>
    );
  }

  // Public terminal status proves no current account's household access.
  if (invite.status === 'accepted' || invite.status === 'revoked') {
    return (
      <div className="min-h-screen bg-app-surface-raised flex items-center justify-center p-4">
        <div className="bg-app-surface rounded-2xl shadow-lg p-8 max-w-md w-full text-center">
          <h1 className="text-xl font-semibold text-app-text mb-2">
            {invite.status === 'accepted' ? 'Invitation already accepted' : 'Invitation closed'}
          </h1>
          <p className="text-sm text-app-text-secondary mb-6">
            {invite.status === 'accepted'
              ? 'This link has been accepted. If you accepted it, check My Homes for your current access.'
              : 'This invitation has been declined or withdrawn. Ask the household for a new invitation if needed.'}
          </p>
          <button onClick={handleLogin}
            className="px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm font-semibold">
            Sign in
          </button>
        </div>
      </div>
    );
  }

  // ==========================================
  //  Main invitation card
  // ==========================================

  const daysLeft = invite.expires_at
    ? Math.max(0, Math.ceil((new Date(invite.expires_at).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;

  return (
    <div className="min-h-screen bg-app-surface-raised flex items-center justify-center p-4">
      <div className="bg-app-surface rounded-2xl shadow-lg overflow-hidden max-w-md w-full">
        {/* Header */}
        <div className="bg-gray-900 px-8 pt-10 pb-8 text-center">
          <div className="text-4xl mb-3">{homeIcon}</div>
          <h1 className="text-xl font-bold text-white mb-1">You&apos;re Invited!</h1>
          <p className="text-sm text-gray-300">
            {inviter?.name || 'Someone'} wants you to join their home
          </p>
        </div>

        {/* Body */}
        <div className="px-8 py-6">
          {/* Home card */}
          <div className="bg-app-surface-raised rounded-xl p-5 mb-5 border border-app-border-subtle">
            <div className="flex items-start gap-3">
              <div className="text-3xl flex-shrink-0">{homeIcon}</div>
              <div className="min-w-0">
                <h2 className="text-lg font-semibold text-app-text">{home?.name || 'A Home'}</h2>
                {home?.city && (
                  <p className="text-sm text-app-text-secondary mt-0.5">{home.city}</p>
                )}
              </div>
            </div>
          </div>

          {/* Inviter */}
          <div className="flex items-center gap-3 mb-5">
            {inviter?.profilePicture ? (
              <Image
                src={inviter.profilePicture}
                alt={inviter.name || 'Inviter'}
                width={40}
                height={40}
                className="w-10 h-10 rounded-full object-cover"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-blue-600 text-white flex items-center justify-center text-sm font-bold">
                {(inviter?.name || '?')[0].toUpperCase()}
              </div>
            )}
            <div>
              <div className="text-sm font-medium text-app-text">Invited by {inviter?.name || 'Someone'}</div>
              {usernameHandle(inviter?.username) && (
                <div className="text-xs text-app-text-secondary">{usernameHandle(inviter?.username)}</div>
              )}
            </div>
          </div>

          {invite.message && (
            <blockquote className="mb-5 rounded-lg bg-app-surface-raised px-4 py-3 text-sm italic text-app-text whitespace-pre-line break-words">
              “{invite.message}”
            </blockquote>
          )}

          {/* Role */}
          <div className="bg-blue-50 rounded-lg px-4 py-3 flex items-center gap-3 mb-5">
            <span className="text-xl">{roleInfo.icon}</span>
            <div>
              <div className="text-sm font-semibold text-blue-900">You&apos;ll join as: {roleInfo.label}</div>
              <div className="text-xs text-blue-700 mt-0.5">{roleInfo.desc}</div>
            </div>
          </div>

          <p className="text-sm text-app-text-secondary mb-5">
            Household permissions determine what you can open or manage. This invitation gives you household access. To send messages between homes or get a residency letter, verify the address yourself.
          </p>
          {(invite.access_start_at || invite.access_end_at) && <p className="text-sm text-app-text-secondary mb-5">
            {invite.access_start_at && <>Access starts {new Date(invite.access_start_at).toLocaleString()}. </>}
            {invite.access_end_at && <>Access ends {new Date(invite.access_end_at).toLocaleString()}.</>}
          </p>}

          {/* Expiry */}
          {daysLeft !== null && (
            <p className="text-xs text-app-text-muted text-center mb-5">
              {daysLeft === 0
                ? 'This invitation expires today'
                : `This invitation expires in ${daysLeft} day${daysLeft !== 1 ? 's' : ''}`}
            </p>
          )}

          <div className="space-y-3">
            <p className="text-sm text-app-text-secondary text-center mb-2 break-words">
              {invite.invitee_email
                ? <>Sent to <strong className="text-app-text">{invite.invitee_email}</strong>. Sign in with that address to answer.</>
                : 'Sign in to review this invitation'}
            </p>
            <button onClick={handleLogin} className="w-full py-3 bg-gray-900 text-white text-sm font-semibold rounded-xl hover:bg-gray-800 transition">Sign in to review</button>
            <button onClick={handleSignUp} className="w-full py-3 border border-app-border text-app-text-strong text-sm font-medium rounded-xl hover:bg-app-hover transition">Create an account to review</button>
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-app-border-subtle px-8 py-4 text-center">
          <p className="text-[11px] text-app-text-muted">
            Pantopus — Your household, organized.
          </p>
        </div>
      </div>
    </div>
  );
}
