'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, Download, Search } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { useAuth } from '@/components/providers/auth-provider';
import type { OrgDocument } from '@/lib/types';

export default function KnowledgeBasePage() {
  const { authFetch, firebaseUser } = useAuth();
  const [docs, setDocs] = useState<OrgDocument[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDocs = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/documents');
      const data = await res.json();
      if (res.ok) {
        setDocs(data.documents || []);
      } else {
        setError(data.error || 'Could not load Knowledge Base.');
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void loadDocs();
    }
  }, [firebaseUser, loadDocs]);

  const filtered = useMemo(() => {
    return docs.filter((d) => {
      const q = search.trim().toLowerCase();
      const matchesQ =
        !q ||
        d.title.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.file_name.toLowerCase().includes(q);
      const matchesCat = category === 'all' || d.category === category;
      return matchesQ && matchesCat;
    });
  }, [docs, search, category]);

  const handleDownload = async (doc: OrgDocument) => {
    setError('');
    const res = await authFetch('/api/storage/signed-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'org-documents', path: doc.file_path }),
    });
    const data = await res.json();
    if (!res.ok || !data.signedUrl) {
      setError(data.error || 'Could not generate secure download link.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = data.signedUrl;
    anchor.download = doc.file_name;
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  return (
    <WorkspaceShell title="ORIVA Knowledge Base" breadcrumb="ORIVA / Workspace / Knowledge Base">
      <div className="space-y-6">
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:grid-cols-12">
          <div className="relative sm:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#5E514F]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search policies, guidelines, templates, and reports..."
              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] py-2 pl-9 pr-3 text-sm"
            />
          </div>
          <div className="sm:col-span-4">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm"
            >
              <option value="all">All Categories</option>
              <option value="policy">Policies</option>
              <option value="guideline">Guidelines</option>
              <option value="resource">Resources</option>
              <option value="template">Templates</option>
              <option value="report">Reports</option>
            </select>
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        {loading ? (
          <div className="h-48 animate-pulse rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]" />
        ) : filtered.length === 0 ? (
          <div className="rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-10 text-center space-y-2">
            <BookOpen className="mx-auto h-6 w-6 text-[#8A112C]" />
            <p className="font-display text-base font-semibold text-[#1E1617]">
              No documents available
            </p>
            <p className="text-sm text-[#5E514F]">
              Documents uploaded by administrators or department heads with permission for your role appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E3D4B7] rounded-xl border border-[#E3D4B7] bg-[#FFFDF8]">
            {filtered.map((doc) => (
              <div
                key={doc.id}
                className="flex flex-wrap items-center justify-between gap-4 p-5 hover:bg-[#FAF1DF]/60"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 text-xs text-[#5E514F]">
                    <span className="capitalize font-medium text-[#D05D48]">{doc.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">{doc.visibility} access</span>
                    {doc.department?.name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{doc.department.name}</span>
                      </>
                    )}
                  </div>
                  <p className="font-display text-base font-semibold text-[#1E1617]">{doc.title}</p>
                  {doc.description && <p className="text-xs text-[#5E514F]">{doc.description}</p>}
                  <p className="font-mono text-xs text-[#5E514F] tabular-nums">
                    {doc.file_name} · {Math.max(1, Math.round(doc.file_size_bytes / 1024))} KB
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleDownload(doc)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE] shrink-0"
                >
                  <Download className="h-3.5 w-3.5 text-[#8A112C]" />
                  <span>Download</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
