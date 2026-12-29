import React, { useState, useEffect } from 'react';
import { NavigationTab, Article } from './types';
import Header from './components/Header';
import Footer from './components/Footer';
import FloatingWhatsApp from './components/FloatingWhatsApp';
import ConsultationModal from './components/ConsultationModal';
import LegalModal from './components/LegalModals';
import HomeScreen from './screens/HomeScreen';
import AboutScreen from './screens/AboutScreen';
import PracticeAreasScreen from './screens/PracticeAreasScreen';
import ContactScreen from './screens/ContactScreen';
import IndustriesScreen from './screens/IndustriesScreen';
import ApproachScreen from './screens/ApproachScreen';
import InsightsScreen from './screens/InsightsScreen';
import ArticleDetailScreen from './screens/ArticleDetailScreen';
import AdminLoginScreen from './screens/admin/AdminLoginScreen';
import AdminDashboardScreen from './screens/admin/AdminDashboardScreen';
import AdminArticleEditorScreen from './screens/admin/AdminArticleEditorScreen';
import { getAdminToken, clearAdminAuth } from './services/articleService';
import { applyPageSeo, TAB_SEO_META } from './utils/seo';

export default function App() {
  const [currentTab, setCurrentTab] = useState<NavigationTab>('home');
  const [selectedArticleSlug, setSelectedArticleSlug] = useState<string | null>(null);
  const [adminView, setAdminView] = useState<'login' | 'dashboard' | 'editor' | null>(null);
  const [editingArticleId, setEditingArticleId] = useState<string | null>(null);

  const [isConsultationOpen, setIsConsultationOpen] = useState(false);
  const [consultationDomain, setConsultationDomain] = useState<string>('Corporate & Commercial');
  const [legalModalType, setLegalModalType] = useState<'disclaimer' | 'privacy' | 'terms' | null>(
    null
  );

  // Sync routing on mount, hashchange, and popstate
  useEffect(() => {
    const handleRouting = () => {
      const pathname = window.location.pathname.replace(/\/+$/, '');
      const rawHash = window.location.hash.replace(/^#\/?/, '').trim();

      // Check if current URL is under dedicated admin route (/admin/eiren or hash variants)
      const isAdminPath = pathname === '/admin/eiren' || pathname.startsWith('/admin/eiren/');
      const isAdminHash =
        rawHash === 'admin/eiren' ||
        rawHash.startsWith('admin/eiren/') ||
        rawHash === 'admin' ||
        rawHash.startsWith('admin/');

      const isAdminRoute = isAdminPath || isAdminHash;

      // Admin routes handling
      if (isAdminRoute) {
        setSelectedArticleSlug(null);

        // Security check: If unauthenticated, always display the login screen
        const token = getAdminToken();
        if (!token) {
          setAdminView('login');
          setEditingArticleId(null);
          return;
        }

        // Authenticated admin routing: Check for editor (new or edit) or dashboard
        if (
          rawHash === 'new' ||
          rawHash === 'articles/new' ||
          rawHash === 'admin/new' ||
          rawHash === 'admin/eiren/new' ||
          pathname === '/admin/eiren/new' ||
          pathname === '/admin/eiren/articles/new'
        ) {
          setAdminView('editor');
          setEditingArticleId(null);
          return;
        }

        const editMatch =
          rawHash.match(/^(?:admin\/eiren\/|admin\/)?(?:articles\/|edit\/)([\w-]+)/) ||
          pathname.match(/^\/admin\/eiren\/(?:articles\/|edit\/)([\w-]+)/);

        if (editMatch && editMatch[1]) {
          setAdminView('editor');
          setEditingArticleId(editMatch[1]);
          return;
        }

        // Default authenticated view on /admin/eiren is the Dashboard
        setAdminView('dashboard');
        setEditingArticleId(null);
        return;
      }

      // Public site routes — support clean SEO paths (/about-us, /insights/:slug)
      // and gracefully normalize legacy hash URLs (/#about-us, /#insights/:slug)
      setAdminView(null);
      setEditingArticleId(null);

      const cleanPathSegment = pathname.replace(/^\/+/, '').trim();

      if (cleanPathSegment.startsWith('insights/')) {
        const slug = decodeURIComponent(cleanPathSegment.replace('insights/', '').trim());
        setCurrentTab('insights');
        setSelectedArticleSlug(slug || null);
        return;
      }

      if (rawHash.startsWith('insights/')) {
        const slug = decodeURIComponent(rawHash.replace('insights/', '').trim());
        setCurrentTab('insights');
        setSelectedArticleSlug(slug || null);
        if (slug) {
          window.history.replaceState(null, '', `/insights/${encodeURIComponent(slug)}`);
        }
        return;
      }

      setSelectedArticleSlug(null);
      const validTabs: NavigationTab[] = [
        'home',
        'about-us',
        'practice-areas',
        'industries',
        'our-approach',
        'insights',
        'contact',
      ];

      if (validTabs.includes(cleanPathSegment as NavigationTab)) {
        setCurrentTab(cleanPathSegment as NavigationTab);
      } else if (validTabs.includes(rawHash as NavigationTab)) {
        const tab = rawHash as NavigationTab;
        setCurrentTab(tab);
        window.history.replaceState(null, '', tab === 'home' ? '/' : `/${tab}`);
      } else {
        setCurrentTab('home');
      }
    };

    handleRouting();
    window.addEventListener('hashchange', handleRouting);
    window.addEventListener('popstate', handleRouting);
    return () => {
      window.removeEventListener('hashchange', handleRouting);
      window.removeEventListener('popstate', handleRouting);
    };
  }, []);

  // Sync dynamic SEO meta tags per route
  useEffect(() => {
    if (adminView) {
      applyPageSeo({
        title: 'CMS Administration | Eiren Law Office',
        description: 'Authorized Eiren Law Office publishing portal.',
        path: '/admin/eiren',
        robots: 'noindex, nofollow',
      });
      return;
    }

    // ArticleDetailScreen manages its own article-specific SEO & JSON-LD
    if (currentTab === 'insights' && selectedArticleSlug) {
      return;
    }

    applyPageSeo(TAB_SEO_META[currentTab]);
  }, [currentTab, selectedArticleSlug, adminView]);

  const handleNavigate = (tab: NavigationTab) => {
    setAdminView(null);
    setEditingArticleId(null);
    setSelectedArticleSlug(null);
    setCurrentTab(tab);
    const targetUrl = tab === 'home' ? '/' : `/${tab}`;
    if (window.location.pathname !== targetUrl || window.location.hash) {
      window.history.pushState(null, '', targetUrl);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectArticle = (article: Article) => {
    setAdminView(null);
    setEditingArticleId(null);
    setCurrentTab('insights');
    setSelectedArticleSlug(article.slug);
    window.history.pushState(null, '', `/insights/${encodeURIComponent(article.slug)}`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenConsultation = (domain = 'Corporate & Commercial') => {
    setConsultationDomain(domain);
    setIsConsultationOpen(true);
  };

  // ADMIN SCREENS
  if (adminView === 'login') {
    return (
      <AdminLoginScreen
        onLoginSuccess={() => {
          setAdminView('dashboard');
          if (window.location.pathname !== '/admin/eiren') {
            window.history.pushState(null, '', '/admin/eiren');
          }
        }}
        onBackToSite={() => handleNavigate('home')}
      />
    );
  }

  if (adminView === 'editor') {
    return (
      <AdminArticleEditorScreen
        articleId={editingArticleId}
        onSaveSuccess={() => {
          setAdminView('dashboard');
          setEditingArticleId(null);
          window.history.pushState(null, '', '/admin/eiren');
        }}
        onCancel={() => {
          setAdminView('dashboard');
          setEditingArticleId(null);
          window.history.pushState(null, '', '/admin/eiren');
        }}
      />
    );
  }

  if (adminView === 'dashboard') {
    return (
      <AdminDashboardScreen
        onCreateNew={() => {
          setAdminView('editor');
          setEditingArticleId(null);
          window.history.pushState(null, '', '/admin/eiren#new');
        }}
        onEditArticle={(id) => {
          setAdminView('editor');
          setEditingArticleId(id);
          window.history.pushState(null, '', `/admin/eiren#edit/${id}`);
        }}
        onLogout={() => {
          clearAdminAuth();
          setAdminView('login');
          window.history.pushState(null, '', '/admin/eiren');
        }}
        onViewPublicSite={() => handleNavigate('insights')}
      />
    );
  }

  // PUBLIC SITE VIEW
  return (
    <div className="min-h-screen flex flex-col bg-[#fcf9f8] text-[#1b1b1b] antialiased selection:bg-[#ffdad3] selection:text-[#b51c00]">
      {/* Sticky Global Architectural Header */}
      <Header
        currentTab={currentTab}
        onNavigate={handleNavigate}
        onOpenConsultation={() => handleOpenConsultation()}
      />

      {/* Main Content Area */}
      <main className="flex-1 w-full pt-20">
        {currentTab === 'insights' && selectedArticleSlug ? (
          <ArticleDetailScreen
            slug={selectedArticleSlug}
            onBackToInsights={() => {
              setSelectedArticleSlug(null);
              window.history.pushState(null, '', '/insights');
            }}
            onSelectArticle={handleSelectArticle}
            onOpenConsultation={handleOpenConsultation}
          />
        ) : currentTab === 'insights' ? (
          <InsightsScreen
            onSelectArticle={handleSelectArticle}
            onOpenConsultation={handleOpenConsultation}
          />
        ) : null}

        {currentTab === 'home' && (
          <HomeScreen
            onNavigate={handleNavigate}
            onOpenConsultation={handleOpenConsultation}
          />
        )}

        {currentTab === 'about-us' && (
          <AboutScreen
            onNavigate={handleNavigate}
            onOpenConsultation={handleOpenConsultation}
          />
        )}

        {currentTab === 'practice-areas' && (
          <PracticeAreasScreen onOpenConsultation={handleOpenConsultation} />
        )}

        {currentTab === 'industries' && (
          <IndustriesScreen onOpenConsultation={handleOpenConsultation} />
        )}

        {currentTab === 'our-approach' && (
          <ApproachScreen onOpenConsultation={handleOpenConsultation} />
        )}

        {currentTab === 'contact' && <ContactScreen />}
      </main>

      {/* Verified Office Footer */}
      <Footer
        onNavigate={handleNavigate}
        onOpenLegalModal={(type) => setLegalModalType(type)}
      />

      {/* Floating Verified Email Consultation Desk Button */}
      <FloatingWhatsApp />

      {/* Duty Counsel Consultation Modal */}
      <ConsultationModal
        isOpen={isConsultationOpen}
        onClose={() => setIsConsultationOpen(false)}
        defaultDomain={consultationDomain}
      />

      {/* Statutory Legal & Compliance Modals */}
      <LegalModal
        type={legalModalType}
        onClose={() => setLegalModalType(null)}
      />
    </div>
  );
}
