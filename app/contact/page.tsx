'use client';

import React, { useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { PublicHeader } from '@/components/layout/public-header';
import { PublicFooter } from '@/components/layout/public-footer';

export default function ContactPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [category, setCategory] = useState<
    'general' | 'membership' | 'ticketing' | 'payment' | 'technical' | 'governance'
  >('general');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [ticketCode, setTicketCode] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/support', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requesterName: name,
          requesterEmail: email,
          category,
          subject,
          description,
          priority: 'normal',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not submit inquiry.');
      } else {
        setTicketCode(data.request?.ticket_code || 'Submitted');
        setName('');
        setEmail('');
        setSubject('');
        setDescription('');
      }
    } catch {
      setError('Network error while submitting support request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF1DF]">
      <PublicHeader />
      <main className="flex-1 mx-auto w-full max-w-4xl px-6 py-14">
        <div className="space-y-3">
          <p className="text-sm font-medium text-[#D05D48]">Contact &amp; Support Desk</p>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#1E1617]">
            Reach ORIVA Operations
          </h1>
          <p className="text-base text-[#5E514F]">
            Submit an organizational inquiry, ticketing payment question, or technical report. Every request receives a tracked reference code.
          </p>
        </div>

        <div className="mt-10 rounded-xl border border-[#E3D4B7] bg-[#FFFDF8] p-6 sm:p-8">
          {ticketCode ? (
            <div className="space-y-4 py-6">
              <div className="flex items-center gap-2 text-[#166534]">
                <CheckCircle2 className="h-5 w-5" />
                <p className="font-display text-lg font-semibold">Support Request Recorded</p>
              </div>
              <p className="text-sm text-[#5E514F]">
                Your inquiry has been logged in the ORIVA support queue with reference{' '}
                <span className="font-mono font-semibold text-[#1E1617]">{ticketCode}</span>.
              </p>
              <button
                type="button"
                onClick={() => setTicketCode('')}
                className="rounded-lg bg-[#8A112C] px-4 py-2 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21]"
              >
                Submit Another Inquiry
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div className="rounded-lg border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="contact-name" className="block text-sm font-medium text-[#1E1617]">
                    Full Name
                  </label>
                  <input
                    id="contact-name"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your full name"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="contact-email" className="block text-sm font-medium text-[#1E1617]">
                    Email Address
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label htmlFor="contact-category" className="block text-sm font-medium text-[#1E1617]">
                    Category
                  </label>
                  <select
                    id="contact-category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as typeof category)}
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                  >
                    <option value="general">General Inquiry</option>
                    <option value="membership">Membership Application</option>
                    <option value="ticketing">Event Ticketing</option>
                    <option value="payment">Manual Payment Verification</option>
                    <option value="governance">Governance &amp; Partnerships</option>
                    <option value="technical">Technical Issue</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="contact-subject" className="block text-sm font-medium text-[#1E1617]">
                    Subject
                  </label>
                  <input
                    id="contact-subject"
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Brief summary of your request"
                    className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="contact-desc" className="block text-sm font-medium text-[#1E1617]">
                  Details
                </label>
                <textarea
                  id="contact-desc"
                  rows={5}
                  required
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Include order numbers, dates, or relevant details..."
                  className="w-full rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] px-3.5 py-2.5 text-sm focus:border-[#8A112C] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="rounded-lg bg-[#8A112C] px-6 py-2.5 text-sm font-medium text-[#FAF1DF] hover:bg-[#680C21] disabled:opacity-60"
              >
                {submitting ? 'Submitting...' : 'Submit Support Request'}
              </button>
            </form>
          )}
        </div>
      </main>
      <PublicFooter />
    </div>
  );
}
