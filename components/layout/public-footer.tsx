'use client';

import Link from 'next/link';
import {
  AtSign,
  Facebook,
  Film,
  Globe,
  Instagram,
  Linkedin,
  Send,
  Share2,
  Youtube,
} from 'lucide-react';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { sanitizeCmsUrl, validateSocialMediaUrl } from '@/lib/cms/website-config';
import type { SocialPlatform } from '@/lib/types';

function SocialPlatformIcon({ platform }: { platform: SocialPlatform }) {
  switch (platform) {
    case 'instagram':
      return <Instagram className="h-4 w-4 shrink-0" />;
    case 'facebook':
      return <Facebook className="h-4 w-4 shrink-0" />;
    case 'youtube':
      return <Youtube className="h-4 w-4 shrink-0" />;
    case 'linkedin':
      return <Linkedin className="h-4 w-4 shrink-0" />;
    case 'tiktok':
      return <Film className="h-4 w-4 shrink-0" />;
    case 'x':
      return <AtSign className="h-4 w-4 shrink-0" />;
    case 'telegram':
      return <Send className="h-4 w-4 shrink-0" />;
    case 'website':
      return <Globe className="h-4 w-4 shrink-0" />;
    default:
      return <Share2 className="h-4 w-4 shrink-0" />;
  }
}

export function PublicFooter() {
  const { config, isPreview } = useWebsiteConfig();
  const previewSuffix = isPreview ? '?preview=draft' : '';
  const columns = (config.navigation.footerColumns || []).slice(0, 3);
  const socialLinks = (config.navigation.socialLinks || [])
    .filter((item) => item.visible !== false)
    .map((item) => {
      const check = validateSocialMediaUrl(item.url);
      return check.valid ? { ...item, url: check.url } : null;
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  return (
    <footer className="border-t border-[#DDD4C6] bg-[#EEE7DD]/80">
      <div className="mx-auto max-w-7xl px-6 py-14">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="space-y-4">
            <Link href={`/${previewSuffix}`} className="inline-flex items-center">
              <OrivaLogo variant="footer" />
            </Link>
            <p className="text-sm leading-relaxed text-[#665E59] max-w-xs">
              {config.navigation.footerTagline}
            </p>
            {socialLinks.length > 0 && (
              <div className="space-y-2.5 pt-1">
                <p className="text-xs font-semibold text-[#282321]">Official Channels</p>
                <div className="flex flex-wrap items-center gap-2">
                  {socialLinks.map((social) => (
                    <a
                      key={social.id}
                      href={social.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`ORIVA ${social.label} (opens in new tab)`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DDD4C6] bg-[#FFFCF7] px-3 py-1.5 text-xs font-medium text-[#282321] shadow-[0_1px_2px_rgba(40,35,33,0.03)] hover:border-[#571C2C]/40 hover:text-[#571C2C] hover:shadow-xs"
                    >
                      <SocialPlatformIcon platform={social.platform} />
                      <span>{social.label}</span>
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>

          {columns.map((col) => (
            <div key={col.id} className="space-y-3">
              <p className="text-sm font-semibold text-[#282321]">{col.title}</p>
              <ul className="space-y-2.5 text-sm text-[#665E59]">
                {(col.links || [])
                  .filter((l) => l.visible !== false)
                  .map((l) => {
                    const safeHref = sanitizeCmsUrl(l.href, '/');
                    const isExt = safeHref.startsWith('http://') || safeHref.startsWith('https://');
                    return (
                      <li key={l.id}>
                        {isExt ? (
                          <a
                            href={safeHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="oriva-link-underline hover:text-[#571C2C]"
                          >
                            {l.label}
                          </a>
                        ) : (
                          <Link
                            href={`${safeHref}${previewSuffix}`}
                            className="oriva-link-underline hover:text-[#571C2C]"
                          >
                            {l.label}
                          </Link>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-4 border-t border-[#DDD4C6] pt-6 text-xs text-[#665E59] sm:flex-row sm:items-center">
          <p>
            © {new Date().getFullYear()} {config.navigation.copyrightText}
          </p>
          <p>Official Member &amp; Event Registry</p>
        </div>
      </div>
    </footer>
  );
}
