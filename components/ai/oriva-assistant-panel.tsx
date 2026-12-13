'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CheckCircle2, Loader2, ShieldCheck, Sparkles, X } from 'lucide-react';
import { useAuth } from '@/components/providers/auth-provider';
import { useNotify } from '@/components/providers/notification-provider';
import { ROLE_LABELS } from '@/lib/types';

export type OrivaAiModuleKey =
  | 'command_centre'
  | 'digital_id'
  | 'events'
  | 'knowledge'
  | 'analytics'
  | 'support';

interface ProposedAction {
  title: string;
  description: string;
  actionType: 'navigate' | 'draft_support_ticket';
  targetHref: string;
  actionState: string;
  draftPayload?: {
    category: 'general' | 'membership' | 'ticketing' | 'payment' | 'technical' | 'governance';
    priority: 'low' | 'normal' | 'high';
    subject: string;
    description: string;
  };
}

interface AssistantResponse {
  answer: string;
  moduleSummary: string;
  highlights: string[];
  proposedAction: ProposedAction | null;
  actionState: string;
  model: string;
  latencyMs: number;
  scopedRole: string;
  scopedClassification: string;
}

const QUICK_PROMPTS: Record<OrivaAiModuleKey, string[]> = {
  command_centre: [
    'Summarize my current tasks, standing, and priority actions.',
    'Explain my Digital ORIVA ID and department permissions.',
  ],
  digital_id: [
    'Explain the 3-month post-resignation ID hold and retirement rules.',
  ],
  events: [
    'Summarize upcoming published events and my ticket order status.',
  ],
  knowledge: [
    'Summarize the authorized policies and SOPs in the Knowledge Base.',
    'Which documents am I cleared to access?',
  ],
  analytics: [
    'Summarize active member counts, task execution, and revenue reliability.',
    'Highlight operational bottlenecks or overdue tasks.',
  ],
  support: [
    'Draft a support ticket for an account or membership issue.',
    'Check the status of my open support requests.',
  ],
};

const MODULE_LABELS: Record<OrivaAiModuleKey, string> = {
  command_centre: 'Command Centre',
  digital_id: 'Digital ORIVA ID',
  events: 'Events & Ticketing',
  knowledge: 'Knowledge Base',
  analytics: 'Performance Analytics',
  support: 'Support Desk',
};

const ACTION_STATE_LABELS: Record<string, string> = {
  none: 'No Action Required',
  suggested: 'Suggested',
  drafted: 'Drafted',
  awaiting_approval: 'Awaiting Approval',
  approved: 'Approved',
  executed: 'Executed',
  failed: 'Failed',
};

export function OrivaAssistantPanel({
  module = 'command_centre',
  variant = 'embedded',
  onClose,
  onActionExecuted,
}: {
  module?: OrivaAiModuleKey;
  variant?: 'embedded' | 'drawer';
  onClose?: () => void;
  onActionExecuted?: () => void;
}) {
  const router = useRouter();
  const { authFetch, role, accountState } = useAuth();
  const notify = useNotify();

  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AssistantResponse | null>(null);
  const [executedNote, setExecutedNote] = useState('');

  const submitQuery = async (customPrompt?: string) => {
    const q = (customPrompt ?? prompt).trim();
    if (q.length < 2) return;
    setLoading(true);
    setError('');
    setExecutedNote('');
    try {
      const res = await authFetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'ask', module, prompt: q }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'ORIVA AI is currently unavailable.');
      } else {
        setResult(json);
      }
    } catch {
      setError('Connection error while contacting ORIVA AI.');
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmAction = async () => {
    if (!result?.proposedAction) return;
    setConfirming(true);
    setError('');
    try {
      const res = await authFetch('/api/ai/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'confirm_action',
          module,
          actionType: result.proposedAction.actionType,
          targetHref: result.proposedAction.targetHref,
          draftPayload: result.proposedAction.draftPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || 'Could not execute approved action.');
        return;
      }

      if (result.proposedAction.actionType === 'draft_support_ticket') {
        const code = json.createdTicket?.ticket_code || '';
        setExecutedNote(`Support ticket ${code} created and logged.`);
        setResult({
          ...result,
          actionState: 'executed',
          proposedAction: { ...result.proposedAction, actionState: 'executed' },
        });
        notify.success('Support ticket created', code ? `Reference: ${code}` : 'Submitted via ORIVA AI.');
        onActionExecuted?.();
      } else if (json.targetHref) {
        setResult({
          ...result,
          actionState: 'executed',
          proposedAction: { ...result.proposedAction, actionState: 'executed' },
        });
        if (onClose) onClose();
        router.push(json.targetHref);
      }
    } catch {
      setError('Network error while executing approved action.');
    } finally {
      setConfirming(false);
    }
  };

  const classificationLabel = (accountState?.accountClassification || 'visitor').replace(/_/g, ' ');
  const prompts = QUICK_PROMPTS[module] || QUICK_PROMPTS.command_centre;

  return (
    <div
      className={
        variant === 'drawer'
          ? 'flex h-full flex-col bg-[#FFFDF8]'
          : 'rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-5 space-y-4'
      }
    >
      <div
        className={
          variant === 'drawer'
            ? 'flex items-center justify-between border-b border-[#E3D4B7] bg-[#F3E7CE] px-5 py-4'
            : 'flex flex-wrap items-start justify-between gap-2'
        }
      >
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#8A112C]" />
            <h2 className="font-display text-base font-semibold text-[#1E1617]">
              ORIVA Assistant · {MODULE_LABELS[module]}
            </h2>
          </div>
          <p className="flex items-center gap-1.5 text-[11px] text-[#5E514F]">
            <ShieldCheck className="h-3.5 w-3.5 text-[#8A112C]" />
            <span className="capitalize">
              Scoped to {ROLE_LABELS[role]} ({classificationLabel}) · Zero cross-role leakage
            </span>
          </p>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close ORIVA Assistant"
            className="rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] p-1.5 text-[#5E514F] hover:text-[#1E1617]"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className={variant === 'drawer' ? 'flex-1 overflow-y-auto p-5 space-y-4' : 'space-y-4'}>
        <div className="flex flex-wrap gap-2">
          {prompts.map((sample) => (
            <button
              key={sample}
              type="button"
              disabled={loading}
              onClick={() => {
                setPrompt(sample);
                void submitQuery(sample);
              }}
              className="rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-2.5 py-1.5 text-left text-[11px] font-medium text-[#5E514F] hover:border-[#8A112C] hover:text-[#1E1617] disabled:opacity-60"
            >
              {sample}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuery();
          }}
          className="flex flex-col gap-2 sm:flex-row"
        >
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={`Ask ORIVA AI about ${MODULE_LABELS[module].toLowerCase()}...`}
            className="flex-1 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3 py-2 text-sm text-[#1E1617] placeholder:text-[#5E514F] focus:border-[#8A112C] focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading || prompt.trim().length < 2}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#8A112C] px-4 py-2 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            <span>{loading ? 'Analyzing...' : 'Ask ORIVA'}</span>
          </button>
        </form>

        {error && (
          <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        {result && (
          <div className="space-y-3 rounded-lg border border-[#E3D4B7] bg-[#FAF1DF]/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E3D4B7] pb-2 text-[11px] text-[#5E514F]">
              <span className="font-medium text-[#8A112C]">{result.moduleSummary}</span>
              <span className="font-mono tabular-nums">{result.latencyMs} ms</span>
            </div>

            <p className="text-sm leading-relaxed text-[#1E1617] whitespace-pre-line">{result.answer}</p>

            {result.highlights.length > 0 && (
              <ul className="space-y-1 border-t border-[#E3D4B7] pt-2.5 text-xs text-[#5E514F]">
                {result.highlights.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 bg-[#D05D48]" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}

            {result.proposedAction && (
              <div className="rounded-lg border border-[#8A112C]/30 bg-[#FFFDF8] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#1E1617]">
                    {result.proposedAction.title}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-[#633056]">
                    State: {ACTION_STATE_LABELS[result.proposedAction.actionState] || result.proposedAction.actionState}
                  </span>
                </div>
                <p className="text-xs text-[#5E514F]">{result.proposedAction.description}</p>
                {result.proposedAction.draftPayload && (
                  <div className="rounded bg-[#FAF1DF] p-2.5 text-xs text-[#1E1617] space-y-1">
                    <p className="font-medium">
                      Draft Subject: {result.proposedAction.draftPayload.subject}
                    </p>
                    <p className="text-[#5E514F]">
                      Category: {result.proposedAction.draftPayload.category} · Priority:{' '}
                      {result.proposedAction.draftPayload.priority}
                    </p>
                  </div>
                )}

                {executedNote ? (
                  <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#166534]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>{executedNote}</span>
                  </p>
                ) : (
                  <button
                    type="button"
                    disabled={confirming || result.proposedAction.actionState === 'executed'}
                    onClick={handleConfirmAction}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#8A112C] px-3.5 py-1.5 text-xs font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
                  >
                    <span>
                      {confirming
                        ? 'Executing...'
                        : result.proposedAction.actionType === 'draft_support_ticket'
                          ? 'Approve & Create Support Ticket'
                          : 'Confirm & Open Workspace Section'}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
