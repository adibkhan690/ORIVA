'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Trash2, Upload } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import type { Department, DocumentCategory, DocumentVisibility, OrgDocument } from '@/lib/types';

export default function AdminDocumentsPage() {
  const { authFetch, firebaseUser } = useAuth();
  const [docs, setDocs] = useState<OrgDocument[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<DocumentCategory>('policy');
  const [visibility, setVisibility] = useState<DocumentVisibility>('members');
  const [departmentId, setDepartmentId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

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
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadDocs());
    }
  }, [firebaseUser, loadDocs]);

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Select a file to upload.');
      return;
    }
    setError('');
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
          category,
          departmentId: departmentId || null,
          visibility,
          filePath: upData.path,
          fileName: upData.fileName,
          fileSizeBytes: upData.fileSizeBytes,
          mimeType: upData.mimeType,
        }),
      });
      const metaData = await metaRes.json();
      if (!metaRes.ok) throw new Error(metaData.error || 'Failed to save document metadata.');

      setTitle('');
      setDescription('');
      setFile(null);
      await loadDocs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id: string) => {
    await authFetch(`/api/admin/documents?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await loadDocs();
  };

  return (
    <WorkspaceShell title="Document Management" breadcrumb="ORIVA / Admin / Documents">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        <form
          onSubmit={handleUpload}
          className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4 lg:col-span-5"
        >
          <h2 className="font-display text-base font-semibold text-[#1B1615]">
            Publish Knowledge Base Document
          </h2>
          {error && (
            <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
              {error}
            </div>
          )}
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Document title"
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
          />
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief description..."
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
          />
          <div className="grid grid-cols-2 gap-3">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as DocumentCategory)}
              className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
            >
              <option value="policy">Policy</option>
              <option value="guideline">Guideline</option>
              <option value="resource">Resource</option>
              <option value="template">Template</option>
              <option value="report">Report</option>
            </select>
            <select
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as DocumentVisibility)}
              className="rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
            >
              <option value="members">All Members</option>
              <option value="department">Department Only</option>
              <option value="admin">Admins Only</option>
              <option value="public">Public</option>
            </select>
          </div>
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="w-full rounded-lg border border-[#E5DDD0] bg-[#FAF7F2] px-3 py-2 text-sm"
          >
            <option value="">Organization-wide (no specific department)</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
          <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-[#E5DDD0] bg-[#FAF7F2] px-3.5 py-2.5 text-xs text-[#5C514E]">
            <Upload className="h-4 w-4 text-[#6B1D2F]" />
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
            className="w-full rounded-lg bg-[#6B1D2F] py-2.5 text-sm font-medium text-[#FAF7F2]"
          >
            {uploading ? 'Uploading...' : 'Publish Document'}
          </button>
        </form>

        <section className="rounded-xl border border-[#E5DDD0] bg-white p-6 space-y-4 lg:col-span-7">
          <h2 className="font-display text-base font-semibold text-[#1B1615]">
            Published Documents ({docs.length})
          </h2>
          {docs.length === 0 ? (
            <p className="text-sm text-[#5C514E]">No organizational documents uploaded yet.</p>
          ) : (
            <div className="divide-y divide-[#E5DDD0]">
              {docs.map((doc) => (
                <div key={doc.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#1B1615]">{doc.title}</p>
                    <p className="text-xs text-[#5C514E] capitalize">
                      {doc.category} · {doc.visibility} · {doc.file_name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDelete(doc.id)}
                    aria-label={`Delete ${doc.title}`}
                    className="rounded p-1.5 text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </WorkspaceShell>
  );
}
