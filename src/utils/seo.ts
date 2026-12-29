import { Article, NavigationTab } from '../types';

export const SITE_URL = 'https://eirenlawoffice.com';
export const SITE_NAME = 'Eiren Law Office';
export const DEFAULT_OG_IMAGE = `${SITE_URL}/official_logo.png`;

export interface PageSeoMeta {
  title: string;
  description: string;
  path: string;
  ogType?: 'website' | 'article';
  ogImage?: string;
  robots?: string;
  jsonLd?: Record<string, any> | Record<string, any>[];
}

export const TAB_SEO_META: Record<NavigationTab, PageSeoMeta> = {
  home: {
    title: 'Eiren Law Office | Corporate & Commercial Law Firm in Jakarta, Indonesia',
    description:
      'Eiren Law Office is a modern corporate, commercial, M&A, regulatory compliance, and dispute resolution law firm in Jakarta, Indonesia. Clear counsel. Commercial judgment. Reliable execution.',
    path: '/',
  },
  'about-us': {
    title: 'About Us | Eiren Law Office — Jakarta Legal Partners',
    description:
      'Meet the founding partners and leadership of Eiren Law Office in Jakarta. Commercial-minded Indonesian legal counsel for domestic and cross-border enterprises.',
    path: '/about-us',
  },
  'practice-areas': {
    title: 'Practice Areas | Corporate, M&A, Regulatory & Disputes — Eiren Law Office',
    description:
      'Explore Eiren Law Office legal practice areas in Indonesia: Corporate & Commercial, Transactions & M&A, Regulatory & Compliance (OSS-RBA, UU PDP), and Commercial Disputes.',
    path: '/practice-areas',
  },
  industries: {
    title: 'Industries We Serve | Eiren Law Office Jakarta',
    description:
      'Sector-focused Indonesian legal advisory across technology, financial services, energy & natural resources, manufacturing, real estate, and consumer markets.',
    path: '/industries',
  },
  'our-approach': {
    title: 'Our Approach | Practical Commercial Legal Counsel — Eiren Law Office',
    description:
      'How Eiren Law Office delivers clear, partner-led legal execution calibrated to business objectives and Indonesian regulatory realities.',
    path: '/our-approach',
  },
  insights: {
    title: 'Legal Insights & Briefings | Indonesian Corporate Law — Eiren Law Office',
    description:
      'Authoritative legal briefings on Indonesian Foreign Direct Investment (PT PMA), Legal Due Diligence, OSS-RBA licensing, UU PDP data protection, and corporate compliance.',
    path: '/insights',
  },
  contact: {
    title: 'Contact & Consultation | Eiren Law Office Jakarta CBD',
    description:
      'Schedule a confidential legal consultation with Eiren Law Office partners in Jakarta, Indonesia for corporate, transactional, regulatory, or dispute matters.',
    path: '/contact',
  },
};

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(url: string) {
  let link = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', url);
}

function upsertDynamicJsonLd(data?: Record<string, any> | Record<string, any>[]) {
  const scriptId = 'eiren-dynamic-jsonld';
  const existing = document.getElementById(scriptId);
  if (!data) {
    if (existing) existing.remove();
    return;
  }

  let script = existing as HTMLScriptElement | null;
  if (!script) {
    script = document.createElement('script');
    script.id = scriptId;
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}

export function applyPageSeo(meta: PageSeoMeta) {
  const cleanPath = meta.path.startsWith('/') ? meta.path : `/${meta.path}`;
  const canonicalUrl = `${SITE_URL}${cleanPath === '/' ? '/' : cleanPath}`;
  const ogImage = meta.ogImage || DEFAULT_OG_IMAGE;

  document.title = meta.title;
  upsertCanonical(canonicalUrl);
  upsertMeta('name', 'description', meta.description);
  upsertMeta('name', 'robots', meta.robots || 'index, follow');

  upsertMeta('property', 'og:site_name', SITE_NAME);
  upsertMeta('property', 'og:type', meta.ogType || 'website');
  upsertMeta('property', 'og:title', meta.title);
  upsertMeta('property', 'og:description', meta.description);
  upsertMeta('property', 'og:url', canonicalUrl);
  upsertMeta('property', 'og:image', ogImage);

  upsertMeta('name', 'twitter:card', 'summary_large_image');
  upsertMeta('name', 'twitter:title', meta.title);
  upsertMeta('name', 'twitter:description', meta.description);
  upsertMeta('name', 'twitter:image', ogImage);

  upsertDynamicJsonLd(meta.jsonLd);
}

export function applyArticleSeo(article: Article) {
  const articleUrl = `${SITE_URL}/insights/${article.slug}`;
  const title = article.seoTitle?.trim() || `${article.title} | ${SITE_NAME}`;
  const description = article.seoDescription?.trim() || article.excerpt || article.title;
  const imageUrl = article.coverImageUrl?.startsWith('http')
    ? article.coverImageUrl
    : article.coverImageUrl
      ? `${SITE_URL}${article.coverImageUrl}`
      : DEFAULT_OG_IMAGE;

  const publishedTime = article.publishedAt || article.scheduledAt || article.createdAt;
  const modifiedTime = article.updatedAt || publishedTime;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: article.title,
      description,
      image: [imageUrl],
      datePublished: publishedTime,
      dateModified: modifiedTime,
      articleSection: article.category,
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': articleUrl,
      },
      author: {
        '@type': 'Organization',
        name: article.authorName || SITE_NAME,
        url: SITE_URL,
      },
      publisher: {
        '@type': 'LegalService',
        name: SITE_NAME,
        url: SITE_URL,
        logo: {
          '@type': 'ImageObject',
          url: DEFAULT_OG_IMAGE,
        },
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Home',
          item: `${SITE_URL}/`,
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: 'Insights',
          item: `${SITE_URL}/insights`,
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: article.title,
          item: articleUrl,
        },
      ],
    },
  ];

  applyPageSeo({
    title,
    description,
    path: `/insights/${article.slug}`,
    ogType: 'article',
    ogImage: imageUrl,
    jsonLd,
  });

  upsertMeta('property', 'article:published_time', publishedTime);
  upsertMeta('property', 'article:modified_time', modifiedTime);
  upsertMeta('property', 'article:section', article.category);
}
