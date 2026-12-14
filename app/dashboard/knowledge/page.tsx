'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookOpen, CheckCircle2, Download, Search } from 'lucide-react';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { OrivaAssistantPanel } from '@/components/ai/oriva-assistant-panel';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import type { OrgDocument } from '@/lib/types';

interface MyAckItem {
  document_id: string;
  document_version: number;
  acknowledged_at: string;
}

export default function KnowledgeBasePage() {
  const { authFetch, firebaseUser } = useAuth();
  const notify = useNotify();

  const [docs, setDocs] = useState<OrgDocument[]>([]);
  const [myAcks, setMyAcks] = useState<MyAckItem[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(true);
  const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const loadDocs = useCallback(async () => {
    try {
      const res = await authFetch('/api/admin/documents');
      const data = await res.json();
      if (res.ok) {
        setDocs(data.documents || []);
        setMyAcks(data.myAcknowledgements || []);
      } else {
        setError(data.error || 'Could not load Knowledge Base.');
      }
    } finally {
      setLoading(false);
    }
  }, [authFetch]);

  useEffect(() => {
    if (firebaseUser?.emailVerified) {
      void Promise.resolve().then(() => loadDocs());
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

  const handleAcknowledge = async (doc: OrgDocument) => {
    setAcknowledgingId(doc.id);
    try {
      const res = await authFetch('/api/documents/acknowledge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentId: doc.id }),
      });
      if (res.ok) {
        notify.success(
          'Policy acknowledged',
          `Confirmed ${doc.title} (v${doc.version_number || 1}).`
        );
        await loadDocs();
      } else {
        notify.error('Acknowledgement failed', 'Unable to record acknowledgement.');
      }
    } finally {
      setAcknowledgingId(null);
    }
  };

  return (
    <WorkspaceShell title="ORIVA Knowledge Base" breadcrumb="ORIVA / Workspace / Knowledge Base">
      <div className="space-y-6">
        <OrivaAssistantPanel module="knowledge" />
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-4 sm:grid-cols-12">
          <div className="relative sm:col-span-8">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#5E514F]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search policies, SOPs, training materials, templates, and reports..."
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
              <option value="sop">SOPs / Procedures</option>
              <option value="training">Training Materials</option>
              <option value="event_doc">Event Documentation</option>
              <option value="resource">Resources</option>
              <option value="template">Templates</option>
              <option value="report">Reports</option>
              <option value="announcement">Announcements</option>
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
            {filtered.map((doc) => {
              const ver = Number(doc.version_number || 1);
              const ackRecord = myAcks.find(
                (a) => a.document_id === doc.id && a.document_version === ver
              );

              return (
                <div
                  key={doc.id}
                  className="flex flex-wrap items-center justify-between gap-4 p-5 hover:bg-[#FAF1DF]/60"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#5E514F]">
                      <span className="capitalize font-medium text-[#D05D48]">
                        {doc.custom_category || doc.category.replace('_', ' ')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono font-semibold text-[#8A112C]">v{ver}</span>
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
                      {doc.acknowledgement_deadline
                        ? ` · Ack due ${new Date(doc.acknowledgement_deadline).toLocaleDateString()}`
                        : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {doc.requires_acknowledgement &&
                      (ackRecord ? (
                        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#166534]/30 bg-[#FAF1DF] px-3 py-1.5 text-xs font-medium text-[#166534]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Acknowledged v{ver}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={acknowledgingId === doc.id}
                          onClick={() => handleAcknowledge(doc)}
                          className="rounded-lg bg-[#8A112C] px-3.5 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                        >
                          {acknowledgingId === doc.id
                            ? 'Confirming...'
                            : `Acknowledge v${ver}`}
                        </button>
                      ))}

                    <button
                      type="button"
                      onClick={() => handleDownload(doc)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2 text-xs font-medium text-[#1E1617] hover:bg-[#F3E7CE]"
                    >
                      <Download className="h-3.5 w-3.5 text-[#8A112C]" />
                      <span>Download</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </WorkspaceShell>
  );
}
