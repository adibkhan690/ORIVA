import React from 'react';
import Image from 'next/image';

const LOGO_SRC = '/assets/aistudio/file_00000000cedc81f4b51e260d6bd8f8c6_b3198000.png';

type OrivaLogoVariant = 'header' | 'sidebar' | 'footer' | 'auth' | 'crest' | 'card-dark';

const MARK_SIZE: Record<OrivaLogoVariant, string> = {
  header: 'h-9 w-[54px]',
  sidebar: 'h-8 w-12',
  footer: 'h-10 w-[60px]',
  auth: 'h-14 w-[84px]',
  crest: 'h-20 w-[120px]',
  'card-dark': 'h-10 w-[60px]',
};

export function OrivaLogo({
  variant = 'header',
  showWordmark = true,
  priority = false,
  className = '',
}: {
  variant?: OrivaLogoVariant;
  showWordmark?: boolean;
  priority?: boolean;
  className?: string;
}) {
  const isDarkSurface = variant === 'card-dark';

  const emblem = (
    <span
      className={`relative block shrink-0 overflow-hidden aspect-[3/2] ${MARK_SIZE[variant]}`}
      aria-hidden={showWordmark ? true : undefined}
    >
      <Image
        src={LOGO_SRC}
        alt={showWordmark ? '' : 'ORIVA Official Emblem'}
        width={1254}
        height={1254}
        priority={priority}
        referrerPolicy="no-referrer"
        className={`pointer-events-none absolute max-w-none select-none ${
          isDarkSurface ? '' : 'mix-blend-multiply'
        }`}
        style={{
          width: '123.43%',
          height: '184.96%',
          left: '-13.78%',
          top: '-44.54%',
        }}
      />
    </span>
  );

  if (isDarkSurface) {
    return (
      <span className={`inline-flex items-center gap-3 whitespace-nowrap shrink-0 ${className}`}>
        <span className="inline-flex items-center justify-center rounded-lg border border-[#D29F58]/60 bg-[#FAF1DF] px-2 py-1 shadow-xs">
          {emblem}
        </span>
        {showWordmark && (
          <span className="font-display text-lg font-bold tracking-tight text-[#FAF1DF]">
            ORIVA
          </span>
        )}
      </span>
    );
  }

  return (
    <span className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 ${className}`}>
      {emblem}
      {showWordmark && (
        <span
          className={`font-display font-bold tracking-tight text-[#8A112C] ${
            variant === 'header'
              ? 'text-xl'
              : variant === 'auth' || variant === 'crest'
                ? 'text-2xl'
                : 'text-lg'
          }`}
        >
          ORIVA
        </span>
      )}
    </span>
  );
}
