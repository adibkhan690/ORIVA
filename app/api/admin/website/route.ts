import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { AuthError, requireAuth, writeAuditLog } from '@/lib/auth/server-auth';
import {
  DEFAULT_WEBSITE_CONFIG,
  findReferencedMediaUrls,
  mergeWebsiteConfig,
  sanitizeSectionBlocks,
} from '@/lib/cms/website-config';
import { getSupabaseAdminClient } from '@/lib/supabase/server';
import type { SiteCmsPageRecord, WebsiteConfig } from '@/lib/types';

function canViewWebsiteCms(ctx: Awaited<ReturnType<typeof requireAuth>>) {
  return (
    ctx.role === 'super_admin' ||
    ctx.hasPermission('website.view') ||
    ctx.hasPermission('website.edit') ||
    ctx.hasPermission('website.publish')
  );
}

function canEditWebsiteCms(ctx: Awaited<ReturnType<typeof requireAuth>>) {
  return ctx.role === 'super_admin' || ctx.hasPermission('website.edit');
}

function canPublishWebsiteCms(ctx: Awaited<ReturnType<typeof requireAuth>>) {
  return ctx.role === 'super_admin' || ctx.hasPermission('website.publish');
}

function canManageWebsiteMedia(ctx: Awaited<ReturnType<typeof requireAuth>>) {
  return (
    ctx.role === 'super_admin' ||
    ctx.hasPermission('website.media') ||
    ctx.hasPermission('website.edit')
  );
}

function revalidatePublicWebsite(slugs: string[] = []) {
  const paths = ['/', '/about', '/departments', '/events', '/membership', '/contact'];
  for (const s of slugs) {
    if (s && !['about', 'departments', 'events', 'membership', 'contact'].includes(s)) {
      paths.push(`/p/${s}`);
    }
  }
  for (const p of paths) {
    try {
      revalidatePath(p);
    } catch {
      // Ignore revalidation outside Next request cache
    }
  }
}

const patchSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save_draft_config'),
    config: z.record(z.string(), z.unknown()),
  }),
  z.object({
    action: z.literal('save_page'),
    id: z.string().uuid().optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9-]+$/, 'Slug may only contain lowercase letters, numbers, and hyphens.'),
    title: z.string().trim().min(1).max(140),
    subtitle: z.string().max(260).optional().default(''),
    draft_sections: z.array(z.unknown()).optional().default([]),
    seo: z
      .object({
        metaTitle: z.string().max(120).optional(),
        metaDescription: z.string().max(260).optional(),
      })
      .optional()
      .default({}),
    status: z.enum(['draft', 'published', 'archived']).optional().default('draft'),
    show_in_nav: z.boolean().optional().default(false),
    nav_order: z.number().int().min(1).max(999).optional().default(100),
  }),
  z.object({
    action: z.literal('delete_page'),
    pageId: z.string().uuid(),
  }),
]);

const postSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('publish'),
    summary: z.string().max(240).optional().default('Published live public website update'),
  }),
  z.object({
    action: z.literal('revert'),
    versionId: z.string().uuid(),
    publishImmediately: z.boolean().optional().default(true),
  }),
  z.object({
    action: z.literal('reset_draft'),
  }),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (!canViewWebsiteCms(ctx)) {
      return NextResponse.json({ error: 'Access denied to Website Editor.' }, { status: 403 });
    }

    const supabase = getSupabaseAdminClient();
    const [statesRes, pagesRes, versionsRes, mediaRes] = await Promise.all([
      supabase.from('site_cms_state').select('*'),
      supabase.from('site_cms_pages').select('*').order('nav_order', { ascending: true }),
      supabase
        .from('site_cms_versions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(25),
      supabase
        .from('site_media_assets')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    if (statesRes.error?.code === '42P01') {
      return NextResponse.json({
        migrationPending: true,
        draftState: {
          env: 'draft',
          config: DEFAULT_WEBSITE_CONFIG,
          version_number: 1,
          updated_at: new Date().toISOString(),
        },
        publishedState: {
          env: 'published',
          config: DEFAULT_WEBSITE_CONFIG,
          version_number: 1,
          updated_at: new Date().toISOString(),
        },
        pages: [],
        versions: [],
        media: [],
      });
    }

    const states = statesRes.data || [];
    const draftRow = states.find((s) => s.env === 'draft');
    const publishedRow = states.find((s) => s.env === 'published');

    return NextResponse.json({
      migrationPending: false,
      draftState: {
        env: 'draft',
        config: mergeWebsiteConfig(draftRow?.config),
        version_number: draftRow?.version_number || 1,
        updated_by_email: draftRow?.updated_by_email || '',
        updated_at: draftRow?.updated_at || new Date().toISOString(),
      },
      publishedState: {
        env: 'published',
        config: mergeWebsiteConfig(publishedRow?.config),
        version_number: publishedRow?.version_number || 1,
        updated_by_email: publishedRow?.updated_by_email || '',
        updated_at: publishedRow?.updated_at || new Date().toISOString(),
      },
      pages: (pagesRes.data || []) as SiteCmsPageRecord[],
      versions: versionsRes.data || [],
      media: mediaRes.data || [],
      capabilities: {
        canEdit: canEditWebsiteCms(ctx),
        canPublish: canPublishWebsiteCms(ctx),
        canManageMedia: canManageWebsiteMedia(ctx),
      },
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to load website CMS.' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (!canEditWebsiteCms(ctx)) {
      return NextResponse.json(
        { error: 'Permission website.edit or Super Admin required to edit website drafts.' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid website editor payload.' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'save_draft_config') {
      const merged = mergeWebsiteConfig(payload.config);
      const { data: existingDraft } = await supabase
        .from('site_cms_state')
        .select('version_number')
        .eq('env', 'draft')
        .maybeSingle();

      const { data: saved, error } = await supabase
        .from('site_cms_state')
        .upsert(
          {
            env: 'draft',
            config: merged,
            version_number: existingDraft?.version_number || 1,
            updated_by: ctx.firebaseUser.uid,
            updated_by_email: ctx.firebaseUser.email,
          },
          { onConflict: 'env' }
        )
        .select('*')
        .single();

      if (error) {
        return NextResponse.json(
          {
            error:
              error.code === '42P01'
                ? 'Apply migration 0008 in Supabase SQL Editor before saving website drafts.'
                : 'Failed to save draft website configuration.',
          },
          { status: error.code === '42P01' ? 503 : 500 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'website_draft_saved',
        entityType: 'site_cms_state',
        entityId: 'draft',
        logCategory: 'operational',
        targetSummary: 'Updated public website draft layout & copy',
      });

      return NextResponse.json({ draftState: saved });
    }

    if (payload.action === 'save_page') {
      const cleanSections = sanitizeSectionBlocks(payload.draft_sections);
      const reservedPaths = ['admin', 'dashboard', 'api', 'login', 'register', 'verify-email'];
      if (reservedPaths.includes(payload.slug)) {
        return NextResponse.json(
          { error: `Slug '${payload.slug}' is reserved for internal platform routes.` },
          { status: 400 }
        );
      }

      if (payload.id) {
        const { data: existing } = await supabase
          .from('site_cms_pages')
          .select('*')
          .eq('id', payload.id)
          .maybeSingle();
        if (!existing) {
          return NextResponse.json({ error: 'Page not found.' }, { status: 404 });
        }

        const updateData: Record<string, unknown> = {
          title: payload.title,
          subtitle: payload.subtitle,
          draft_sections: cleanSections,
          seo: payload.seo,
          status: existing.is_system_page ? existing.status : payload.status,
          show_in_nav: payload.show_in_nav,
          nav_order: payload.nav_order,
          updated_by: ctx.firebaseUser.uid,
        };
        if (!existing.is_system_page) {
          updateData.slug = payload.slug;
        }

        const { data: updated, error } = await supabase
          .from('site_cms_pages')
          .update(updateData)
          .eq('id', payload.id)
          .select('*')
          .single();

        if (error) {
          return NextResponse.json({ error: error.message || 'Unable to update page.' }, { status: 400 });
        }

        await writeAuditLog({
          actorUserId: ctx.firebaseUser.uid,
          actorEmail: ctx.firebaseUser.email,
          action: 'website_page_draft_saved',
          entityType: 'site_cms_pages',
          entityId: updated.id,
          targetSummary: `Updated page draft: /${updated.slug}`,
        });

        return NextResponse.json({ page: updated });
      }

      const { data: created, error } = await supabase
        .from('site_cms_pages')
        .insert({
          slug: payload.slug,
          title: payload.title,
          subtitle: payload.subtitle,
          draft_sections: cleanSections,
          sections: [],
          seo: payload.seo,
          status: payload.status,
          show_in_nav: payload.show_in_nav,
          nav_order: payload.nav_order,
          is_system_page: false,
          updated_by: ctx.firebaseUser.uid,
        })
        .select('*')
        .single();

      if (error) {
        return NextResponse.json(
          { error: error.code === '23505' ? 'A page with this slug already exists.' : error.message },
          { status: error.code === '23505' ? 409 : 400 }
        );
      }

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'website_page_created',
        entityType: 'site_cms_pages',
        entityId: created.id,
        targetSummary: `Created custom public page /p/${created.slug}`,
      });

      return NextResponse.json({ page: created }, { status: 201 });
    }

    // delete_page
    const { data: targetPage } = await supabase
      .from('site_cms_pages')
      .select('id, slug, title, is_system_page')
      .eq('id', payload.pageId)
      .maybeSingle();

    if (!targetPage) {
      return NextResponse.json({ error: 'Page not found.' }, { status: 404 });
    }
    if (targetPage.is_system_page) {
      return NextResponse.json(
        { error: 'Core ORIVA system pages cannot be deleted; uncheck Show in Nav or clear custom sections instead.' },
        { status: 400 }
      );
    }

    await supabase.from('site_cms_pages').delete().eq('id', payload.pageId);
    revalidatePublicWebsite([targetPage.slug]);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'website_page_deleted',
      entityType: 'site_cms_pages',
      entityId: payload.pageId,
      logCategory: 'security',
      targetSummary: `Deleted custom public page /p/${targetPage.slug}`,
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to update website draft.' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    const body = await req.json().catch(() => null);
    const parsed = postSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid website action payload.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'reset_draft') {
      if (!canEditWebsiteCms(ctx)) {
        return NextResponse.json({ error: 'Permission website.edit required.' }, { status: 403 });
      }
      const [{ data: pubRow }, { data: pages }] = await Promise.all([
        supabase.from('site_cms_state').select('*').eq('env', 'published').maybeSingle(),
        supabase.from('site_cms_pages').select('id, sections'),
      ]);

      const pubConfig = mergeWebsiteConfig(pubRow?.config);
      await supabase
        .from('site_cms_state')
        .upsert(
          {
            env: 'draft',
            config: pubConfig,
            version_number: pubRow?.version_number || 1,
            updated_by: ctx.firebaseUser.uid,
            updated_by_email: ctx.firebaseUser.email,
          },
          { onConflict: 'env' }
        );

      for (const p of pages || []) {
        await supabase
          .from('site_cms_pages')
          .update({ draft_sections: p.sections || [] })
          .eq('id', p.id);
      }

      return NextResponse.json({ reset: true });
    }

    if (!canPublishWebsiteCms(ctx)) {
      return NextResponse.json(
        { error: 'Permission website.publish or Super Admin required to publish or revert the live website.' },
        { status: 403 }
      );
    }

    if (payload.action === 'publish') {
      const [{ data: draftRow }, { data: pubRow }, { data: pages }] = await Promise.all([
        supabase.from('site_cms_state').select('*').eq('env', 'draft').maybeSingle(),
        supabase.from('site_cms_state').select('*').eq('env', 'published').maybeSingle(),
        supabase.from('site_cms_pages').select('*').order('nav_order'),
      ]);

      const nextConfig = mergeWebsiteConfig(draftRow?.config);
      const nextVersion = Math.max(pubRow?.version_number || 0, draftRow?.version_number || 0) + 1;

      const updatedPages: SiteCmsPageRecord[] = [];
      for (const p of (pages || []) as SiteCmsPageRecord[]) {
        const cleanDraft = sanitizeSectionBlocks(p.draft_sections);
        const nextStatus = p.status === 'draft' ? 'published' : p.status;
        const { data: pubPage } = await supabase
          .from('site_cms_pages')
          .update({
            sections: cleanDraft,
            status: nextStatus,
            updated_by: ctx.firebaseUser.uid,
          })
          .eq('id', p.id)
          .select('*')
          .single();
        if (pubPage) updatedPages.push(pubPage as SiteCmsPageRecord);
      }

      await Promise.all([
        supabase.from('site_cms_state').upsert(
          {
            env: 'published',
            config: nextConfig,
            version_number: nextVersion,
            updated_by: ctx.firebaseUser.uid,
            updated_by_email: ctx.firebaseUser.email,
          },
          { onConflict: 'env' }
        ),
        supabase.from('site_cms_state').upsert(
          {
            env: 'draft',
            config: nextConfig,
            version_number: nextVersion,
            updated_by: ctx.firebaseUser.uid,
            updated_by_email: ctx.firebaseUser.email,
          },
          { onConflict: 'env' }
        ),
      ]);

      await supabase.from('site_cms_versions').insert({
        version_number: nextVersion,
        action_type: 'publish',
        summary: payload.summary || `Published version v${nextVersion}`,
        config_snapshot: nextConfig,
        pages_snapshot: updatedPages,
        actor_user_id: ctx.firebaseUser.uid,
        actor_email: ctx.firebaseUser.email,
      });

      await supabase
        .from('permission_change_history')
        .insert({
          target_type: 'website',
          target_id: `v${nextVersion}`,
          target_label: 'ORIVA Public Website',
          actor_user_id: ctx.firebaseUser.uid,
          actor_email: ctx.firebaseUser.email,
          previous_state: { version: pubRow?.version_number || 1 },
          new_state: { version: nextVersion },
          reason: payload.summary || 'Published website draft to live public site',
        })
        .then(() => undefined);

      await writeAuditLog({
        actorUserId: ctx.firebaseUser.uid,
        actorEmail: ctx.firebaseUser.email,
        action: 'website_published',
        entityType: 'site_cms_state',
        entityId: `v${nextVersion}`,
        logCategory: 'security',
        targetSummary: `Published ORIVA website v${nextVersion}`,
        metadata: { versionNumber: nextVersion, summary: payload.summary },
      });

      revalidatePublicWebsite(updatedPages.map((p) => p.slug));

      return NextResponse.json({ published: true, versionNumber: nextVersion });
    }

    // revert to snapshot
    const { data: versionRow } = await supabase
      .from('site_cms_versions')
      .select('*')
      .eq('id', payload.versionId)
      .maybeSingle();

    if (!versionRow) {
      return NextResponse.json({ error: 'Selected version snapshot was not found.' }, { status: 404 });
    }

    const { data: currentPub } = await supabase
      .from('site_cms_state')
      .select('version_number')
      .eq('env', 'published')
      .maybeSingle();

    const revertedConfig = mergeWebsiteConfig(versionRow.config_snapshot);
    const nextVersion = Math.max(currentPub?.version_number || 1, versionRow.version_number) + 1;
    const snapshotPages = Array.isArray(versionRow.pages_snapshot)
      ? (versionRow.pages_snapshot as SiteCmsPageRecord[])
      : [];

    await supabase.from('site_cms_state').upsert(
      {
        env: 'draft',
        config: revertedConfig,
        version_number: nextVersion,
        updated_by: ctx.firebaseUser.uid,
        updated_by_email: ctx.firebaseUser.email,
      },
      { onConflict: 'env' }
    );

    if (payload.publishImmediately) {
      await supabase.from('site_cms_state').upsert(
        {
          env: 'published',
          config: revertedConfig,
          version_number: nextVersion,
          updated_by: ctx.firebaseUser.uid,
          updated_by_email: ctx.firebaseUser.email,
        },
        { onConflict: 'env' }
      );
    }

    for (const sp of snapshotPages) {
      const cleanSections = sanitizeSectionBlocks(sp.sections || sp.draft_sections);
      await supabase
        .from('site_cms_pages')
        .update({
          draft_sections: cleanSections,
          ...(payload.publishImmediately ? { sections: cleanSections } : {}),
          title: sp.title,
          subtitle: sp.subtitle,
          show_in_nav: sp.show_in_nav,
          nav_order: sp.nav_order,
          updated_by: ctx.firebaseUser.uid,
        })
        .eq('slug', sp.slug);
    }

    await supabase.from('site_cms_versions').insert({
      version_number: nextVersion,
      action_type: 'revert',
      summary: `Reverted to v${versionRow.version_number} (${versionRow.summary})`,
      config_snapshot: revertedConfig,
      pages_snapshot: snapshotPages,
      actor_user_id: ctx.firebaseUser.uid,
      actor_email: ctx.firebaseUser.email,
    });

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'website_reverted',
      entityType: 'site_cms_versions',
      entityId: payload.versionId,
      logCategory: 'security',
      targetSummary: `Reverted public website to v${versionRow.version_number}`,
    });

    if (payload.publishImmediately) {
      revalidatePublicWebsite(snapshotPages.map((p) => p.slug));
    }

    return NextResponse.json({ reverted: true, versionNumber: nextVersion });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to complete website operation.' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireAuth(req);
    if (!canManageWebsiteMedia(ctx)) {
      return NextResponse.json(
        { error: 'Permission website.media or Super Admin required to delete media assets.' },
        { status: 403 }
      );
    }

    const mediaId = (req.nextUrl.searchParams.get('mediaId') || '').trim();
    const force = req.nextUrl.searchParams.get('force') === 'true';
    if (!mediaId) {
      return NextResponse.json({ error: 'mediaId parameter is required.' }, { status: 400 });
    }

    const supabase = getSupabaseAdminClient();
    const [{ data: asset }, { data: states }, { data: pages }] = await Promise.all([
      supabase.from('site_media_assets').select('*').eq('id', mediaId).maybeSingle(),
      supabase.from('site_cms_state').select('env, config'),
      supabase.from('site_cms_pages').select('*'),
    ]);

    if (!asset) {
      return NextResponse.json({ error: 'Media asset not found.' }, { status: 404 });
    }

    const pageRows = (pages || []) as SiteCmsPageRecord[];
    const usedUrls = new Set<string>();
    for (const s of states || []) {
      const cfg = mergeWebsiteConfig(s.config as Partial<WebsiteConfig>);
      for (const u of findReferencedMediaUrls(cfg, pageRows)) {
        usedUrls.add(u);
      }
    }

    if (!force && (usedUrls.has(asset.public_url) || usedUrls.has(asset.storage_path))) {
      return NextResponse.json(
        {
          error:
            'This media asset is currently referenced on the draft or published website. Replace references or confirm forced removal.',
          inUse: true,
        },
        { status: 409 }
      );
    }

    await supabase.storage.from(asset.bucket || 'public-assets').remove([asset.storage_path]);
    await supabase.from('site_media_assets').delete().eq('id', mediaId);

    await writeAuditLog({
      actorUserId: ctx.firebaseUser.uid,
      actorEmail: ctx.firebaseUser.email,
      action: 'website_media_deleted',
      entityType: 'site_media_assets',
      entityId: mediaId,
      logCategory: 'security',
      targetSummary: `Deleted website media asset ${asset.file_name}`,
      metadata: { storage_path: asset.storage_path, forced: force },
    });

    return NextResponse.json({ deleted: true });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    return NextResponse.json({ error: 'Unable to delete media asset.' }, { status: 500 });
  }
}
