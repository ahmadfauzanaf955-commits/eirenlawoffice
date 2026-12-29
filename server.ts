import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import dotenv from 'dotenv';
import { getSupabase, initDatabase, verifyPassword, STORAGE_BUCKET } from './db/index.ts';

dotenv.config();

const app = express();
const PORT = parseInt(process.env.PORT || '3000', 10);
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security & SEO HTTP headers
app.use((req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (req.path.startsWith('/api') || req.path.startsWith('/admin')) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  next();
});

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

interface AdminSessionUser {
  userId: string;
  email: string;
  name: string;
  role: 'admin' | 'editor';
}

interface StoredArticle {
  id: string;
  title: string;
  slug: string;
  category: string;
  excerpt: string;
  content: string;
  coverImageUrl: string;
  coverImageAlt?: string;
  coverImageCaption?: string;
  authorName: string;
  status: 'draft' | 'published' | 'scheduled' | 'archived';
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
  scheduledAt?: string;
  seoTitle?: string;
  seoDescription?: string;
  featured?: boolean;
  readingTimeMinutes: number;
  reviewerName?: string;
  editorialStatus?: 'pending' | 'approved' | 'revisions_required';
  internalReviewNotes?: string;
  includeDisclaimer?: boolean;
  createdBy?: string;
  updatedBy?: string;
}

function mapArticleRow(row: any): StoredArticle {
  return {
    id: row.id,
    title: row.title,
    slug: row.slug,
    category: row.category,
    excerpt: row.excerpt,
    content: row.content,
    coverImageUrl: row.cover_image_url,
    coverImageAlt: row.cover_image_alt || '',
    coverImageCaption: row.cover_image_caption || '',
    authorName: row.author_name,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : undefined,
    scheduledAt: row.scheduled_at ? new Date(row.scheduled_at).toISOString() : undefined,
    seoTitle: row.seo_title || '',
    seoDescription: row.seo_description || '',
    featured: Boolean(row.featured),
    readingTimeMinutes: Number(row.reading_time_minutes) || 1,
    reviewerName: row.reviewer_name || '',
    editorialStatus: row.editorial_status || 'pending',
    internalReviewNotes: row.internal_review_notes || '',
    includeDisclaimer: row.include_disclaimer !== false,
    createdBy: row.created_by || undefined,
    updatedBy: row.updated_by || undefined,
  };
}

function isArticlePubliclyVisible(article: StoredArticle, nowMs = Date.now()): boolean {
  if (article.status === 'published') {
    return !article.publishedAt || new Date(article.publishedAt).getTime() <= nowMs;
  }
  if (article.status === 'scheduled') {
    return Boolean(article.scheduledAt) && new Date(article.scheduledAt!).getTime() <= nowMs;
  }
  return false;
}

function calculateReadingTime(text: string): number {
  const wordsPerMinute = 200;
  const wordCount = (text || '').trim().split(/\s+/).length;
  return Math.max(1, Math.ceil(wordCount / wordsPerMinute));
}

function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function getSessionByToken(token: string): Promise<AdminSessionUser | null> {
  const supabase = getSupabase();

  const { data: sessionRow, error } = await supabase
    .from('admin_sessions')
    .select('token, expires_at, user_id')
    .eq('token', token)
    .maybeSingle();

  if (error || !sessionRow) return null;

  if (new Date(sessionRow.expires_at).getTime() < Date.now()) {
    await supabase.from('admin_sessions').delete().eq('token', token);
    return null;
  }

  const { data: userRow, error: userErr } = await supabase
    .from('admin_users')
    .select('id, email, name, role')
    .eq('id', sessionRow.user_id)
    .maybeSingle();

  if (userErr || !userRow) return null;

  // Slide session expiry window (+24h)
  const nextExpiry = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  await supabase.from('admin_sessions').update({ expires_at: nextExpiry }).eq('token', token);

  return {
    userId: userRow.id,
    email: userRow.email,
    name: userRow.name,
    role: userRow.role,
  };
}

// Authentication Middleware
async function authenticateAdmin(req: Request, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized: missing authorization token' });
      return;
    }

    const token = authHeader.substring(7).trim();
    const sessionUser = await getSessionByToken(token);
    if (!sessionUser) {
      res.status(401).json({ error: 'Unauthorized: invalid or expired session' });
      return;
    }

    (req as any).adminUser = sessionUser;
    next();
  } catch (err) {
    console.error('Auth middleware error:', err);
    res.status(500).json({ error: 'Internal authentication error' });
  }
}

/* ============================================================
   AUTH ENDPOINTS
   ============================================================ */

app.post('/api/auth/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      res.status(400).json({ error: 'Email and password are required' });
      return;
    }

    const supabase = getSupabase();
    const normalizedEmail = String(email).trim().toLowerCase();

    const { data: user, error } = await supabase
      .from('admin_users')
      .select('id, email, name, role, password_hash')
      .eq('email', normalizedEmail)
      .maybeSingle();

    if (error || !user || !verifyPassword(String(password), user.password_hash)) {
      res.status(401).json({ error: 'Invalid email address or password' });
      return;
    }

    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

    const { error: insertErr } = await supabase.from('admin_sessions').insert({
      token,
      user_id: user.id,
      expires_at: expiresAt,
    });

    if (insertErr) throw insertErr;

    // Opportunistically purge expired sessions
    await supabase.from('admin_sessions').delete().lt('expires_at', new Date().toISOString());

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to sign in' });
  }
});

app.get('/api/auth/me', authenticateAdmin, (req: Request, res: Response) => {
  const session = (req as any).adminUser as AdminSessionUser;
  res.json({
    user: {
      id: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
    },
  });
});

app.post('/api/auth/logout', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7).trim();
      const supabase = getSupabase();
      await supabase.from('admin_sessions').delete().eq('token', token);
    }
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Failed to log out' });
  }
});

/* ============================================================
   PUBLIC ARTICLES ENDPOINTS
   ============================================================ */

// GET /api/articles — List published (and due scheduled) articles with filtering & pagination
app.get('/api/articles', async (req: Request, res: Response) => {
  try {
    const { category, search, page = '1', limit = '10' } = req.query;
    const supabase = getSupabase();

    const { data, error } = await supabase
      .from('articles')
      .select('*')
      .in('status', ['published', 'scheduled']);

    if (error) throw error;

    const nowMs = Date.now();
    const allVisible = (data || [])
      .map(mapArticleRow)
      .filter((a) => isArticlePubliclyVisible(a, nowMs));

    const allCategories = Array.from(new Set(allVisible.map((a) => a.category))).sort();

    let filtered = allVisible;

    if (
      category &&
      typeof category === 'string' &&
      category !== 'All' &&
      category !== 'All Insights'
    ) {
      filtered = filtered.filter((a) => a.category.toLowerCase() === category.toLowerCase());
    }

    if (search && typeof search === 'string' && search.trim()) {
      const q = search.toLowerCase().trim();
      filtered = filtered.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.excerpt.toLowerCase().includes(q) ||
          a.content.toLowerCase().includes(q)
      );
    }

    filtered.sort((a, b) => {
      const dateA = new Date(a.publishedAt || a.scheduledAt || a.createdAt).getTime();
      const dateB = new Date(b.publishedAt || b.scheduledAt || b.createdAt).getTime();
      return dateB - dateA;
    });

    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const pageSize = Math.max(1, parseInt(limit as string, 10) || 10);
    const total = filtered.length;
    const totalPages = Math.ceil(total / pageSize);
    const paginated = filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize);

    const publicList = paginated.map((a) => {
      const { internalReviewNotes, ...publicSafe } = a;
      return publicSafe;
    });

    res.json({
      articles: publicList,
      total,
      page: pageNum,
      pageSize,
      totalPages,
      categories: allCategories,
    });
  } catch (err) {
    console.error('Error listing public articles:', err);
    res.status(500).json({ error: 'Failed to load published articles' });
  }
});

// GET /api/articles/:slug — Public single article view
app.get('/api/articles/:slug', async (req: Request, res: Response) => {
  try {
    const { slug } = req.params;
    const supabase = getSupabase();

    const { data: row, error } = await supabase
      .from('articles')
      .select('*')
      .eq('slug', slug)
      .maybeSingle();

    if (error) throw error;
    if (!row) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    const article = mapArticleRow(row);
    const nowMs = Date.now();

    if (!isArticlePubliclyVisible(article, nowMs)) {
      const authHeader = req.headers.authorization;
      let isAdmin = false;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.substring(7).trim();
        const sessionUser = await getSessionByToken(token);
        if (sessionUser) isAdmin = true;
      }
      if (!isAdmin) {
        res.status(404).json({ error: 'Article not found or not published' });
        return;
      }
    }

    const { data: relatedRows } = await supabase
      .from('articles')
      .select('*')
      .eq('category', article.category)
      .neq('id', article.id)
      .in('status', ['published', 'scheduled']);

    const related = (relatedRows || [])
      .map(mapArticleRow)
      .filter((a) => isArticlePubliclyVisible(a, nowMs))
      .sort((a, b) => {
        const dateA = new Date(a.publishedAt || a.scheduledAt || a.createdAt).getTime();
        const dateB = new Date(b.publishedAt || b.scheduledAt || b.createdAt).getTime();
        return dateB - dateA;
      })
      .slice(0, 3)
      .map((a) => {
        const { internalReviewNotes, content, ...clean } = a;
        return clean;
      });

    const { internalReviewNotes, ...publicSafe } = article;
    res.json({
      article: publicSafe,
      relatedArticles: related,
    });
  } catch (err) {
    console.error('Error loading article detail:', err);
    res.status(500).json({ error: 'Failed to load article' });
  }
});

/* ============================================================
   ADMIN CMS PROTECTED ENDPOINTS
   ============================================================ */

// GET /api/admin/articles — All articles (with stats)
app.get('/api/admin/articles', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const { status, search } = req.query;
    const supabase = getSupabase();

    const { data, error } = await supabase
      .from('articles')
      .select('*')
      .order('updated_at', { ascending: false });

    if (error) throw error;

    const allArticles = (data || []).map(mapArticleRow);

    const stats = {
      totalPublished: allArticles.filter((a) => a.status === 'published').length,
      totalDraft: allArticles.filter((a) => a.status === 'draft').length,
      totalScheduled: allArticles.filter((a) => a.status === 'scheduled').length,
      totalArchived: allArticles.filter((a) => a.status === 'archived').length,
      totalCount: allArticles.length,
    };

    let filtered = allArticles;
    if (status && typeof status === 'string' && status !== 'all') {
      filtered = filtered.filter((a) => a.status === status);
    }

    if (search && typeof search === 'string' && search.trim()) {
      const q = search.toLowerCase().trim();
      filtered = filtered.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.excerpt.toLowerCase().includes(q) ||
          a.authorName.toLowerCase().includes(q)
      );
    }

    res.json({
      articles: filtered,
      stats,
    });
  } catch (err) {
    console.error('Error listing admin articles:', err);
    res.status(500).json({ error: 'Failed to load admin articles' });
  }
});

// GET /api/admin/articles/:id — Single article by ID for editing
app.get('/api/admin/articles/:id', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const supabase = getSupabase();

    const { data: row, error } = await supabase
      .from('articles')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw error;
    if (!row) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    res.json({ article: mapArticleRow(row) });
  } catch (err) {
    console.error('Error loading admin article:', err);
    res.status(500).json({ error: 'Failed to load article' });
  }
});

// POST /api/admin/articles — Create new article
app.post('/api/admin/articles', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const {
      title,
      slug,
      category,
      excerpt,
      content,
      coverImageUrl,
      coverImageAlt,
      coverImageCaption,
      authorName,
      status = 'draft',
      scheduledAt,
      seoTitle,
      seoDescription,
      featured = false,
      reviewerName,
      editorialStatus = 'pending',
      internalReviewNotes,
      includeDisclaimer = true,
    } = req.body;

    if (!title || !String(title).trim()) {
      res.status(400).json({ error: 'Article title is required' });
      return;
    }

    if (!content || !String(content).trim()) {
      res.status(400).json({ error: 'Article content is required' });
      return;
    }

    const supabase = getSupabase();
    const cleanTitle = String(title).trim();
    const cleanContent = String(content).trim();
    const cleanExcerpt = excerpt ? String(excerpt).trim() : cleanTitle.slice(0, 160);

    let targetSlug = (slug ? String(slug) : generateSlug(cleanTitle)).trim();
    if (!targetSlug) {
      targetSlug = `article-${Date.now()}`;
    }

    const { data: slugCheck } = await supabase
      .from('articles')
      .select('id')
      .eq('slug', targetSlug)
      .maybeSingle();

    if (slugCheck) {
      targetSlug = `${targetSlug}-${Date.now().toString().slice(-4)}`;
    }

    const validStatus = ['draft', 'published', 'scheduled', 'archived'].includes(status)
      ? status
      : 'draft';
    const validEditorial = ['pending', 'approved', 'revisions_required'].includes(editorialStatus)
      ? editorialStatus
      : 'pending';

    const nowISO = new Date().toISOString();
    const id = `art-${crypto.randomUUID().slice(0, 8)}`;

    const { data: inserted, error } = await supabase
      .from('articles')
      .insert({
        id,
        title: cleanTitle,
        slug: targetSlug,
        category: category || 'General Legal Insights',
        excerpt: cleanExcerpt,
        content: cleanContent,
        cover_image_url: coverImageUrl || 'https://i.imgur.com/7ILPegs.jpeg',
        cover_image_alt: coverImageAlt || cleanTitle,
        cover_image_caption: coverImageCaption || '',
        author_name: authorName ? String(authorName).trim() : 'Eiren Law Office Editorial Team',
        status: validStatus,
        created_at: nowISO,
        updated_at: nowISO,
        published_at: validStatus === 'published' ? nowISO : null,
        scheduled_at: validStatus === 'scheduled' && scheduledAt ? scheduledAt : null,
        seo_title: seoTitle ? String(seoTitle).trim() : `${cleanTitle} | Eiren Law Office`,
        seo_description: seoDescription ? String(seoDescription).trim() : cleanExcerpt,
        featured: Boolean(featured),
        reading_time_minutes: calculateReadingTime(cleanContent),
        reviewer_name: reviewerName ? String(reviewerName).trim() : '',
        editorial_status: validEditorial,
        internal_review_notes: internalReviewNotes || '',
        include_disclaimer: includeDisclaimer !== false,
        created_by: (req as any).adminUser?.name || 'Administrator',
      })
      .select('*')
      .single();

    if (error) throw error;

    res.status(201).json({
      message: 'Article created successfully',
      article: mapArticleRow(inserted),
    });
  } catch (err) {
    console.error('Error creating article:', err);
    res.status(500).json({ error: 'Failed to create article' });
  }
});

// PUT /api/admin/articles/:id — Update existing article
app.put('/api/admin/articles/:id', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const supabase = getSupabase();

    const { data: existingRow, error: fetchErr } = await supabase
      .from('articles')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existingRow) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    const existing = mapArticleRow(existingRow);
    const {
      title,
      slug,
      category,
      excerpt,
      content,
      coverImageUrl,
      coverImageAlt,
      coverImageCaption,
      authorName,
      status,
      scheduledAt,
      seoTitle,
      seoDescription,
      featured,
      reviewerName,
      editorialStatus,
      internalReviewNotes,
      includeDisclaimer,
    } = req.body;

    if (title !== undefined && !String(title).trim()) {
      res.status(400).json({ error: 'Article title cannot be empty' });
      return;
    }

    let targetSlug = existing.slug;
    if (slug && String(slug).trim() !== existing.slug) {
      targetSlug = String(slug).trim();
      const { data: conflict } = await supabase
        .from('articles')
        .select('id')
        .eq('slug', targetSlug)
        .neq('id', id)
        .maybeSingle();

      if (conflict) {
        res.status(400).json({ error: 'URL slug is already in use by another article' });
        return;
      }
    }

    const nowISO = new Date().toISOString();
    const nextStatus =
      status !== undefined && ['draft', 'published', 'scheduled', 'archived'].includes(status)
        ? status
        : existing.status;

    let publishedAt = existing.publishedAt || null;
    if (nextStatus === 'published' && !existing.publishedAt) {
      publishedAt = nowISO;
    }

    const nextScheduledAt =
      nextStatus === 'scheduled'
        ? scheduledAt || existing.scheduledAt || null
        : existing.scheduledAt || null;

    const nextContent = content !== undefined ? String(content).trim() : existing.content;
    const nextReadingTime = content
      ? calculateReadingTime(nextContent)
      : existing.readingTimeMinutes;

    const { data: updated, error: updateErr } = await supabase
      .from('articles')
      .update({
        title: title !== undefined ? String(title).trim() : existing.title,
        slug: targetSlug,
        category: category !== undefined ? category : existing.category,
        excerpt: excerpt !== undefined ? String(excerpt).trim() : existing.excerpt,
        content: nextContent,
        cover_image_url: coverImageUrl !== undefined ? coverImageUrl : existing.coverImageUrl,
        cover_image_alt: coverImageAlt !== undefined ? coverImageAlt : existing.coverImageAlt || '',
        cover_image_caption:
          coverImageCaption !== undefined ? coverImageCaption : existing.coverImageCaption || '',
        author_name: authorName !== undefined ? String(authorName).trim() : existing.authorName,
        status: nextStatus,
        published_at: publishedAt,
        scheduled_at: nextScheduledAt,
        seo_title: seoTitle !== undefined ? String(seoTitle).trim() : existing.seoTitle || '',
        seo_description:
          seoDescription !== undefined
            ? String(seoDescription).trim()
            : existing.seoDescription || '',
        featured: featured !== undefined ? Boolean(featured) : Boolean(existing.featured),
        reading_time_minutes: nextReadingTime,
        reviewer_name:
          reviewerName !== undefined ? String(reviewerName).trim() : existing.reviewerName || '',
        editorial_status:
          editorialStatus !== undefined ? editorialStatus : existing.editorialStatus || 'pending',
        internal_review_notes:
          internalReviewNotes !== undefined
            ? internalReviewNotes
            : existing.internalReviewNotes || '',
        include_disclaimer:
          includeDisclaimer !== undefined
            ? Boolean(includeDisclaimer)
            : existing.includeDisclaimer !== false,
        updated_at: nowISO,
        updated_by: (req as any).adminUser?.name || 'Administrator',
      })
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) throw updateErr;

    res.json({
      message: 'Article updated successfully',
      article: mapArticleRow(updated),
    });
  } catch (err) {
    console.error('Error updating article:', err);
    res.status(500).json({ error: 'Failed to update article' });
  }
});

// PATCH /api/admin/articles/:id/status — Quick status update
app.patch('/api/admin/articles/:id/status', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!['draft', 'published', 'scheduled', 'archived'].includes(status)) {
      res.status(400).json({ error: 'Invalid article status' });
      return;
    }

    const supabase = getSupabase();
    const { data: existing, error: fetchErr } = await supabase
      .from('articles')
      .select('id, published_at')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!existing) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    const nowISO = new Date().toISOString();
    const patch: Record<string, any> = {
      status,
      updated_at: nowISO,
    };
    if (status === 'published' && !existing.published_at) {
      patch.published_at = nowISO;
    }

    const { data: updated, error: updateErr } = await supabase
      .from('articles')
      .update(patch)
      .eq('id', id)
      .select('*')
      .single();

    if (updateErr) throw updateErr;

    res.json({
      message: `Article status updated to ${status}`,
      article: mapArticleRow(updated),
    });
  } catch (err) {
    console.error('Error updating article status:', err);
    res.status(500).json({ error: 'Failed to update article status' });
  }
});

// DELETE /api/admin/articles/:id — Delete article
app.delete('/api/admin/articles/:id', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const supabase = getSupabase();

    const { data, error } = await supabase.from('articles').delete().eq('id', id).select('id');
    if (error) throw error;

    if (!data || data.length === 0) {
      res.status(404).json({ error: 'Article not found' });
      return;
    }

    res.json({ message: 'Article deleted successfully' });
  } catch (err) {
    console.error('Error deleting article:', err);
    res.status(500).json({ error: 'Failed to delete article' });
  }
});

// POST /api/admin/upload — Secure base64 image upload stored in Supabase Storage
const ALLOWED_IMAGE_MIMES: Record<string, { ext: string; mime: string }> = {
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  jpeg: { ext: 'jpg', mime: 'image/jpeg' },
  png: { ext: 'png', mime: 'image/png' },
  webp: { ext: 'webp', mime: 'image/webp' },
};

app.post('/api/admin/upload', authenticateAdmin, async (req: Request, res: Response) => {
  try {
    const { base64Data } = req.body;
    if (!base64Data || typeof base64Data !== 'string') {
      res.status(400).json({ error: 'Invalid image data' });
      return;
    }

    const matches = base64Data.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!matches || matches.length !== 3) {
      res.status(400).json({ error: 'Unsupported image format. Please upload JPG, PNG, or WEBP.' });
      return;
    }

    const rawType = matches[1].toLowerCase();
    const spec = ALLOWED_IMAGE_MIMES[rawType];
    if (!spec) {
      res.status(400).json({ error: 'Only JPG, PNG, and WEBP images are allowed.' });
      return;
    }

    const buffer = Buffer.from(matches[2], 'base64');

    // Enforce 5MB limit
    if (buffer.length > 5 * 1024 * 1024) {
      res.status(400).json({ error: 'Image exceeds 5MB size limit' });
      return;
    }

    const supabase = getSupabase();
    const uniqueName = `cover_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${spec.ext}`;

    const { error: uploadErr } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(uniqueName, buffer, {
        contentType: spec.mime,
        cacheControl: '31536000',
        upsert: false,
      });

    if (uploadErr) throw uploadErr;

    const { data: pub } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(uniqueName);

    res.json({
      url: pub.publicUrl,
      filename: uniqueName,
      size: buffer.length,
    });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Failed to process and store image' });
  }
});

/* ============================================================
   SEO ENDPOINTS: ROBOTS.TXT & DYNAMIC SITEMAP.XML
   ============================================================ */

const SITE_URL = (process.env.SITE_URL || 'https://eirenlawoffice.com').replace(/\/+$/, '');

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

app.get('/robots.txt', (_req: Request, res: Response) => {
  res.type('text/plain');
  res.send(
    [
      'User-agent: *',
      'Allow: /',
      'Disallow: /admin/',
      'Disallow: /api/',
      '',
      `Sitemap: ${SITE_URL}/sitemap.xml`,
    ].join('\n')
  );
});

app.get('/sitemap.xml', async (_req: Request, res: Response) => {
  try {
    const staticRoutes = [
      { path: '/', changefreq: 'weekly', priority: '1.0' },
      { path: '/about-us', changefreq: 'monthly', priority: '0.8' },
      { path: '/practice-areas', changefreq: 'monthly', priority: '0.9' },
      { path: '/industries', changefreq: 'monthly', priority: '0.8' },
      { path: '/our-approach', changefreq: 'monthly', priority: '0.7' },
      { path: '/insights', changefreq: 'daily', priority: '0.9' },
      { path: '/contact', changefreq: 'monthly', priority: '0.8' },
    ];

    const supabase = getSupabase();
    const { data } = await supabase
      .from('articles')
      .select('slug, status, published_at, scheduled_at, updated_at, created_at')
      .in('status', ['published', 'scheduled']);

    const nowMs = Date.now();
    const visibleArticles = (data || []).filter((row: any) => {
      if (row.status === 'published') {
        return !row.published_at || new Date(row.published_at).getTime() <= nowMs;
      }
      if (row.status === 'scheduled') {
        return Boolean(row.scheduled_at) && new Date(row.scheduled_at).getTime() <= nowMs;
      }
      return false;
    });

    const today = new Date().toISOString().split('T')[0];
    const urls: string[] = staticRoutes.map(
      (r) =>
        `  <url>\n` +
        `    <loc>${escapeXml(`${SITE_URL}${r.path}`)}</loc>\n` +
        `    <lastmod>${today}</lastmod>\n` +
        `    <changefreq>${r.changefreq}</changefreq>\n` +
        `    <priority>${r.priority}</priority>\n` +
        `  </url>`
    );

    for (const art of visibleArticles) {
      const lastmod = new Date(art.updated_at || art.published_at || art.created_at)
        .toISOString()
        .split('T')[0];
      urls.push(
        `  <url>\n` +
          `    <loc>${escapeXml(`${SITE_URL}/insights/${encodeURIComponent(art.slug)}`)}</loc>\n` +
          `    <lastmod>${lastmod}</lastmod>\n` +
          `    <changefreq>weekly</changefreq>\n` +
          `    <priority>0.8</priority>\n` +
          `  </url>`
      );
    }

    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      `${urls.join('\n')}\n` +
      `</urlset>`;

    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(xml);
  } catch (err) {
    console.error('Error generating sitemap.xml:', err);
    res.status(500).send('Failed to generate sitemap');
  }
});

const STATIC_SSR_META: Record<string, { title: string; description: string }> = {
  '/about-us': {
    title: 'About Us | Eiren Law Office — Jakarta Legal Partners',
    description:
      'Meet the founding partners and leadership of Eiren Law Office in Jakarta. Commercial-minded Indonesian legal counsel for domestic and cross-border enterprises.',
  },
  '/practice-areas': {
    title: 'Practice Areas | Corporate, M&A, Regulatory & Disputes — Eiren Law Office',
    description:
      'Explore Eiren Law Office legal practice areas in Indonesia: Corporate & Commercial, Transactions & M&A, Regulatory & Compliance (OSS-RBA, UU PDP), and Commercial Disputes.',
  },
  '/industries': {
    title: 'Industries We Serve | Eiren Law Office Jakarta',
    description:
      'Sector-focused Indonesian legal advisory across technology, financial services, energy & natural resources, manufacturing, real estate, and consumer markets.',
  },
  '/our-approach': {
    title: 'Our Approach | Practical Commercial Legal Counsel — Eiren Law Office',
    description:
      'How Eiren Law Office delivers clear, partner-led legal execution calibrated to business objectives and Indonesian regulatory realities.',
  },
  '/insights': {
    title: 'Legal Insights & Briefings | Indonesian Corporate Law — Eiren Law Office',
    description:
      'Authoritative legal briefings on Indonesian Foreign Direct Investment (PT PMA), Legal Due Diligence, OSS-RBA licensing, UU PDP data protection, and corporate compliance.',
  },
  '/contact': {
    title: 'Contact & Consultation | Eiren Law Office Jakarta CBD',
    description:
      'Schedule a confidential legal consultation with Eiren Law Office partners in Jakarta, Indonesia for corporate, transactional, regulatory, or dispute matters.',
  },
};

function injectSeoMeta(
  html: string,
  opts: {
    title: string;
    description: string;
    canonical: string;
    ogType?: string;
    ogImage?: string;
    robots?: string;
    extraHeadHtml?: string;
  }
): string {
  const safeTitle = escapeHtmlAttr(opts.title);
  const safeDesc = escapeHtmlAttr(opts.description);
  const safeCanon = escapeHtmlAttr(opts.canonical);
  const safeType = escapeHtmlAttr(opts.ogType || 'website');
  const safeImage = escapeHtmlAttr(opts.ogImage || `${SITE_URL}/official_logo.png`);
  const safeRobots = escapeHtmlAttr(opts.robots || 'index, follow');

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(
      /<meta name="description" content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta name="robots" content="[^"]*"\s*\/?>/i,
      `<meta name="robots" content="${safeRobots}" />`
    )
    .replace(
      /<link rel="canonical" href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${safeCanon}" />`
    )
    .replace(
      /<meta property="og:type" content="[^"]*"\s*\/?>/i,
      `<meta property="og:type" content="${safeType}" />`
    )
    .replace(
      /<meta property="og:url" content="[^"]*"\s*\/?>/i,
      `<meta property="og:url" content="${safeCanon}" />`
    )
    .replace(
      /<meta property="og:title" content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta property="og:description" content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta property="og:image" content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${safeImage}" />`
    )
    .replace(
      /<meta name="twitter:title" content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta name="twitter:description" content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta name="twitter:image" content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:image" content="${safeImage}" />`
    );

  if (opts.extraHeadHtml) {
    out = out.replace('</head>', `${opts.extraHeadHtml}\n  </head>`);
  }

  return out;
}

/* ============================================================
   VITE & STATIC ASSET INTEGRATION
   ============================================================ */

async function start() {
  await initDatabase();

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production' && fs.existsSync(path.resolve('./dist'))) {
    const distDir = path.resolve('./dist');
    const indexTemplate = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');

    // Long-term immutable caching for Vite-hashed assets
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), { maxAge: '1y', immutable: true })
    );
    app.use(express.static(distDir, { index: false, maxAge: '1d' }));

    app.get('*', async (req: Request, res: Response) => {
      try {
        const cleanPath = req.path.replace(/\/+$/, '') || '/';

        if (cleanPath.startsWith('/admin')) {
          const html = injectSeoMeta(indexTemplate, {
            title: 'CMS Administration | Eiren Law Office',
            description: 'Authorized Eiren Law Office publishing portal.',
            canonical: `${SITE_URL}/admin/eiren`,
            robots: 'noindex, nofollow',
          });
          res.type('html').send(html);
          return;
        }

        if (cleanPath.startsWith('/insights/')) {
          const slug = decodeURIComponent(cleanPath.replace('/insights/', '').trim());
          const supabase = getSupabase();
          const { data: row } = await supabase
            .from('articles')
            .select('*')
            .eq('slug', slug)
            .maybeSingle();

          if (row) {
            const art = mapArticleRow(row);
            if (isArticlePubliclyVisible(art)) {
              const articleUrl = `${SITE_URL}/insights/${encodeURIComponent(art.slug)}`;
              const imageUrl = art.coverImageUrl?.startsWith('http')
                ? art.coverImageUrl
                : art.coverImageUrl
                  ? `${SITE_URL}${art.coverImageUrl}`
                  : `${SITE_URL}/official_logo.png`;
              const publishedTime = art.publishedAt || art.scheduledAt || art.createdAt;
              const modifiedTime = art.updatedAt || publishedTime;
              const articleJsonLd = [
                {
                  '@context': 'https://schema.org',
                  '@type': 'Article',
                  headline: art.title,
                  description: art.seoDescription?.trim() || art.excerpt || art.title,
                  image: [imageUrl],
                  datePublished: publishedTime,
                  dateModified: modifiedTime,
                  articleSection: art.category,
                  mainEntityOfPage: { '@type': 'WebPage', '@id': articleUrl },
                  author: { '@type': 'Organization', name: art.authorName || 'Eiren Law Office', url: SITE_URL },
                  publisher: {
                    '@type': 'LegalService',
                    name: 'Eiren Law Office',
                    url: SITE_URL,
                    logo: { '@type': 'ImageObject', url: `${SITE_URL}/official_logo.png` },
                  },
                },
                {
                  '@context': 'https://schema.org',
                  '@type': 'BreadcrumbList',
                  itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
                    { '@type': 'ListItem', position: 2, name: 'Insights', item: `${SITE_URL}/insights` },
                    { '@type': 'ListItem', position: 3, name: art.title, item: articleUrl },
                  ],
                },
              ];

              const html = injectSeoMeta(indexTemplate, {
                title: art.seoTitle?.trim() || `${art.title} | Eiren Law Office`,
                description: art.seoDescription?.trim() || art.excerpt || art.title,
                canonical: articleUrl,
                ogType: 'article',
                ogImage: imageUrl,
                extraHeadHtml: `<script id="eiren-dynamic-jsonld" type="application/ld+json">${JSON.stringify(articleJsonLd).replace(/</g, '\\u003c')}</script>`,
              });
              res.type('html').send(html);
              return;
            }
          }
        }

        const staticMeta = STATIC_SSR_META[cleanPath];
        if (staticMeta) {
          const html = injectSeoMeta(indexTemplate, {
            title: staticMeta.title,
            description: staticMeta.description,
            canonical: `${SITE_URL}${cleanPath}`,
          });
          res.type('html').send(html);
          return;
        }

        res.type('html').send(indexTemplate);
      } catch (err) {
        console.error('SSR meta injection error:', err);
        res.type('html').send(indexTemplate);
      }
    });
  } else {
    // Development mode: attach Vite as middleware sharing the HTTP server
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[Eiren Law Office] Server running at http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
