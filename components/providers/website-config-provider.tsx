'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useAuth } from '@/components/providers/auth-provider';
import { useOrivaRealtime } from '@/hooks/use-oriva-realtime';
import { DEFAULT_WEBSITE_CONFIG, mergeWebsiteConfig } from '@/lib/cms/website-config';
import type { SiteCmsPageRecord, WebsiteConfig } from '@/lib/types';

interface WebsiteConfigContextValue {
  config: WebsiteConfig;
  pages: SiteCmsPageRecord[];
  isPreview: boolean;
  versionNumber: number;
  loading: boolean;
  refreshWebsiteConfig: () => Promise<void>;
}

const WebsiteConfigContext = createContext<WebsiteConfigContextValue>({
  config: DEFAULT_WEBSITE_CONFIG,
  pages: [],
  isPreview: false,
  versionNumber: 1,
  loading: false,
  refreshWebsiteConfig: async () => {},
});

export function WebsiteConfigProvider({ children }: { children: React.ReactNode }) {
  const { authFetch, firebaseUser } = useAuth();
  const [config, setConfig] = useState<WebsiteConfig>(DEFAULT_WEBSITE_CONFIG);
  const [pages, setPages] = useState<SiteCmsPageRecord[]>([]);
  const [isPreview, setIsPreview] = useState(false);
  const [versionNumber, setVersionNumber] = useState(1);
  const [loading, setLoading] = useState(true);

  const isEmailVerified = Boolean(firebaseUser?.emailVerified);

  const loadWebsite = useCallback(async () => {
    try {
      const wantsDraft =
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('preview') === 'draft';
      const url = wantsDraft ? '/api/public/website?preview=draft' : '/api/public/website';

      const res =
        wantsDraft && isEmailVerified
          ? await authFetch(url)
          : await fetch(url, { cache: 'no-store' });

      if (res.ok) {
        const data = await res.json();
        setConfig(mergeWebsiteConfig(data.config));
        setPages(Array.isArray(data.pages) ? data.pages : []);
        setIsPreview(Boolean(data.isPreview));
        setVersionNumber(Number(data.versionNumber || 1));
      }
    } catch {
      // Retain clean fallback defaults if offline or migrating
    } finally {
      setLoading(false);
    }
  }, [authFetch, isEmailVerified]);

  useEffect(() => {
    void Promise.resolve().then(() => loadWebsite());
  }, [loadWebsite]);

  useOrivaRealtime(
    ['site_cms_state', 'site_cms_pages'],
    () => {
      void loadWebsite();
    },
    true
  );

  return (
    <WebsiteConfigContext.Provider
      value={{
        config,
        pages,
        isPreview,
        versionNumber,
        loading,
        refreshWebsiteConfig: loadWebsite,
      }}
    >
      {children}
    </WebsiteConfigContext.Provider>
  );
}

export function useWebsiteConfig() {
  return useContext(WebsiteConfigContext);
}
