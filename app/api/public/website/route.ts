import { NextRequest, NextResponse } from 'next/server';
import { loadUserGovernanceData } from '@/lib/auth/server-auth';
import {
  DEFAULT_WEBSITE_CONFIG,
  mergeWebsiteConfig,
  sanitizeSectionBlocks,
} from '@/lib/cms/website-config';
import { isSupabaseServerConfigured } from '@/lib/env';
import { verifyFirebaseIdToken } from '@/lib/firebase/server-verify';
import { hasEffectivePermission } from '@/lib/permissions';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import type { SiteCmsPageRecord } from '@/lib/types';

export async function GET(req: NextRequest) {
  const wantsDraft = req.nextUrl.searchParams.get('preview') === 'draft';
  const slugFilter = (req.nextUrl.searchParams.get('slug') || '').trim().toLowerCase();

  if (!isSupabaseServerConfigured()) {
    return NextResponse.json({
      env: 'published',
      isPreview: false,
      versionNumber: 1,
      config: DEFAULT_WEBSITE_CONFIG,
      pages: [],
      migrationPending: true,
    });
  }

  let authorizedDraftPreview = false;
  if (wantsDraft) {
    const authHeader = req.headers.get('authorization') || '';
    if (authHeader.startsWith('Bearer ')) {
      try {
        const fbUser = await verifyFirebaseIdToken(authHeader.slice(7).trim());
        if (fbUser.emailVerified) {
          const gov = await loadUserGovernanceData(fbUser.uid);
          if (
            !gov.isDeletedTombstoned &&
            gov.profile?.account_status !== 'suspended' &&
            gov.accountState.restrictionStatus === 'normal' &&
            (gov.role === 'super_admin' ||
              hasEffectivePermission(gov.role, gov.effectivePermissions, 'website.view') ||
              hasEffectivePermission(gov.role, gov.effectivePermissions, 'website.edit'))
          ) {
            authorizedDraftPreview = true;
          }
        }
      } catch {
        authorizedDraftPreview = false;
      }
    }
  }

  const targetEnv = authorizedDraftPreview ? 'draft' : 'published';

  try {
    const supabase = getSupabaseAdminClient();
    const [{ data: stateRow, error: stateErr }, { data: pagesRaw, error: pagesErr }] =
      await Promise.all([
        supabase
          .from('site_cms_state')
          .select('env, config, version_number, updated_at')
          .eq('env', targetEnv)
          .maybeSingle(),
        supabase.from('site_cms_pages').select('*').order('nav_order', { ascending: true }),
      ]);

    if (stateErr?.code === '42P01' || pagesErr?.code === '42P01') {
      return NextResponse.json({
        env: 'published',
        isPreview: false,
        versionNumber: 1,
        config: DEFAULT_WEBSITE_CONFIG,
        pages: [],
        migrationPending: true,
      });
    }

    const config = mergeWebsiteConfig(stateRow?.config);
    const pages = ((pagesRaw || []) as SiteCmsPageRecord[])
      .filter((p) => {
        if (slugFilter && p.slug !== slugFilter) return false;
        if (authorizedDraftPreview) return p.status !== 'archived';
        return p.status === 'published';
      })
      .map((p) => {
        const activeBlocks =
          authorizedDraftPreview && Array.isArray(p.draft_sections) && p.draft_sections.length > 0
            ? p.draft_sections
            : p.sections;
        return {
          ...p,
          sections: sanitizeSectionBlocks(activeBlocks),
          draft_sections: sanitizeSectionBlocks(p.draft_sections),
        };
      });

    return NextResponse.json({
      env: targetEnv,
      isPreview: authorizedDraftPreview,
      versionNumber: stateRow?.version_number || 1,
      updatedAt: stateRow?.updated_at || null,
      config,
      pages,
      migrationPending: false,
    });
  } catch {
    return NextResponse.json({
      env: 'published',
      isPreview: false,
      versionNumber: 1,
      config: DEFAULT_WEBSITE_CONFIG,
      pages: [],
      migrationPending: false,
    });
  }
}
