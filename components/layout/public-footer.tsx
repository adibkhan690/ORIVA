'use client';

import Link from 'next/link';
import { useWebsiteConfig } from '@/components/providers/website-config-provider';
import { OrivaLogo } from '@/components/ui/oriva-logo';
import { sanitizeCmsUrl } from '@/lib/cms/website-config';

export function PublicFooter() {
  const { config, isPreview } = useWebsiteConfig();
  const previewSuffix = isPreview ? '?preview=draft' : '';
  const columns = (config.navigation.footerColumns || []).slice(0, 3);

  return (
    <footer className="border-t border-[#E3D4B7] bg-[#F3E7CE]/75">
      <div className="mx-auto max-w-7xl px-6 py-12">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="space-y-3">
            <Link href={`/${previewSuffix}`} className="inline-flex items-center">
              <OrivaLogo variant="footer" />
            </Link>
            <p className="text-sm leading-relaxed text-[#5E514F]">
              {config.navigation.footerTagline}
            </p>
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
