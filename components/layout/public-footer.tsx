'use client';

import Link from 'next/link';
import {
  AtSign,
  Facebook,
  Film,
  Globe,
  Instagram,
  Linkedin,
  MessageCircle,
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
    case 'whatsapp':
      return <MessageCircle className="h-4 w-4 shrink-0" />;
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
    <footer className="border-t border-[#E3D4B7] bg-[#F3E7CE]/75">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="space-y-4">
            <Link href={`/${previewSuffix}`} className="inline-flex items-center">
              <OrivaLogo variant="footer" />
            </Link>
            <p className="text-sm leading-relaxed text-[#5E514F]">
              {config.navigation.footerTagline}
            </p>
            {socialLinks.length > 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-xs font-semibold text-[#1E1617]">Official Channels</p>
                <div className="flex flex-wrap items-center gap-2">
                  {socialLinks.map((social) => (
                    <a
                      key={social.id}
                      href={social.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`ORIVA ${social.label} (opens in new tab)`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E3D4B7] bg-[#FFFDF8] px-2.5 py-1.5 text-xs font-medium text-[#1E1617] transition-colors hover:border-[#8A112C]/50 hover:text-[#8A112C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8A112C]"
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
            <div key={col.id} className="space-y-2.5">
              <p className="text-sm font-semibold text-[#1E1617]">{col.title}</p>
              <ul className="space-y-2 text-sm text-[#5E514F]">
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
                            className="hover:text-[#8A112C]"
                          >
                            {l.label}
                          </a>
                        ) : (
                          <Link href={`${safeHref}${previewSuffix}`} className="hover:text-[#8A112C]">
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

        <div className="mt-10 flex flex-col items-start justify-between gap-4 border-t border-[#E3D4B7] pt-6 text-xs text-[#5E514F] sm:flex-row sm:items-center">
          <p>
            © {new Date().getFullYear()} {config.navigation.copyrightText}
          </p>
          <p>Civic Operations Center · Official Member &amp; Event Registry</p>
        </div>
      </div>
    </footer>
  );
}
