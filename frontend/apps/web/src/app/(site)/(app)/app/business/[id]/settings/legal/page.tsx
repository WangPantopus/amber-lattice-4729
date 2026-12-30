'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import * as api from '@pantopus/api';
import type { VerificationStatus } from '@pantopus/api';

// ---- Status badge helper ----
function VerificationBadge({ status }: { status: string }) {
  switch (status) {
    case 'unavailable':
      return (
        <span className="inline-flex items-center rounded-full bg-app-surface-sunken px-2.5 py-0.5 text-xs font-medium text-app-text-secondary border border-app-border">
          Status unavailable
        </span>
      );
    case 'self_attested':
      return (
        <span className="inline-flex items-center rounded-full bg-app-surface-sunken px-2.5 py-0.5 text-xs font-medium text-app-text-secondary border border-app-border">
          Self-attested
        </span>
      );
    case 'document_verified':
      return (
        <span className="inline-flex items-center rounded-full bg-green-50 px-2.5 py-0.5 text-xs font-medium text-green-700 border border-green-200">
          Verified
        </span>
      );
    case 'government_verified':
      return (
        <span className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700 border border-blue-200">
          Gov Verified
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700 border border-amber-200">
          Unverified
        </span>
      );
  }
}

function EvidenceStatusBadge({ status }: { status: string }) {
  switch (status) {
    case 'approved':
      return <span className="inline-flex items-center rounded-full bg-green-50 px-2 py-0.5 text-[11px] font-medium text-green-700 border border-green-200">Approved</span>;
    case 'rejected':
      return <span className="inline-flex items-center rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700 border border-red-200">Rejected</span>;
    default:
      return <span className="inline-flex items-center rounded-full bg-yellow-50 px-2 py-0.5 text-[11px] font-medium text-yellow-700 border border-yellow-200">Pending</span>;
  }
}

const EVIDENCE_TYPE_LABELS: Record<string, string> = {
  business_license: 'Business License',
  ein_letter: 'EIN Letter',
  utility_bill: 'Utility Bill',
  state_registration: 'State Registration',
  self_attestation: 'Self-Attestation',
};

export default function BusinessSettingsLegalPage() {
  const params = useParams();
  const businessId = String(params.id || '');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [verificationData, setVerificationData] = useState<VerificationStatus | null>(null);

  // Legal settings (kept from original page)
  const [legalForm, setLegalForm] = useState({ legal_name: '', tax_id_last4: '', support_email: '' });
  const [savingLegal, setSavingLegal] = useState(false);
  const [legalLoaded, setLegalLoaded] = useState(false);
  // Reading the private legal record requires sensitive.view.
  const [legalDenied, setLegalDenied] = useState(false);

  // Self-attestation form
  const [attestForm, setAttestForm] = useState({ legal_name: '', address_confirmed: false });
  const [attesting, setAttesting] = useState(false);
  const [attestError, setAttestError] = useState('');
  const [attestSuccess, setAttestSuccess] = useState('');

  // Evidence upload form
  const [evidenceForm, setEvidenceForm] = useState({ evidence_type: 'business_license' });
  const [evidenceFile, setEvidenceFile] = useState<File | null>(null);
  // Bumped after a submit so the file input clears.
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploadSuccess, setUploadSuccess] = useState('');
  const uploadInFlight = useRef(false);
  const pendingUpload = useRef<{ draft: string; fileId: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    setLegalLoaded(false);
    setLegalDenied(false);
    try {
      // Every member can read the verification status; the private record needs
      // sensitive.view. Each section shows its own read, so one can't blank the other.
      const [verResult, privateResult] = await Promise.allSettled([
        api.businesses.getVerificationStatus(businessId),
        api.businesses.getBusinessPrivate(businessId),
      ]);
      setVerificationData(verResult.status === 'fulfilled' ? verResult.value : null);
      const privateDenied = privateResult.status === 'rejected'
        && (privateResult.reason as { statusCode?: number } | null)?.statusCode === 403;

      if (privateResult.status === 'fulfilled') {
        const priv: Partial<api.businesses.BusinessPrivateData> = privateResult.value.private || {};
        const privLegalName = typeof priv.legal_name === 'string' ? priv.legal_name : '';
        setLegalForm({
          legal_name: privLegalName,
          tax_id_last4: typeof priv.tax_id_last4 === 'string' ? priv.tax_id_last4 : '',
          support_email: typeof priv.support_email === 'string' ? priv.support_email : '',
        });
        setLegalLoaded(true);

        // Pre-fill attestation form with legal name if available
        if (!attestForm.legal_name && privLegalName) {
          setAttestForm((f) => ({ ...f, legal_name: privLegalName }));
        }
      } else if (privateDenied) {
        setLegalDenied(true);
      }

      const failure = verResult.status === 'rejected' ? verResult
        : privateResult.status === 'rejected' && !privateDenied ? privateResult : null;
      if (failure) setError(failure.reason instanceof Error ? failure.reason.message : 'Failed to load verification data');
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId]);

  useEffect(() => {
    void load();
  }, [load]);

  // ---- Legal settings save ----
  const saveLegal = async () => {
    if (!legalLoaded || savingLegal) return;
    const legalName = legalForm.legal_name.trim();
    const taxId = legalForm.tax_id_last4.trim();
    const supportEmail = legalForm.support_email.trim();
    if (taxId && !/^[0-9]{4}$/.test(taxId)) {
      setError('Enter exactly four tax ID digits, or leave it blank.');
      return;
    }
    if (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) {
      setError('Enter a valid support email address.');
      return;
    }
    setError('');
    setSavingLegal(true);
    try {
      await api.businesses.updateBusinessPrivate(businessId, {
        legal_name: legalName,
        tax_id_last4: taxId,
        support_email: supportEmail,
      });
      await load();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSavingLegal(false);
    }
  };

  // ---- Self-attestation ----
  const handleSelfAttest = async () => {
    setAttestError('');
    setAttestSuccess('');
    if (!attestForm.legal_name.trim()) {
      setAttestError('Legal business name is required');
      return;
    }
    if (!attestForm.address_confirmed) {
      setAttestError('You must confirm the business address');
      return;
    }
    setAttesting(true);
    try {
      const res = await api.businesses.selfAttest(businessId, {
        legal_name: attestForm.legal_name.trim(),
        address_confirmed: true,
      });
      setAttestSuccess(res.message);
      await load();
    } catch (e: unknown) {
      setAttestError(e instanceof Error ? e.message : 'Self-attestation failed');
    } finally {
      setAttesting(false);
    }
  };

  // ---- Evidence upload ----
  const handleUploadEvidence = async () => {
    if (uploadInFlight.current) return;
    setUploadError('');
    setUploadSuccess('');
    if (!evidenceFile) {
      setUploadError('Choose the document to upload.');
      return;
    }
    uploadInFlight.current = true;
    setUploading(true);
    try {
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await evidenceFile.arrayBuffer())))
        .map((byte) => byte.toString(16).padStart(2, '0')).join('');
      const draft = JSON.stringify([businessId, evidenceForm.evidence_type, evidenceFile.name, evidenceFile.type,
        digest, localStorage.getItem(api.AUTH_SESSION_CHANGE_KEY)]);
      if (pendingUpload.current?.draft !== draft) pendingUpload.current = null;
      if (!pendingUpload.current) {
        const { file } = await api.upload.uploadVerificationDocument(evidenceFile);
        pendingUpload.current = { draft, fileId: file.id };
      }
      const res = await api.businesses.uploadVerificationEvidence(businessId, {
        evidence_type: evidenceForm.evidence_type,
        file_id: pendingUpload.current.fileId,
      });
      pendingUpload.current = null;
      setUploadSuccess(res.message);
      setEvidenceFile(null);
      setFileInputKey((k) => k + 1);
      await load();
    } catch (e: unknown) {
      setUploadError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      uploadInFlight.current = false;
      setUploading(false);
    }
  };


  if (loading) {
    return (
      <div className="min-h-screen bg-app-surface-raised flex items-center justify-center">
        <div className="text-app-text-secondary">Loading verification...</div>
      </div>
    );
  }

  const status = verificationData?.verification_status || 'unavailable';
  const evidence = verificationData?.evidence || [];
  const canSelfAttest = verificationData?.can_self_attest || false;
  const canUploadEvidence = verificationData?.can_upload_evidence || false;
  const pendingEvidence = evidence.filter((e) => e.status === 'pending');

  return (
    <div className="min-h-screen bg-app-surface-raised">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold text-app-text">Business Verification</h1>
              <VerificationBadge status={status} />
            </div>
            <p className="text-sm text-app-text-secondary mt-1">Verify your business identity to unlock badges and ranking boosts</p>
          </div>
          <Link
            href={`/app/businesses/${businessId}/dashboard`}
            className="px-3 py-1.5 rounded-lg border border-app-border text-sm text-app-text-strong hover:bg-app-hover"
          >
            Dashboard
          </Link>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
            {((!legalLoaded && !legalDenied) || !verificationData) && <button onClick={() => void load()} className="ml-3 underline">Retry</button>}
          </div>
        )}

        {/* Verification Tiers Explanation */}
        <div className="bg-app-surface border border-app-border rounded-xl p-5">
          <h2 className="text-sm font-semibold text-app-text mb-3">Verification Tiers</h2>
          <div className="space-y-3">
            <TierRow
              active={status === 'unverified'}
              label="Unverified"
              description="Your business appears in search with reduced visibility"
              badge={<span className="w-2 h-2 rounded-full bg-gray-300 inline-block" />}
            />
            <TierRow
              active={status === 'self_attested'}
              label="Self-Attested"
              description="You've confirmed your legal name and address. Full search visibility."
              badge={<span className="w-2 h-2 rounded-full bg-gray-500 inline-block" />}
            />
            <TierRow
              active={status === 'document_verified'}
              label="Document Verified"
              description="Document-verified businesses receive a Verified badge and ranking boost"
              badge={<span className="w-2 h-2 rounded-full bg-green-500 inline-block" />}
            />
            <TierRow
              active={status === 'government_verified'}
              label="Government Verified"
              description="Coming soon — automatic matching with state business registries"
              badge={<span className="w-2 h-2 rounded-full bg-blue-500 inline-block" />}
            />
          </div>
        </div>

        {/* Self-Attestation Section */}
        <div className="bg-app-surface border border-app-border rounded-xl p-5">
          <h2 className="text-sm font-semibold text-app-text mb-3">Self-Attestation</h2>
          {canSelfAttest ? (
            <div className="space-y-3">
              <p className="text-sm text-app-text-secondary">
                Confirm your legal business name and address to unlock full search visibility.
              </p>
              <label className="block">
                <div className="text-sm font-medium text-app-text-strong mb-1">Legal Business Name</div>
                <input
                  value={attestForm.legal_name}
                  onChange={(e) => setAttestForm((f) => ({ ...f, legal_name: e.target.value }))}
                  placeholder="e.g. Smith Plumbing LLC"
                  className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
                />
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={attestForm.address_confirmed}
                  onChange={(e) => setAttestForm((f) => ({ ...f, address_confirmed: e.target.checked }))}
                  className="mt-0.5 rounded border-app-border text-violet-600 focus:ring-violet-500"
                />
                <span className="text-sm text-app-text-strong">
                  I confirm the business address on file is accurate and current
                </span>
              </label>
              {attestError && <div className="text-sm text-red-600">{attestError}</div>}
              {attestSuccess && <div className="text-sm text-green-600">{attestSuccess}</div>}
              <button
                onClick={handleSelfAttest}
                disabled={attesting}
                className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
              >
                {attesting ? 'Submitting...' : 'Confirm Business Identity'}
              </button>
            </div>
          ) : status === 'unverified' || status === 'unavailable' ? (
            <p className="text-sm text-app-text-secondary">
              {verificationData?.can_self_attest_reason === 'At least one geocoded location is required'
                ? 'Add and confirm a business location before self-attesting.'
                : verificationData?.can_self_attest_reason || 'Self-attestation is not available right now.'}
            </p>
          ) : (
            <div className="flex items-center gap-2 text-sm text-green-700">
              <span className="text-green-600 font-bold">&#10003;</span>
              <span>
                Self-attestation complete
                {verificationData?.verified_at && (
                  <span className="text-app-text-muted ml-1">
                    ({new Date(verificationData.verified_at).toLocaleDateString()})
                  </span>
                )}
              </span>
            </div>
          )}
        </div>

        {/* Document Upload Section */}
        <div className="bg-app-surface border border-app-border rounded-xl p-5">
          <h2 className="text-sm font-semibold text-app-text mb-3">Document Verification</h2>
          {canUploadEvidence ? (
            <div className="space-y-3">
              <p className="text-sm text-app-text-secondary">
                Upload a document to verify your business and earn a Verified badge.
              </p>
              <label className="block">
                <div className="text-sm font-medium text-app-text-strong mb-1">Evidence Type</div>
                <select
                  value={evidenceForm.evidence_type}
                  onChange={(e) => setEvidenceForm((f) => ({ ...f, evidence_type: e.target.value }))}
                  className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
                >
                  <option value="business_license">Business License</option>
                  <option value="ein_letter">EIN Letter</option>
                  <option value="utility_bill">Utility Bill</option>
                  <option value="state_registration">State Registration</option>
                </select>
              </label>
              <label className="block">
                <div className="text-sm font-medium text-app-text-strong mb-1">Document</div>
                <input
                  key={fileInputKey}
                  type="file"
                  accept=".pdf,.doc,.docx,image/jpeg,image/png,image/heic,image/webp"
                  onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
                  className="block w-full text-sm text-app-text file:mr-3 file:rounded-lg file:border-0 file:bg-violet-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-violet-700 hover:file:bg-violet-100"
                />
                <p className="text-xs text-app-text-muted mt-1">
                  A PDF or photo of the document.
                </p>
              </label>
              {uploadError && <div className="text-sm text-red-600">{uploadError}</div>}
              {uploadSuccess && <div className="text-sm text-green-600">{uploadSuccess}</div>}
              <button
                onClick={handleUploadEvidence}
                disabled={uploading}
                className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
              >
                {uploading ? 'Submitting...' : 'Submit for Review'}
              </button>
            </div>
          ) : status === 'government_verified' ? (
            <div className="text-sm text-blue-700 flex items-center gap-2">
              <span className="font-bold">&#9632;</span>
              <span>Government-verified. No further documents needed.</span>
            </div>
          ) : pendingEvidence.length > 0 ? (
            <div className="text-sm text-yellow-700">
              You have evidence pending review. New uploads are available once current reviews are complete.
            </div>
          ) : (
            <div className="text-sm text-app-text-secondary">Document uploads are not available at this time.</div>
          )}
        </div>

        {/* Evidence History */}
        {evidence.length > 0 && (
          <div className="bg-app-surface border border-app-border rounded-xl p-5">
            <h2 className="text-sm font-semibold text-app-text mb-3">Evidence History</h2>
            <div className="space-y-2">
              {evidence.map((e) => (
                <div key={e.id} className="flex items-center justify-between py-2 border-b border-app-border-subtle last:border-0">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-app-text">
                        {EVIDENCE_TYPE_LABELS[e.type] || e.type}
                      </span>
                      <EvidenceStatusBadge status={e.status} />
                    </div>
                    <div className="text-xs text-app-text-muted mt-0.5">
                      Submitted {new Date(e.created_at).toLocaleDateString()}
                      {e.reviewed_at && ` · Reviewed ${new Date(e.reviewed_at).toLocaleDateString()}`}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Documents are reviewed by Pantopus admins (Admin → Business verification). */}

        {/* Legal Settings (original page content preserved) */}
        <div className="bg-app-surface border border-app-border rounded-xl p-5">
          <h2 className="text-sm font-semibold text-app-text mb-1">Legal Settings</h2>
          {legalDenied ? (
            <p className="text-sm text-app-text-secondary mb-3">You don’t have permission to see these details.</p>
          ) : (
            <p className="text-xs text-app-text-muted mb-3">The business owner and team members with permission can see these details.</p>
          )}
          <div className="space-y-3">
            <label className="block">
              <div className="text-sm font-medium text-app-text-strong mb-1">Legal Business Name</div>
              <input
                value={legalForm.legal_name}
                disabled={!legalLoaded}
                onChange={(e) => setLegalForm((f) => ({ ...f, legal_name: e.target.value }))}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
              />
            </label>
            <label className="block">
              <div className="text-sm font-medium text-app-text-strong mb-1">Tax ID (last 4)</div>
              <input
                value={legalForm.tax_id_last4}
                disabled={!legalLoaded}
                inputMode="numeric"
                onChange={(e) => setLegalForm((f) => ({ ...f, tax_id_last4: e.target.value }))}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
              />
            </label>
            <label className="block">
              <div className="text-sm font-medium text-app-text-strong mb-1">Support Email</div>
              <input
                value={legalForm.support_email}
                disabled={!legalLoaded}
                onChange={(e) => setLegalForm((f) => ({ ...f, support_email: e.target.value }))}
                className="w-full rounded-lg border border-app-border px-3 py-2 text-sm focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
              />
            </label>
            <button
              onClick={saveLegal}
              disabled={savingLegal || !legalLoaded}
              className="px-4 py-2 rounded-lg bg-violet-600 text-white text-sm font-semibold hover:bg-violet-700 disabled:opacity-50"
            >
              {savingLegal ? 'Saving...' : 'Save Legal Settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function TierRow({
  active,
  label,
  description,
  badge,
}: {
  active: boolean;
  label: string;
  description: string;
  badge: React.ReactNode;
}) {
  return (
    <div className={`flex items-start gap-3 py-2 px-3 rounded-lg ${active ? 'bg-violet-50 border border-violet-200' : ''}`}>
      <div className="mt-1">{badge}</div>
      <div>
        <div className={`text-sm font-medium ${active ? 'text-violet-800' : 'text-app-text-strong'}`}>{label}</div>
        <div className="text-xs text-app-text-secondary">{description}</div>
      </div>
    </div>
  );
}
