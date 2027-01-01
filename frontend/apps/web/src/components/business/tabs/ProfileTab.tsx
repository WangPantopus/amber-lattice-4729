import { useState } from 'react';
import * as api from '@pantopus/api';
import type { BusinessUser, BusinessProfile } from '@pantopus/api';
import { toast } from '@/components/ui/toast-store';
import { categoryLabel } from '@/components/discover/constants';
import Field from '../shared/Field';
import InfoRow from '../shared/InfoRow';
import { BUSINESS_TYPE_CHOICES, businessTypeLabel } from '../businessCategories';
import { changedFields, checkProfileForm, profileForm, serviceAreaText, SOCIAL_LINKS } from './profileForm';

interface ProfileTabProps {
  business: BusinessUser;
  profile: BusinessProfile;
  businessId: string;
  onUpdate: () => void;
  canEdit: boolean;
}

export default function ProfileTab({ business, profile, businessId, onUpdate, canEdit }: ProfileTabProps) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => profileForm(business, profile));
  const [formError, setFormError] = useState('');
  const patch = (change: Partial<typeof form>) => { setFormError(''); setForm((now) => ({ ...now, ...change })); };
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [uploading, setUploading] = useState<'logo' | 'banner' | null>(null);

  // The same upload the creation flow's Media step uses (the Overview checklist's "Upload a logo" lands here).
  const uploadMedia = async (kind: 'logo' | 'banner', file: File | undefined) => {
    if (!file) return;
    setUploading(kind);
    try {
      await api.upload.uploadBusinessMedia(businessId, file, kind);
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : `Failed to upload the ${kind}`;
      toast.error(msg);
    } finally {
      setUploading(null);
    }
  };

  const startEditing = () => {
    setForm(profileForm(business, profile));
    setFormError('');
    setEditing(true);
  };

  const save = async () => {
    const problem = checkProfileForm(form);
    if (problem) { setFormError(problem); return; }
    const changes = changedFields(form, business, profile);
    if (Object.keys(changes).length === 0) { setEditing(false); return; }
    setSaving(true);
    try {
      await api.businesses.updateBusiness(businessId, changes);
      setEditing(false);
      onUpdate();
    } catch (e: unknown) {
      setFormError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const togglePublish = async () => {
    setPublishing(true);
    try {
      await api.businesses.updateBusiness(businessId, { is_published: !profile?.is_published });
      onUpdate();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed';
      toast.error(msg);
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="space-y-4">
      {!canEdit && <p className="text-sm text-app-secondary">You have view-only access to this section.</p>}
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-app">Business Profile</h2>
        {canEdit && <div className="flex items-center gap-2">
          <button
            onClick={togglePublish}
            disabled={publishing}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${
              profile?.is_published
                ? 'border border-amber-300 text-amber-700 hover:bg-amber-50'
                : 'bg-green-700 text-white hover:bg-green-800'
            }`}
          >
            {publishing ? '…' : profile?.is_published ? 'Unpublish' : 'Publish'}
          </button>
          {!editing && (
            <button
              onClick={startEditing}
              className="px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition"
            >
              Edit
            </button>
          )}
        </div>}
      </div>

      <div className="rounded-xl border border-app bg-surface p-5 space-y-4">
        {canEdit && editing ? (
          <>
            <Field label="Name" value={form.name} onChange={(v) => patch({ name: v })} />
            <Field label="Tagline" value={form.tagline} onChange={(v) => patch({ tagline: v })} />
            <div>
              <label htmlFor="crew-profile-description" className="block text-sm font-medium text-app-strong mb-1">Description</label>
              <textarea
                id="crew-profile-description"
                value={form.description}
                onChange={(e) => patch({ description: e.target.value })}
                rows={4}
                className="w-full rounded-lg border border-app-strong px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500 resize-none"
              />
            </div>
            <Field label="Categories" value={form.categories} onChange={(v) => patch({ categories: v })} placeholder="Florist, Event flowers" hint="Separate them with commas, up to 10." />
            <div>
              <label htmlFor="crew-profile-type" className="block text-sm font-medium text-app-strong mb-1">Type</label>
              <select
                id="crew-profile-type"
                value={form.business_type}
                onChange={(e) => patch({ business_type: e.target.value })}
                className="w-full rounded-lg border border-app-strong bg-surface px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
              >
                {!form.business_type && <option value="">Choose a type</option>}
                {BUSINESS_TYPE_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Founded" value={form.founded_year} onChange={(v) => patch({ founded_year: v })} placeholder="2012" inputMode="numeric" maxLength={4} />
              <Field label="Number of employees" value={form.employee_count} onChange={(v) => patch({ employee_count: v })} placeholder="2–10" maxLength={30} />
              <Field label="Email" value={form.public_email} onChange={(v) => patch({ public_email: v })} type="email" />
              <Field label="Phone" value={form.public_phone} onChange={(v) => patch({ public_phone: v })} type="tel" maxLength={20} />
            </div>
            <Field label="Website" value={form.website} onChange={(v) => patch({ website: v })} inputMode="url" placeholder="example.com" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {SOCIAL_LINKS.map(({ key, label, placeholder }) => (
                <Field key={key} label={label} value={form.social[key]} inputMode="url" placeholder={placeholder}
                  onChange={(v) => patch({ social: { ...form.social, [key]: v } })} />
              ))}
            </div>
            <fieldset>
              <legend className="text-sm font-medium text-app-strong">Service area</legend>
              <p className="mt-0.5 mb-2 text-xs text-app-muted">If you go to your customers: where you work, and how far you travel.</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <Field label="City" value={form.area_city} onChange={(v) => patch({ area_city: v })} maxLength={100} />
                <Field label="State" value={form.area_state} onChange={(v) => patch({ area_state: v })} placeholder="OR" maxLength={50} />
                <Field label="Miles you travel" value={form.area_miles} onChange={(v) => patch({ area_miles: v })} inputMode="decimal" placeholder="15" maxLength={5} />
              </div>
            </fieldset>
            {formError && <p role="alert" className="text-sm text-red-600">{formError}</p>}
            <div className="flex gap-2 pt-2">
              <button onClick={save} disabled={saving} className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50">
                {saving ? 'Saving…' : 'Save'}
              </button>
              <button onClick={() => setEditing(false)} className="px-4 py-2 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised">
                Cancel
              </button>
            </div>
          </>
        ) : (
          <>
            <MediaRow label="Logo" url={business?.profile_picture_url} uploading={uploading === 'logo'} disabled={!canEdit || uploading !== null}
              canEdit={canEdit} imageClassName="w-12 h-12" onFile={(file) => void uploadMedia('logo', file)} />
            <MediaRow label="Banner" url={business?.cover_photo_url} uploading={uploading === 'banner'} disabled={!canEdit || uploading !== null}
              canEdit={canEdit} imageClassName="w-32 aspect-video" onFile={(file) => void uploadMedia('banner', file)} />
            <InfoRow label="Name" value={business?.name} />
            <InfoRow label="Tagline" value={business?.tagline} />
            <InfoRow label="Description" value={profile?.description} />
            <InfoRow label="Type" value={profile?.business_type ? businessTypeLabel(profile.business_type) : null} />
            <InfoRow label="Categories" value={(profile?.categories || []).map(categoryLabel).join(', ')} />
            <InfoRow label="Email" value={profile?.public_email} />
            <InfoRow label="Phone" value={profile?.public_phone} />
            <InfoRow label="Website" value={profile?.website} />
            {SOCIAL_LINKS.filter(({ key }) => profile?.social_links?.[key]).map(({ key, label }) => (
              <InfoRow key={key} label={label} value={profile.social_links?.[key]} />
            ))}
            <InfoRow label="Founded" value={profile?.founded_year ? String(profile.founded_year) : null} />
            <InfoRow label="Number of employees" value={profile?.employee_count} />
            <InfoRow label="Service area" value={serviceAreaText(profile?.service_area)} />
          </>
        )}
      </div>
    </div>
  );
}

/** The logo or the banner, with its upload. */
function MediaRow({ label, url, uploading, disabled, canEdit, imageClassName, onFile }: {
  label: 'Logo' | 'Banner';
  url?: string | null;
  uploading: boolean;
  disabled: boolean;
  canEdit: boolean;
  imageClassName: string;
  onFile: (file: File | undefined) => void;
}) {
  const name = label.toLowerCase();
  return (
    <div>
      <div className="text-xs font-medium text-app-muted uppercase tracking-wider">{label}</div>
      <div className="mt-1 flex items-center gap-3">
        {url ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img src={url} alt={label} className={`${imageClassName} rounded-lg object-cover border border-app`} />
        ) : (
          <span className="text-sm text-app-muted">No {name} yet</span>
        )}
        {canEdit && <label className="px-3 py-1.5 rounded-lg border border-app-strong text-sm font-medium text-app-strong hover:bg-surface-raised transition cursor-pointer focus-within:ring-2 focus-within:ring-violet-500">
          {uploading ? 'Uploading…' : `${url ? 'Change' : 'Upload'} ${name}`}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={disabled}
            onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }}
          />
        </label>}
      </div>
    </div>
  );
}
