'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, Trash2, Upload, Users } from 'lucide-react';
import { AccessDeniedPanel, WorkspaceShell } from '@/components/layout/workspace-shell';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { AutoResizeTextarea } from '@/components/ui/auto-resize-textarea';
import { ScopedCategorySelect } from '@/components/ui/scoped-category-select';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { validateScopedCategoryInput } from '@/lib/validation/scoped-category';
import type { Department, DocumentCategory, DocumentVisibility, OrgDocument } from '@/lib/types';

const DOC_CATEGORY_OPTIONS: { value: DocumentCategory; label: string }[] = [
  { value: 'policy', label: 'Policy' },
  { value: 'guideline', label: 'Guideline' },
  { value: 'sop', label: 'SOP / Procedure' },
  { value: 'training', label: 'Training Material' },
  { value: 'event_doc', label: 'Event Documentation' },
  { value: 'resource', label: 'Resource' },
  { value: 'template', label: 'Template' },
  { value: 'report', label: 'Report' },
  { value: 'announcement', label: 'Announcement Doc' },
];

interface ComplianceInfo {
  document: { id: string; title: string; version_number: number };
  acknowledgedCount: number;
  targetCount: number;
  acknowledged: { user_id: string; acknowledged_at: string; profile?: { full_name: string; email: string } | null }[];
  pendingUsers: { user_id: string; member_code: string; full_name: string; email: string }[];
}

export default function AdminDocumentsPage() {
  const { authFetch, firebaseUser, hasPermission, loading: authLoading } = useAuth();
  const notify = useNotify();

  const [docs, setDocs] = useState<OrgDocument[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('policy');
  const [useCustomCategory, setUseCustomCategory] = useState(false);
  const [customCategory, setCustomCategory] = useState('');
  const [visibility, setVisibility] = useState<DocumentVisibility>('members');
  const [departmentId, setDepartmentId] = useState('');
  const [requiresAck, setRequiresAck] = useState(false);
  const [ackDeadline, setAckDeadline] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<OrgDocument | null>(null);

  // Version publish modal & compliance panel
  const [versionTarget, setVersionTarget] = useState<OrgDocument | null>(null);
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [versionDesc, setVersionDesc] = useState('');
  const [versionRequireAck, setVersionRequireAck] = useState(true);
  const [versionDeadline, setVersionDeadline] = useState('');
  const [publishingVersion, setPublishingVersion] = useState(false);
  const [compliance, setCompliance] = useState<ComplianceInfo | null>(null);

  const canManageDocs = hasPermission('knowledge.create') || hasPermission('knowledge.edit');

  const loadDocs = useCallback(async () => {
    const [docRes, pubRes] = await Promise.all([
      authFetch('/api/admin/documents'),
      fetch('/api/public/overview'),
    ]);
    if (docRes.ok) {
      const d = await docRes.json();
      setDocs(d.documents || []);
    }
    if (pubRes.ok) {
      const p = await pubRes.json();
      setDepartments(p.departments || []);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified && canManageDocs) {
      void Promise.resolve().then(() => loadDocs());
    }
  }, [firebaseUser, canManageDocs, loadDocs]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      notify.warning('Select a file', 'Choose a PDF, DOCX, TXT, or image to publish.');
      return;
    }
    if (useCustomCategory) {
      const catCheck = validateScopedCategoryInput({
        customCategory,
        presetLabels: DOC_CATEGORY_OPTIONS.map((c) => c.label),
        required: true,
      });
      if (!catCheck.valid) {
        notify.warning('Invalid category', catCheck.error || 'Enter a valid scoped category.');
        return;
      }
    }
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('bucket', 'org-documents');
      fd.append('file', file);
      const upRes = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
      const upData = await upRes.json();
      if (!upRes.ok) throw new Error(upData.error || 'Upload failed.');

      const metaRes = await authFetch('/api/admin/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description,
          category: useCustomCategory ? 'resource' : category,
          customCategory: useCustomCategory ? customCategory.trim() : null,
          departmentId: departmentId || null,
          visibility,
          filePath: upData.path,
          fileName: upData.fileName,
          fileSizeBytes: upData.fileSizeBytes,
          mimeType: upData.mimeType,
          requiresAcknowledgement: requiresAck,
          acknowledgementDeadline: ackDeadline || null,
        }),
      });
      const metaData = await metaRes.json();
      if (!metaRes.ok) throw new Error(metaData.error || 'Failed to save document metadata.');

      notify.success('Document published', `${title} (v1) is now available in the Knowledge Base.`);
      setTitle('');
      setDescription('');
      setUseCustomCategory(false);
      setCustomCategory('');
      setRequiresAck(false);
      setAckDeadline('');
      setFile(null);
      await loadDocs();
    } catch (err) {
      notify.error('Upload failed', err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handlePublishNewVersion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionTarget) return;
    setPublishingVersion(true);
    try {
      let filePayload: Record<string, unknown> = {};
      if (versionFile) {
        const fd = new FormData();
        fd.append('bucket', 'org-documents');
        fd.append('file', versionFile);
        const upRes = await authFetch('/api/storage/upload', { method: 'POST', body: fd });
        const upData = await upRes.json();
        if (!upRes.ok) throw new Error(upData.error || 'New file upload failed.');
        filePayload = {
          filePath: upData.path,
          fileName: upData.fileName,
          fileSizeBytes: upData.fileSizeBytes,
          mimeType: upData.mimeType,
        };
      }

      const res = await authFetch('/api/admin/documents', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: versionTarget.id,
          description: versionDesc || versionTarget.description,
          requiresAcknowledgement: versionRequireAck,
          acknowledgementDeadline: versionDeadline || null,
          ...filePayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Version update failed.');

      notify.success(
        'New version published',
        `${versionTarget.title} updated to v${data.document?.version_number || ''} and members notified.`
      );
      setVersionTarget(null);
      setVersionFile(null);
      await loadDocs();
    } catch (err) {
      notify.error('Update failed', err instanceof Error ? err.message : 'Failed to publish version.');
    } finally {
      setPublishingVersion(false);
    }
  };

  const viewCompliance = async (docId: string) => {
    const res = await authFetch(`/api/documents/acknowledge?documentId=${encodeURIComponent(docId)}`);
    if (res.ok) {
      const data = await res.json();
      setCompliance(data);
    } else {
      notify.error('Compliance error', 'Could not load acknowledgement compliance.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const res = await authFetch(`/api/admin/documents?id=${encodeURIComponent(deleteTarget.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      notify.success('Document deleted', `${deleteTarget.title} was removed.`);
      setDeleteTarget(null);
      await loadDocs();
    } else {
      notify.error('Delete failed', 'Could not delete document.');
    }
  };

  return (
    <WorkspaceShell title="Document & Policy Governance" breadcrumb="ORIVA / Admin / Documents">
      {!authLoading && !canManageDocs ? (
        <AccessDeniedPanel message="Knowledge base publishing requires authorized document management permissions." />
      ) : (
        <div className="space-y-8">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            <form
              onSubmit={handleUpload}
              className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-5"
            >
              <h2 className="font-display text-base font-semibold text-[#1E1617]">
                Publish Knowledge Base Document
              </h2>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E1617]">Document Title *</label>
                <input
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., ORIVA Code of Conduct 2026"
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium text-[#1E1617]">
                  Summary or Changelog Notes
                </label>
                <AutoResizeTextarea
                  minRows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Summarize document scope, revision notes, or required actions..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <ScopedCategorySelect
                  label="Category"
                  options={DOC_CATEGORY_OPTIONS}
                  selectedPreset={category}
                  customCategory={customCategory}
                  useCustom={useCustomCategory}
                  canAddNew={canManageDocs}
                  onSelectPreset={(val) => setCategory((val || 'policy') as DocumentCategory)}
                  onToggleCustom={setUseCustomCategory}
                  onCustomChange={setCustomCategory}
                  emptyOptionLabel="Select document category..."
                  placeholder="e.g., Annual Audit Annex"
                />
                <div>
                  <label className="block text-xs font-medium text-[#1E1617] mb-1">
                    Access Visibility
                  </label>
                  <select
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as DocumentVisibility)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm focus:border-[#8A112C] focus:outline-none"
                  >
                    <option value="members">All Members</option>
                    <option value="department">Department Only</option>
                    <option value="admin">Admins Only</option>
                    <option value="public">Public</option>
                  </select>
                </div>
              </div>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
              >
                <option value="">Organization-wide (no specific department)</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              <div className="space-y-2 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-3 text-xs">
                <label className="flex items-center gap-2 font-medium text-[#1E1617]">
                  <input
                    type="checkbox"
                    checked={requiresAck}
                    onChange={(e) => setRequiresAck(e.target.checked)}
                    className="accent-[#8A112C]"
                  />
                  <span>Require Member Policy Acknowledgement</span>
                </label>
                {requiresAck && (
                  <div className="pt-1">
                    <label className="block text-[11px] text-[#5E514F] mb-1">
                      Acknowledgement Deadline (Optional)
                    </label>
                    <input
                      type="date"
                      value={ackDeadline}
                      onChange={(e) => setAckDeadline(e.target.value)}
                      className="w-full rounded border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 text-xs"
                    />
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-xs text-[#5E514F]">
                <Upload className="h-4 w-4 text-[#8A112C]" />
                <span className="truncate">{file ? file.name : 'Select PDF, DOCX, TXT, or Image'}</span>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,image/jpeg,image/png"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </label>
              <button
                type="submit"
                disabled={uploading}
                className="w-full rounded-lg bg-[#8A112C] py-2.5 text-sm font-medium text-[#FAF1DF] disabled:opacity-60"
              >
                {uploading ? 'Uploading...' : 'Publish Document'}
              </button>
            </form>

            <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4 lg:col-span-7">
              <h2 className="font-display text-base font-semibold text-[#1E1617]">
                Published Documents ({docs.length})
              </h2>
              {docs.length === 0 ? (
                <p className="text-sm text-[#5E514F]">No organizational documents uploaded yet.</p>
              ) : (
                <div className="divide-y divide-[#E3D4B7]">
                  {docs.map((doc) => (
                    <div key={doc.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-medium text-[#1E1617]">{doc.title}</p>
                          <span className="font-mono text-xs font-semibold text-[#8A112C]">
                            v{doc.version_number || 1}
                          </span>
                          {doc.requires_acknowledgement && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#D05D48]">
                              <CheckCircle2 className="h-3 w-3" />
                              Ack Required
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#5E514F] capitalize">
                          {doc.custom_category || doc.category.replace('_', ' ')} · {doc.visibility} · {doc.file_name}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {doc.requires_acknowledgement && (
                          <button
                            type="button"
                            onClick={() => viewCompliance(doc.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1 text-xs font-medium text-[#1E1617]"
                          >
                            <Users className="h-3.5 w-3.5" />
                            <span>Compliance</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setVersionTarget(doc);
                            setVersionDesc(doc.description || '');
                            setVersionRequireAck(Boolean(doc.requires_acknowledgement));
                            setVersionDeadline(
                              doc.acknowledgement_deadline
                                ? doc.acknowledgement_deadline.slice(0, 10)
                                : ''
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1 text-xs font-medium text-[#8A112C]"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>New Version</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(doc)}
                          aria-label={`Delete ${doc.title}`}
                          className="rounded p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Publish New Version Form */}
          {versionTarget && (
            <form
              onSubmit={handlePublishNewVersion}
              className="rounded-xl border border-[#8A112C]/40 bg-[#FFFDF8] p-6 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-[#1E1617]">
                  Publish New Version of &ldquo;{versionTarget.title}&rdquo; (Current: v
                  {versionTarget.version_number || 1} → v{(versionTarget.version_number || 1) + 1})
                </h3>
                <button
                  type="button"
                  onClick={() => setVersionTarget(null)}
                  className="text-xs text-[#5E514F] hover:underline"
                >
                  Close
                </button>
              </div>
              <AutoResizeTextarea
                minRows={2}
                value={versionDesc}
                onChange={(e) => setVersionDesc(e.target.value)}
                placeholder="Version changelog notes..."
                className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-xs focus:border-[#8A112C] focus:outline-none"
              />
              <div className="flex flex-wrap items-center gap-4 text-xs">
                <label className="flex items-center gap-2 font-medium text-[#1E1617]">
                  <input
                    type="checkbox"
                    checked={versionRequireAck}
                    onChange={(e) => setVersionRequireAck(e.target.checked)}
                    className="accent-[#8A112C]"
                  />
                  <span>Require fresh member acknowledgement for new version</span>
                </label>
                <input
                  type="date"
                  value={versionDeadline}
                  onChange={(e) => setVersionDeadline(e.target.value)}
                  className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-xs text-[#5E514F]">
                <Upload className="h-3.5 w-3.5 text-[#8A112C]" />
                <span>
                  {versionFile ? versionFile.name : 'Replace file (optional — leave blank to keep current file)'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,image/jpeg,image/png"
                  className="hidden"
                  onChange={(e) => setVersionFile(e.target.files?.[0] || null)}
                />
              </label>
              <button
                type="submit"
                disabled={publishingVersion}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF]"
              >
                {publishingVersion ? 'Publishing...' : 'Publish New Version & Notify Members'}
              </button>
            </form>
          )}

          {/* Compliance Breakdown */}
          {compliance && (
            <section className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-semibold text-[#1E1617]">
                    Acknowledgement Compliance: {compliance.document.title} (v
                    {compliance.document.version_number})
                  </h3>
                  <p className="text-xs text-[#5E514F]">
                    {compliance.acknowledgedCount} of {compliance.targetCount} active member(s) acknowledged
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCompliance(null)}
                  className="text-xs text-[#5E514F] hover:underline"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 text-xs">
                <div className="space-y-2">
                  <p className="font-semibold text-[#166534]">
                    Acknowledged ({compliance.acknowledged.length})
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {compliance.acknowledged.map((a) => (
                      <div key={a.user_id} className="rounded bg-[#FAF1DF] px-3 py-1.5 flex justify-between">
                        <span>{a.profile?.full_name || a.user_id}</span>
                        <span className="font-mono text-[#5E514F]">
                          {new Date(a.acknowledged_at).toLocaleDateString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="font-semibold text-[#B91C1C]">
                    Pending ({compliance.pendingUsers.length})
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-1">
                    {compliance.pendingUsers.map((u) => (
                      <div key={u.user_id} className="rounded bg-[#FAF1DF] px-3 py-1.5 flex justify-between">
                        <span>{u.full_name}</span>
                        <span className="font-mono text-[#5E514F]">{u.member_code}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {deleteTarget && (
        <ConfirmDialog
          open={Boolean(deleteTarget)}
          title={`Delete Document: ${deleteTarget.title}`}
          description="Permanently delete this Knowledge Base file from ORIVA storage?"
          confirmLabel="Delete Document"
          variant="danger"
          onConfirm={handleDelete}
          onClose={() => setDeleteTarget(null)}
        />
      )}
    </WorkspaceShell>
  );
}
