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
        dark: '#1E1617',
        light: '#FAF1DF',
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
        className="flex items-center justify-center rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] text-xs text-[#5E514F]"
      >
        Generating QR...
      </div>
    );
  }

  return (
    <div className="inline-flex flex-col items-center gap-2">
      <div className="overflow-hidden rounded-lg border border-[#E3D4B7] bg-[#FAF1DF] p-2">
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
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[#8A112C] hover:underline"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Download QR</span>
        </a>
      )}
    </div>
  );
}
