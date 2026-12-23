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
import { NotificationProvider } from '@/components/providers/notification-provider';
import { WebsiteConfigProvider } from '@/components/providers/website-config-provider';

const OFFICIAL_LOGO_URL = '/assets/aistudio/file_00000000cedc81f4b51e260d6bd8f8c6_b3198000.png';

export const metadata: Metadata = {
  title: 'ORIVA — Organizational Operating Platform',
  description:
    'ORIVA unites organizational governance, membership management, departmental operations, event ticketing, manual payment verification, and digital member identification.',
  icons: {
    icon: OFFICIAL_LOGO_URL,
    shortcut: OFFICIAL_LOGO_URL,
    apple: OFFICIAL_LOGO_URL,
  },
  openGraph: {
    title: 'ORIVA — Organizational Operating Platform',
    description:
      'Organizational governance, membership applications, departmental workflows, event ticketing, and digital member IDs.',
    type: 'website',
    images: [
      {
        url: OFFICIAL_LOGO_URL,
        width: 1254,
        height: 1254,
        alt: 'ORIVA Official Emblem',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ORIVA — Organizational Operating Platform',
    description:
      'Organizational governance, membership applications, departmental workflows, event ticketing, and digital member IDs.',
    images: [OFFICIAL_LOGO_URL],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body
        className="min-h-screen overflow-x-hidden bg-[var(--oriva-cream)] text-[var(--oriva-ink)] antialiased selection:bg-[var(--oriva-selection-bg)] selection:text-[var(--oriva-selection-text)]"
        suppressHydrationWarning
      >
        <NotificationProvider>
          <AuthProvider>
            <WebsiteConfigProvider>{children}</WebsiteConfigProvider>
          </AuthProvider>
        </NotificationProvider>
      </body>
    </html>
  );
}
