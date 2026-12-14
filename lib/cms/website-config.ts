import { z } from 'zod';
import type {
  SiteCmsPageRecord,
  SiteCmsSectionBlock,
  SocialPlatform,
  WebsiteConfig,
  WebsiteSocialLink,
} from '@/lib/types';

export const SOCIAL_PLATFORM_OPTIONS: { value: SocialPlatform; label: string }[] = [
  { value: 'instagram', label: 'Instagram' },
  { value: 'facebook', label: 'Facebook' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'tiktok', label: 'TikTok' },
  { value: 'linkedin', label: 'LinkedIn' },
  { value: 'x', label: 'X (Twitter)' },
  { value: 'whatsapp', label: 'WhatsApp' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'website', label: 'Official Website' },
  { value: 'other', label: 'Other' },
];

export const DEFAULT_SOCIAL_LINKS: WebsiteSocialLink[] = [
  {
    id: 'social-instagram-oriva',
    platform: 'instagram',
    label: 'Instagram',
    url: 'https://www.instagram.com/_orivaofficial.com_/',
    visible: true,
  },
];

export const DEFAULT_WEBSITE_CONFIG: WebsiteConfig = {
  announcementBanner: {
    enabled: false,
    text: '2026 ORIVA Membership Applications are open across all four core departments.',
    linkLabel: 'Apply Now',
    linkHref: '/membership',
    tone: 'burgundy',
  },
  hero: {
    kicker: 'Organizational Operating Platform',
    headline: 'Structured governance, membership, and live event operations in one place.',
    subheadline:
      'ORIVA coordinates application-based membership, four operational departments, manual-verified event ticketing, digital member credentials, and institutional records without scattered spreadsheets.',
    primaryCtaLabel: 'Apply for Membership',
    primaryCtaHref: '/membership',
    secondaryCtaLabel: 'Explore Upcoming Events',
    secondaryCtaHref: '/events',
    heroImageUrl: '/images/hero-oriva.jpg',
    heroImageAlt: 'ORIVA Civic Leadership Pavilion',
  },
  stats: [
    {
      id: 'stat-depts',
      label: 'Official Departments',
      value: '04',
      detail: 'R&D, HR & Admin, Sponsors, Marketing',
    },
    {
      id: 'stat-pillars',
      label: 'Official Modules',
      value: '06',
      detail: 'Command, ID, Events, Knowledge, Analytics, Support',
    },
    {
      id: 'stat-ticketing',
      label: 'Check-In & ID Standard',
      value: 'QR Verified',
      detail: 'Receipt-backed financial approval & scannable passes',
    },
  ],
  pillars: {
    kicker: 'Architecture',
    heading: 'Six Core Organizational Modules',
    items: [
      {
        id: 'p1',
        number: '01',
        title: 'Organizational Command Centre',
        description:
          'Role-aware workspaces, circulars, tasks, attendance sessions, and governance queues.',
        visible: true,
      },
      {
        id: 'p2',
        number: '02',
        title: 'Digital ORIVA ID',
        description:
          'Verifiable member credentials with QR verification, standing lifecycle, and department placement.',
        visible: true,
      },
      {
        id: 'p3',
        number: '03',
        title: 'Event Operations Centre',
        description:
          'Public registration, guest ticketing, manual receipt verification, and live door QR check-ins.',
        visible: true,
      },
      {
        id: 'p4',
        number: '04',
        title: 'ORIVA Knowledge Base',
        description:
          'Department-scoped documents, official policies, templates, and acknowledgement tracking.',
        visible: true,
      },
      {
        id: 'p5',
        number: '05',
        title: 'Organizational Performance Analytics',
        description:
          'Departmental membership counts, completion velocity, contribution impact, and credit standing.',
        visible: true,
      },
      {
        id: 'p6',
        number: '06',
        title: 'Support & Issue Reporting',
        description:
          'Structured member and guest support queues routed to responsible administrative staff.',
        visible: true,
      },
    ],
  },
  ctaSection: {
    enabled: true,
    heading: 'Ready to join ORIVA or attend our next forum?',
    body: 'Apply through a structured department circular or register directly as an event guest with verifiable manual ticketing.',
    primaryLabel: 'Start Membership Application',
    primaryHref: '/membership',
    secondaryLabel: 'Contact ORIVA Team',
    secondaryHref: '/contact',
  },
  navigation: {
    brandTitle: 'ORIVA',
    brandImageUrl: '/images/oriva-crest.png',
    primaryActionLabel: 'Sign In',
    primaryActionHref: '/login',
    headerLinks: [
      { id: 'nav-about', label: 'About', href: '/about', visible: true, openInNewTab: false },
      {
        id: 'nav-departments',
        label: 'Departments',
        href: '/departments',
        visible: true,
        openInNewTab: false,
      },
      { id: 'nav-events', label: 'Events', href: '/events', visible: true, openInNewTab: false },
      {
        id: 'nav-membership',
        label: 'Membership',
        href: '/membership',
        visible: true,
        openInNewTab: false,
      },
      { id: 'nav-contact', label: 'Contact', href: '/contact', visible: true, openInNewTab: false },
    ],
    footerColumns: [
      {
        id: 'footer-org',
        title: 'Organization',
        links: [
          { id: 'fl-about', label: 'About ORIVA', href: '/about', visible: true },
          { id: 'fl-depts', label: 'Official Departments', href: '/departments', visible: true },
          { id: 'fl-mem', label: 'Apply for Membership', href: '/membership', visible: true },
          { id: 'fl-contact', label: 'Contact & Support', href: '/contact', visible: true },
        ],
      },
      {
        id: 'footer-events',
        title: 'Events & Verification',
        links: [
          { id: 'fl-events', label: 'Upcoming Events', href: '/events', visible: true },
          { id: 'fl-lookup', label: 'Find My Tickets', href: '/tickets/lookup', visible: true },
          {
            id: 'fl-verify',
            label: 'Verify Member ID / Ticket',
            href: '/verify/lookup',
            visible: true,
          },
        ],
      },
      {
        id: 'footer-legal',
        title: 'Governance & Legal',
        links: [
          { id: 'fl-privacy', label: 'Privacy Policy', href: '/privacy', visible: true },
          { id: 'fl-terms', label: 'Terms and Conditions', href: '/terms', visible: true },
          { id: 'fl-login', label: 'Member Sign In', href: '/login', visible: true },
        ],
      },
    ],
    socialLinks: DEFAULT_SOCIAL_LINKS,
    footerTagline:
      'Organizational operating platform for structured membership governance, departmental execution, and verified event operations.',
    copyrightText: 'ORIVA. All organizational records verified.',
  },
  theme: {
    preset: 'oriva_burgundy',
    surfaceTone: 'cream_warm',
    accentTone: 'burgundy_classic',
    headerStyle: 'sticky_clean',
    cardBorderStyle: 'hairline',
    density: 'editorial',
    showStatsBand: true,
    showModulesSection: true,
    showEventsSection: true,
    showDepartmentsSection: true,
  },
  pageOverrides: {
    about: {
      kicker: 'About ORIVA',
      title: 'Built for accountable institutional operations.',
      intro:
        'ORIVA replaces fragmented spreadsheets, ad-hoc ticketing forms, and unverified member lists with a unified governance platform. Every membership decision, manual payment verification, ticket issuance, and departmental task is tracked in an auditable single source of truth.',
      highlights: [
        {
          id: 'ab-1',
          title: 'Accountable Governance',
          body: 'Every administrative action, membership decision, and financial receipt verification is recorded with verifiable attribution.',
        },
        {
          id: 'ab-2',
          title: 'Structured Departments',
          body: 'Members collaborate inside Research and Development, HR and Administration, Sponsors and Partnerships, and Marketing and Promotion.',
        },
        {
          id: 'ab-3',
          title: 'Verifiable Credentials',
          body: 'Approved active members hold a Digital ORIVA ID integrated with attendance tracking and event operations.',
        },
      ],
    },
    departments: {
      kicker: 'Organizational Units',
      title: 'Official ORIVA Departments',
      intro:
        'ORIVA operates through four chartered departments. Approved members are assigned to a primary department with dedicated task tracking, documentation, and leadership oversight.',
    },
    events: {
      kicker: 'Assemblies, Symposia & Forums',
      title: 'ORIVA Events',
      intro:
        'Register for published ORIVA assemblies as a guest or active member. Verified manual payments issue instant scannable QR tickets.',
    },
    membership: {
      kicker: 'Application-Based Membership',
      title: 'Join ORIVA through a transparent, verified application workflow.',
      intro:
        'Membership in ORIVA is reviewed by authorized administrators to maintain organizational integrity. Track your status in real time from draft to approval.',
    },
    contact: {
      kicker: 'Contact & Support Desk',
      title: 'Reach ORIVA Operations',
      intro:
        'Submit an organizational inquiry, ticketing payment question, or technical report. Every request receives a tracked reference code.',
      officialEmail: 'contact@oriva.org',
      officeHours: 'Sunday – Thursday, 10:00 AM – 6:00 PM',
      locationNote: 'ORIVA Central Secretariat',
    },
  },
};

const BLOCKED_INTERNAL_PREFIXES = ['/admin', '/dashboard', '/api'];

export function sanitizeCmsUrl(
  raw: string | undefined | null,
  fallback = '/',
  options: { allowBlank?: boolean } = {}
): string {
  const cleaned = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();

  if (!cleaned) {
    return options.allowBlank ? '' : fallback;
  }

  const lower = cleaned.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('//')
  ) {
    return fallback;
  }

  if (cleaned.startsWith('/')) {
    const pathLower = cleaned.split(/[?#]/)[0].toLowerCase();
    for (const prefix of BLOCKED_INTERNAL_PREFIXES) {
      if (pathLower === prefix || pathLower.startsWith(`${prefix}/`)) {
        return fallback;
      }
    }
    return cleaned;
  }

  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return cleaned;
  }

  return fallback;
}

export function sanitizeMediaUrl(raw: string | undefined | null, fallback = ''): string {
  const cleaned = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
  if (!cleaned) return fallback;
  const lower = cleaned.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('file:') ||
    lower.startsWith('//')
  ) {
    return fallback;
  }
  if (cleaned.startsWith('/') || lower.startsWith('https://') || lower.startsWith('http://')) {
    return cleaned;
  }
  return fallback;
}

const VALID_SOCIAL_PLATFORMS = new Set<SocialPlatform>([
  'instagram',
  'facebook',
  'youtube',
  'tiktok',
  'linkedin',
  'x',
  'whatsapp',
  'telegram',
  'website',
  'other',
]);

export function validateSocialMediaUrl(raw: string | undefined | null): {
  valid: boolean;
  url: string;
  error?: string;
} {
  const cleaned = String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();

  if (!cleaned) {
    return { valid: false, url: '', error: 'Enter a valid HTTPS URL (starting with https://).' };
  }

  if (!cleaned.toLowerCase().startsWith('https://')) {
    return {
      valid: false,
      url: cleaned,
      error: 'Social media links must begin with https:// (secure external URL).',
    };
  }

  if (/\s/.test(cleaned)) {
    return { valid: false, url: cleaned, error: 'URL cannot contain spaces.' };
  }

  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'https:' || !parsed.hostname || !parsed.hostname.includes('.')) {
      return { valid: false, url: cleaned, error: 'Enter a valid full domain after https://.' };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return { valid: false, url: cleaned, error: 'Enter a valid https:// social media URL.' };
  }
}

export function sanitizeSocialLinks(rawLinks: unknown): WebsiteSocialLink[] {
  if (!Array.isArray(rawLinks)) {
    return DEFAULT_SOCIAL_LINKS;
  }
  const seenUrls = new Set<string>();
  const result: WebsiteSocialLink[] = [];

  for (let idx = 0; idx < rawLinks.length && result.length < 16; idx++) {
    const raw = rawLinks[idx];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Partial<WebsiteSocialLink>;
    const check = validateSocialMediaUrl(item.url);
    if (!check.valid) continue;

    const normalizedUrlKey = check.url.replace(/\/+$/, '').toLowerCase();
    if (seenUrls.has(normalizedUrlKey)) continue;
    seenUrls.add(normalizedUrlKey);

    const platform: SocialPlatform = VALID_SOCIAL_PLATFORMS.has(item.platform as SocialPlatform)
      ? (item.platform as SocialPlatform)
      : 'other';

    const platformLabel =
      SOCIAL_PLATFORM_OPTIONS.find((p) => p.value === platform)?.label || 'Social';

    result.push({
      id: String(item.id || `social-${idx}`).slice(0, 60),
      platform,
      label: String(item.label || platformLabel).trim().slice(0, 48) || platformLabel,
      url: check.url,
      visible: item.visible !== false,
    });
  }

  return result;
}

export function isNextImageSafeUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('/') && !url.startsWith('//')) return true;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname.endsWith('.supabase.co');
  } catch {
    return false;
  }
}

export const cmsSectionBlockSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum(['hero_banner', 'rich_text', 'feature_list', 'image_callout', 'cta_band', 'faq_list']),
  title: z.string().max(180),
  body: z.string().max(4000),
  imageUrl: z.string().max(600).optional().default(''),
  imageAlt: z.string().max(240).optional().default(''),
  ctaLabel: z.string().max(80).optional().default(''),
  ctaHref: z.string().max(300).optional().default(''),
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        title: z.string().max(160),
        detail: z.string().max(1200),
      })
    )
    .max(20)
    .optional(),
  visible: z.boolean().default(true),
});

export function sanitizeSectionBlocks(rawBlocks: unknown): SiteCmsSectionBlock[] {
  if (!Array.isArray(rawBlocks)) return [];
  const clean: SiteCmsSectionBlock[] = [];
  for (const item of rawBlocks) {
    const parsed = cmsSectionBlockSchema.safeParse(item);
    if (!parsed.success) continue;
    const block = parsed.data;
    clean.push({
      ...block,
      imageUrl: sanitizeMediaUrl(block.imageUrl, ''),
      ctaHref: sanitizeCmsUrl(block.ctaHref, '/', { allowBlank: true }),
    });
  }
  return clean;
}

export function mergeWebsiteConfig(partial: unknown): WebsiteConfig {
  const src = partial && typeof partial === 'object' ? (partial as Partial<WebsiteConfig>) : {};
  const d = DEFAULT_WEBSITE_CONFIG;

  const navSrc = src.navigation || d.navigation;
  const themeSrc = src.theme || d.theme;
  const pageSrc = src.pageOverrides || d.pageOverrides;

  return {
    announcementBanner: {
      enabled: Boolean(src.announcementBanner?.enabled ?? d.announcementBanner.enabled),
      text: String(src.announcementBanner?.text ?? d.announcementBanner.text).slice(0, 260),
      linkLabel: String(src.announcementBanner?.linkLabel ?? d.announcementBanner.linkLabel).slice(0, 60),
      linkHref: sanitizeCmsUrl(
        src.announcementBanner?.linkHref ?? d.announcementBanner.linkHref,
        '/membership'
      ),
      tone:
        src.announcementBanner?.tone === 'terracotta' || src.announcementBanner?.tone === 'plum'
          ? src.announcementBanner.tone
          : 'burgundy',
    },
    hero: {
      kicker: String(src.hero?.kicker ?? d.hero.kicker).slice(0, 120),
      headline: String(src.hero?.headline ?? d.hero.headline).slice(0, 240),
      subheadline: String(src.hero?.subheadline ?? d.hero.subheadline).slice(0, 600),
      primaryCtaLabel: String(src.hero?.primaryCtaLabel ?? d.hero.primaryCtaLabel).slice(0, 60),
      primaryCtaHref: sanitizeCmsUrl(
        src.hero?.primaryCtaHref ?? d.hero.primaryCtaHref,
        '/membership'
      ),
      secondaryCtaLabel: String(src.hero?.secondaryCtaLabel ?? d.hero.secondaryCtaLabel).slice(0, 60),
      secondaryCtaHref: sanitizeCmsUrl(
        src.hero?.secondaryCtaHref ?? d.hero.secondaryCtaHref,
        '/events'
      ),
      heroImageUrl: sanitizeMediaUrl(
        src.hero?.heroImageUrl ?? d.hero.heroImageUrl,
        '/images/hero-oriva.jpg'
      ),
      heroImageAlt: String(src.hero?.heroImageAlt ?? d.hero.heroImageAlt).slice(0, 200),
    },
    stats: Array.isArray(src.stats)
      ? src.stats.slice(0, 6).map((s, idx) => ({
          id: String(s.id || `stat-${idx}`).slice(0, 60),
          label: String(s.label || 'Metric').slice(0, 80),
          value: String(s.value || '0').slice(0, 40),
          detail: String(s.detail || '').slice(0, 140),
        }))
      : d.stats,
    pillars: {
      kicker: String(src.pillars?.kicker ?? d.pillars.kicker).slice(0, 80),
      heading: String(src.pillars?.heading ?? d.pillars.heading).slice(0, 160),
      items: Array.isArray(src.pillars?.items)
        ? src.pillars.items.slice(0, 12).map((item, idx) => ({
            id: String(item.id || `p-${idx}`).slice(0, 60),
            number: String(item.number || `0${idx + 1}`).slice(0, 10),
            title: String(item.title || '').slice(0, 120),
            description: String(item.description || '').slice(0, 400),
            visible: item.visible !== false,
          }))
        : d.pillars.items,
    },
    ctaSection: {
      enabled: src.ctaSection?.enabled ?? d.ctaSection.enabled,
      heading: String(src.ctaSection?.heading ?? d.ctaSection.heading).slice(0, 180),
      body: String(src.ctaSection?.body ?? d.ctaSection.body).slice(0, 500),
      primaryLabel: String(src.ctaSection?.primaryLabel ?? d.ctaSection.primaryLabel).slice(0, 60),
      primaryHref: sanitizeCmsUrl(
        src.ctaSection?.primaryHref ?? d.ctaSection.primaryHref,
        '/membership'
      ),
      secondaryLabel: String(
        src.ctaSection?.secondaryLabel ?? d.ctaSection.secondaryLabel
      ).slice(0, 60),
      secondaryHref: sanitizeCmsUrl(
        src.ctaSection?.secondaryHref ?? d.ctaSection.secondaryHref,
        '/contact'
      ),
    },
    navigation: {
      brandTitle: String(navSrc.brandTitle ?? d.navigation.brandTitle).slice(0, 60),
      brandImageUrl: sanitizeMediaUrl(
        navSrc.brandImageUrl ?? d.navigation.brandImageUrl,
        '/images/oriva-crest.png'
      ),
      primaryActionLabel: String(
        navSrc.primaryActionLabel ?? d.navigation.primaryActionLabel
      ).slice(0, 40),
      primaryActionHref: sanitizeCmsUrl(
        navSrc.primaryActionHref ?? d.navigation.primaryActionHref,
        '/login'
      ),
      headerLinks: Array.isArray(navSrc.headerLinks)
        ? navSrc.headerLinks.slice(0, 10).map((link, idx) => ({
            id: String(link.id || `nav-${idx}`).slice(0, 60),
            label: String(link.label || 'Page').slice(0, 40),
            href: sanitizeCmsUrl(link.href, '/'),
            visible: link.visible !== false,
            openInNewTab: Boolean(link.openInNewTab),
          }))
        : d.navigation.headerLinks,
      footerColumns: Array.isArray(navSrc.footerColumns)
        ? navSrc.footerColumns.slice(0, 4).map((col, idx) => ({
            id: String(col.id || `col-${idx}`).slice(0, 60),
            title: String(col.title || 'Links').slice(0, 60),
            links: Array.isArray(col.links)
              ? col.links.slice(0, 8).map((l, lIdx) => ({
                  id: String(l.id || `fl-${idx}-${lIdx}`).slice(0, 60),
                  label: String(l.label || 'Link').slice(0, 60),
                  href: sanitizeCmsUrl(l.href, '/'),
                  visible: l.visible !== false,
                }))
              : [],
          }))
        : d.navigation.footerColumns,
      socialLinks:
        navSrc.socialLinks !== undefined
          ? sanitizeSocialLinks(navSrc.socialLinks)
          : d.navigation.socialLinks,
      footerTagline: String(navSrc.footerTagline ?? d.navigation.footerTagline).slice(0, 320),
      copyrightText: String(navSrc.copyrightText ?? d.navigation.copyrightText).slice(0, 200),
    },
    theme: {
      preset:
        themeSrc.preset === 'editorial_slate' || themeSrc.preset === 'forest_heritage'
          ? themeSrc.preset
          : 'oriva_burgundy',
      surfaceTone:
        themeSrc.surfaceTone === 'alabaster' || themeSrc.surfaceTone === 'parchment'
          ? themeSrc.surfaceTone
          : 'cream_warm',
      accentTone:
        themeSrc.accentTone === 'terracotta_warm' || themeSrc.accentTone === 'plum_deep'
          ? themeSrc.accentTone
          : 'burgundy_classic',
      headerStyle: themeSrc.headerStyle === 'static_clean' ? 'static_clean' : 'sticky_clean',
      cardBorderStyle: themeSrc.cardBorderStyle === 'elevated' ? 'elevated' : 'hairline',
      density: themeSrc.density === 'compact' ? 'compact' : 'editorial',
      showStatsBand: themeSrc.showStatsBand !== false,
      showModulesSection: themeSrc.showModulesSection !== false,
      showEventsSection: themeSrc.showEventsSection !== false,
      showDepartmentsSection: themeSrc.showDepartmentsSection !== false,
    },
    pageOverrides: {
      about: {
        kicker: String(pageSrc.about?.kicker ?? d.pageOverrides.about.kicker).slice(0, 80),
        title: String(pageSrc.about?.title ?? d.pageOverrides.about.title).slice(0, 180),
        intro: String(pageSrc.about?.intro ?? d.pageOverrides.about.intro).slice(0, 800),
        highlights: Array.isArray(pageSrc.about?.highlights)
          ? pageSrc.about.highlights.slice(0, 8).map((h, idx) => ({
              id: String(h.id || `ab-${idx}`).slice(0, 60),
              title: String(h.title || '').slice(0, 120),
              body: String(h.body || '').slice(0, 500),
            }))
          : d.pageOverrides.about.highlights,
      },
      departments: {
        kicker: String(pageSrc.departments?.kicker ?? d.pageOverrides.departments.kicker).slice(0, 80),
        title: String(pageSrc.departments?.title ?? d.pageOverrides.departments.title).slice(0, 180),
        intro: String(pageSrc.departments?.intro ?? d.pageOverrides.departments.intro).slice(0, 800),
      },
      events: {
        kicker: String(pageSrc.events?.kicker ?? d.pageOverrides.events.kicker).slice(0, 80),
        title: String(pageSrc.events?.title ?? d.pageOverrides.events.title).slice(0, 180),
        intro: String(pageSrc.events?.intro ?? d.pageOverrides.events.intro).slice(0, 800),
      },
      membership: {
        kicker: String(pageSrc.membership?.kicker ?? d.pageOverrides.membership.kicker).slice(0, 80),
        title: String(pageSrc.membership?.title ?? d.pageOverrides.membership.title).slice(0, 180),
        intro: String(pageSrc.membership?.intro ?? d.pageOverrides.membership.intro).slice(0, 800),
      },
      contact: {
        kicker: String(pageSrc.contact?.kicker ?? d.pageOverrides.contact.kicker).slice(0, 80),
        title: String(pageSrc.contact?.title ?? d.pageOverrides.contact.title).slice(0, 180),
        intro: String(pageSrc.contact?.intro ?? d.pageOverrides.contact.intro).slice(0, 800),
        officialEmail: String(
          pageSrc.contact?.officialEmail ?? d.pageOverrides.contact.officialEmail
        ).slice(0, 140),
        officeHours: String(pageSrc.contact?.officeHours ?? d.pageOverrides.contact.officeHours).slice(
          0,
          160
        ),
        locationNote: String(
          pageSrc.contact?.locationNote ?? d.pageOverrides.contact.locationNote
        ).slice(0, 180),
      },
    },
  };
}

export function findReferencedMediaUrls(
  config: WebsiteConfig,
  pages: SiteCmsPageRecord[]
): string[] {
  const urls = new Set<string>();
  if (config.hero?.heroImageUrl) urls.add(config.hero.heroImageUrl);
  if (config.navigation?.brandImageUrl) urls.add(config.navigation.brandImageUrl);

  for (const page of pages || []) {
    for (const block of [...(page.sections || []), ...(page.draft_sections || [])]) {
      if (block.imageUrl) urls.add(block.imageUrl);
    }
  }
  return Array.from(urls);
}

export function getWebsiteThemeTokens(theme: WebsiteConfig['theme']) {
  const canvasClass =
    theme.surfaceTone === 'alabaster'
      ? 'bg-[#FCFBF8]'
      : theme.surfaceTone === 'parchment'
        ? 'bg-[#F5EBD4]'
        : 'bg-[#FAF1DF]';

  const surfaceClass =
    theme.surfaceTone === 'alabaster'
      ? 'bg-white'
      : theme.surfaceTone === 'parchment'
        ? 'bg-[#FAF2E1]'
        : 'bg-[#FFFDF8]';

  const cardShadowClass =
    theme.cardBorderStyle === 'elevated'
      ? 'border border-[#E3D4B7] shadow-sm'
      : 'border border-[#E3D4B7]';

  const accentBgClass =
    theme.accentTone === 'terracotta_warm'
      ? 'bg-[#B84733] hover:bg-[#993625]'
      : theme.accentTone === 'plum_deep'
        ? 'bg-[#633056] hover:bg-[#4D2443]'
        : 'bg-[#8A112C] hover:bg-[#680C21]';

  const accentTextClass =
    theme.accentTone === 'terracotta_warm'
      ? 'text-[#B84733]'
      : theme.accentTone === 'plum_deep'
        ? 'text-[#633056]'
        : 'text-[#8A112C]';

  const sectionPyClass = theme.density === 'compact' ? 'py-10 lg:py-12' : 'py-14 lg:py-16';

  return {
    canvasClass,
    surfaceClass,
    cardShadowClass,
    accentBgClass,
    accentTextClass,
    sectionPyClass,
  };
}
