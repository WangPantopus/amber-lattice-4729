'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, FileText, Image as ImageIcon, ShieldCheck, Award, BookOpen, Receipt, FolderOpen, Share2, Trash2 } from 'lucide-react';
import * as api from '@pantopus/api';
import { getAuthToken } from '@pantopus/api';
import { confirmStore } from '@/components/ui/confirm-store';
import { toast } from '@/components/ui/toast-store';
import VisibilityChip from '@/components/home/VisibilityChip';
import ScopedShareModal from '@/components/home/share/ScopedShareModal';

const FOLDER_ICONS: Record<string, typeof FileText> = {
  lease: FileText, insurance: ShieldCheck, warranty: Award,
  manual: BookOpen, receipt: Receipt, photo: ImageIcon, other: FolderOpen,
};

function formatSize(bytes?: number) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function DocsContent() {
  const router = useRouter();
  const { id: homeId } = useParams<{ id: string }>();

  const [docs, setDocs] = useState<any[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const [sharing, setSharing] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  // A failed read is shown as unavailable with a retry, never as an empty list.
  const [loadError, setLoadError] = useState<string | null>(null);
  // A 403 is the viewer's permission, not a failed read: no retry can change it.
  const [loadDenied, setLoadDenied] = useState(false);

  useEffect(() => { if (!getAuthToken()) router.push('/login'); }, [router]);

  const fetchDocs = useCallback(async () => {
    if (!homeId) return;
    try {
      const res = await api.homeProfile.getHomeDocuments(homeId);
      if (!Array.isArray(res?.documents) || res.documents.some((row) =>
        !row || typeof row !== 'object' || Array.isArray(row))) {
        throw new Error('Invalid documents response');
      }
      setLoadError(null);
      setLoadDenied(false);
      setDocs(res.documents);
      setCanManage(res.permissions?.includes('docs.manage') === true);
      setCanShare(res.permissions?.includes('home.edit') === true);
    } catch (err: unknown) {
      if ((err as { statusCode?: number } | null)?.statusCode === 403) { setLoadDenied(true); setLoadError('You don’t have permission to view this household’s documents.'); return; }
      setLoadDenied(false);
      setLoadError('Current documents could not be loaded. Retry to check current information.'); toast.error('Failed to load documents'); }
  }, [homeId]);

  useEffect(() => { setLoading(true); fetchDocs().finally(() => setLoading(false)); }, [fetchDocs]);

  const handleDelete = useCallback(async (docId: string, title: string) => {
    const yes = await confirmStore.open({ title: 'Delete Document', description: `Remove "${title}"?`, confirmLabel: 'Delete', variant: 'destructive' });
    if (!yes) return;
    try {
      await api.homeProfile.deleteHomeDocument(homeId, docId);
      setDocs((prev) => prev.filter((d) => d.id !== docId));
      toast.success('Document removed');
    } catch (err: any) { toast.error(err?.message || 'Could not remove the document. Try again.'); }
  }, [homeId]);

  // Group by the document category returned by the shared API.
  const grouped = docs.reduce<Record<string, any[]>>((acc, doc) => {
    const folder = doc.doc_type || 'other';
    (acc[folder] = acc[folder] || []).push(doc);
    return acc;
  }, {});

  if (loading) return <div className="flex items-center justify-center min-h-[50vh]"><div className="animate-spin h-8 w-8 border-2 border-emerald-600 border-t-transparent rounded-full" /></div>;

  return (
    <div className="max-w-3xl mx-auto px-4 py-6">
      <div className="flex items-center gap-3 mb-6">
        <button onClick={() => router.back()} aria-label="Back" className="p-1.5 hover:bg-app-hover rounded-lg transition"><ArrowLeft className="w-5 h-5 text-app-text" /></button>
        <h1 className="text-xl font-bold text-app-text">Documents</h1>
      </div>
      <ScopedShareModal open={Boolean(sharing)} onClose={() => setSharing(null)} homeId={homeId} resourceType="HomeDocument"
        resourceId={String(sharing?.id ?? '')} resourceLabel={sharing?.title || sharing?.filename || 'Document'} />

      {loadError ? (
        <div className="text-center py-16">
          <p className="text-sm text-app-text-secondary">{loadError}</p>
          {!loadDenied && (<button type="button" onClick={() => { setLoading(true); fetchDocs().finally(() => setLoading(false)); }} className="mt-3 px-4 py-2 border border-app-border rounded-lg text-sm font-medium text-app-text-strong hover:bg-app-hover transition">Retry</button>)}
        </div>
      ) : docs.length === 0 ? (
        <div className="text-center py-16">
          <FileText className="w-10 h-10 mx-auto text-app-text-muted mb-3" />
          <p className="text-sm text-app-text-secondary">No documents uploaded</p>
          <p className="text-xs text-app-text-muted mt-1">Documents added in the Pantopus app on your phone show up here</p>
        </div>
      ) : (
        <div className="space-y-6">
          {Object.entries(grouped).map(([folder, folderDocs]) => {
            const Icon = FOLDER_ICONS[folder] || FolderOpen;
            return (
              <div key={folder}>
                <div className="flex items-center gap-2 mb-3">
                  <Icon className="w-4 h-4 text-app-text-secondary" />
                  <h2 className="text-sm font-bold text-app-text-strong flex-1">{(folder.charAt(0).toUpperCase() + folder.slice(1)).replace(/_/g, ' ')}</h2>
                  <span className="text-xs text-app-text-muted bg-app-surface-sunken px-2 py-0.5 rounded-full">{folderDocs.length}</span>
                </div>
                <div className="space-y-1.5">
                  {folderDocs.map((doc: any) => {
                    const DocIcon = doc.mime_type?.startsWith('image/') ? ImageIcon : FileText;
                    return (
                      <div key={doc.id} className="flex items-center gap-3 bg-app-surface border border-app-border rounded-lg p-3">
                        <div className="w-9 h-9 rounded-lg bg-emerald-100 flex items-center justify-center flex-shrink-0">
                          <DocIcon className="w-4 h-4 text-emerald-600" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-app-text truncate">{doc.title || doc.filename || 'Untitled'}</p>
                          <div className="flex flex-wrap items-center gap-2 mt-0.5">
                            {doc.visibility && <VisibilityChip visibility={doc.visibility} />}
                            {doc.size_bytes > 0 && <span className="text-[11px] text-app-text-muted">{formatSize(doc.size_bytes)}</span>}
                            {doc.created_at && <span className="text-[11px] text-app-text-muted">{new Date(doc.created_at).toLocaleDateString()}</span>}
                          </div>
                        </div>
                        {/* A stored file is served only by its authorized content route, as a download (`attachment`). Build the
                            path from this Home and document, not from a response URL, as the apps do. */}
                        {doc.content_url && (
                          <a href={`/api/homes/${encodeURIComponent(homeId)}/documents/${encodeURIComponent(doc.id)}/content`} download aria-label={`Download ${doc.title || 'document'}`} className="text-xs text-emerald-600 font-medium hover:underline flex-shrink-0">
                            Download
                          </a>
                        )}
                        {/* The server never shares a sensitive document by link. */}
                        {canShare && doc.visibility !== 'sensitive' && <button onClick={() => setSharing(doc)} title="Share by link" aria-label={`Share ${doc.title || doc.filename || 'Untitled'} by link`} className="p-1 text-app-text-muted hover:text-emerald-600 transition flex-shrink-0">
                          <Share2 className="w-4 h-4" />
                        </button>}
                        {canManage && <button onClick={() => handleDelete(doc.id, doc.title || doc.filename)} aria-label={`Delete ${doc.title || doc.filename || 'Untitled'}`} className="p-1 text-app-text-muted hover:text-red-500 transition flex-shrink-0">
                          <Trash2 className="w-4 h-4" />
                        </button>}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function DocsPage() { return <Suspense><DocsContent /></Suspense>; }
