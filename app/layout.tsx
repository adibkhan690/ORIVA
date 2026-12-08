import type { Metadata } from 'next';
import '@fontsource/plus-jakarta-sans/500.css';
import '@fontsource/plus-jakarta-sans/600.css';
import '@fontsource/plus-jakarta-sans/700.css';
import '@fontsource/public-sans/400.css';
import '@fontsource/public-sans/500.css';
import '@fontsource/public-sans/600.css';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './globals.css';
import { AuthProvider } from '@/components/providers/auth-provider';

export const metadata: Metadata = {
  title: 'ORIVA — Organizational Operating Platform',
  description:
    'ORIVA unites organizational governance, membership management, departmental operations, event ticketing, manual payment verification, and digital member identification.',
  openGraph: {
    title: 'ORIVA — Organizational Operating Platform',
    description:
      'Organizational governance, membership applications, departmental workflows, event ticketing, and digital member IDs.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ORIVA — Organizational Operating Platform',
    description:
      'Organizational governance, membership applications, departmental workflows, event ticketing, and digital member IDs.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        className="min-h-screen bg-[#FAF7F2] text-[#1B1615] antialiased selection:bg-[#6B1D2F]/15 selection:text-[#6B1D2F]"
        suppressHydrationWarning
      >
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
