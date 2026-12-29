import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

export const STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || 'article-covers';

let _supabase: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (_supabase) return _supabase;

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env (see .env.example).'
    );
  }

  if (serviceRoleKey.startsWith('sb_publishable_')) {
    throw new Error(
      'SUPABASE_SERVICE_ROLE_KEY is using a Publishable key (sb_publishable_...). Please replace it with the Secret key (sb_secret_...) from Supabase -> Settings -> API Keys.'
    );
  }

  _supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return _supabase;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

async function ensureStorageBucket(supabase: SupabaseClient): Promise<void> {
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) {
    console.warn('[Supabase] Could not list storage buckets:', error.message);
    return;
  }

  const exists = buckets?.some((b) => b.name === STORAGE_BUCKET);
  if (!exists) {
    const { error: createErr } = await supabase.storage.createBucket(STORAGE_BUCKET, {
      public: true,
      fileSizeLimit: 5 * 1024 * 1024,
      allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    });
    if (createErr) {
      console.warn(`[Supabase] Could not create bucket "${STORAGE_BUCKET}":`, createErr.message);
    } else {
      console.log(`[Supabase] Created public storage bucket: ${STORAGE_BUCKET}`);
    }
  }
}

async function seedInitialAdmin(supabase: SupabaseClient): Promise<void> {
  const { count, error } = await supabase
    .from('admin_users')
    .select('id', { count: 'exact', head: true });

  if (error) throw error;
  if ((count ?? 0) > 0) return;

  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@eirenlaw.com').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || 'EirenAdmin2025!';
  const passwordHash = hashPassword(adminPassword);

  const { error: insertErr } = await supabase.from('admin_users').upsert(
    {
      id: 'usr_admin_01',
      email: adminEmail,
      name: 'Eiren Office Administrator',
      role: 'admin',
      password_hash: passwordHash,
    },
    { onConflict: 'email', ignoreDuplicates: true }
  );

  if (insertErr) throw insertErr;
  console.log(`[Supabase] Seeded initial admin user: ${adminEmail}`);
}

async function seedInitialArticles(supabase: SupabaseClient): Promise<void> {
  const { count, error } = await supabase
    .from('articles')
    .select('id', { count: 'exact', head: true });

  if (error) throw error;
  if ((count ?? 0) > 0) return;

  const legacyFile = path.resolve('./data/articles.json');
  if (!fs.existsSync(legacyFile)) return;

  try {
    const raw = fs.readFileSync(legacyFile, 'utf-8');
    const articles = JSON.parse(raw);
    if (!Array.isArray(articles) || articles.length === 0) return;

    const rows = articles.map((a: any) => ({
      id: a.id,
      title: a.title,
      slug: a.slug,
      category: a.category || 'General Legal Insights',
      excerpt: a.excerpt || '',
      content: a.content || '',
      cover_image_url: a.coverImageUrl || '',
      cover_image_alt: a.coverImageAlt || '',
      cover_image_caption: a.coverImageCaption || '',
      author_name: a.authorName || 'Eiren Law Office Editorial Team',
      status: a.status || 'draft',
      created_at: a.createdAt || new Date().toISOString(),
      updated_at: a.updatedAt || new Date().toISOString(),
      published_at: a.publishedAt || null,
      scheduled_at: a.scheduledAt || null,
      seo_title: a.seoTitle || '',
      seo_description: a.seoDescription || '',
      featured: Boolean(a.featured),
      reading_time_minutes: a.readingTimeMinutes || 1,
      reviewer_name: a.reviewerName || '',
      editorial_status: a.editorialStatus || 'pending',
      internal_review_notes: a.internalReviewNotes || '',
      include_disclaimer: a.includeDisclaimer !== false,
      created_by: a.createdBy || null,
      updated_by: a.updatedBy || null,
    }));

    const { error: insertErr } = await supabase
      .from('articles')
      .upsert(rows, { onConflict: 'id', ignoreDuplicates: true });

    if (insertErr) throw insertErr;
    console.log(`[Supabase] Migrated ${rows.length} starter article(s) from data/articles.json`);
  } catch (err) {
    console.error('[Supabase] Failed to seed articles from data/articles.json:', err);
  }
}

export async function initDatabase(): Promise<void> {
  const supabase = getSupabase();

  // Verify required tables exist (user runs db/schema.sql once in Supabase SQL Editor)
  const { error } = await supabase.from('articles').select('id').limit(1);

  if (error) {
    if (error.code === '42P01' || error.message?.includes('Could not find the table')) {
      throw new Error(
        'Supabase tables not found. Please copy & run db/schema.sql in Supabase Dashboard -> SQL Editor first.'
      );
    }
    throw new Error(`Supabase connection error (${error.code || 'unknown'}): ${error.message || JSON.stringify(error)}`);
  }

  await ensureStorageBucket(supabase);
  await seedInitialAdmin(supabase);
  await seedInitialArticles(supabase);

  console.log('[Supabase] Connected and ready.');
}
