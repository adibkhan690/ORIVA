'use client';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Download } from 'lucide-react';

export function QrCodeView({
  value,
  size = 180,
  fileName = 'oriva-qr.png',
  showDownload = true,
}: {
  value: string;
  size?: number;
  fileName?: string;
  showDownload?: boolean;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: size * 2,
      margin: 2,
      color: {
        dark: '#282321',
        light: '#F8F4ED',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        if (active) setDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [value, size]);

  if (!dataUrl) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex items-center justify-center rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] text-xs text-[#665E59]"
      >
        Generating QR...
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-center gap-2">
      <div className="overflow-hidden rounded-lg border border-[#DDD4C6] bg-[#F8F4ED] p-2">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={dataUrl}
          alt={`QR code for ${value}`}
          width={size}
          height={size}
          className="block"
        />
      </div>
      {showDownload && (
        <a
          href={dataUrl}
          download={fileName}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#571C2C] hover:underline"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Download QR</span>
        </a>
      )}
    </div>
  );
}
