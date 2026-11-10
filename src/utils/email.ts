/**
 * Central Email and Contact Integration Utility
 * Eiren Law Office
 * 
 * Provides robust cross-device email composition support:
 * - Desktop: Opens Gmail Compose in a new browser tab with pre-filled recipient, subject, and body.
 * - Mobile (Android, iOS, Mobile Chrome, Mobile Safari): Directs seamlessly to the device's native email client / Gmail app
 *   via an RFC 6068-compliant mailto URI, preventing mobile popup-blocking errors, blank tabs, and broken web interfaces.
 */

export const OFFICIAL_EMAIL = 'Eirenlawoffice@gmail.com';

export interface EmailParams {
  subject: string;
  body?: string;
}

export interface EmailLinks {
  gmail: string;
  mailto: string;
  smartHref: string;
  target?: string;
  rel?: string;
}

export interface SmartEmailLinkProps {
  href: string;
  target?: string;
  rel?: string;
  onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}

/**
 * Detects whether the current environment is a mobile / handheld device
 * using user agent inspection and touch screen characteristics.
 */
export function isMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = typeof navigator !== 'undefined' ? navigator : (window as any).navigator;
  const ua = (nav && (nav.userAgent || nav.vendor)) || (window as any).opera || '';
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|mobile|CriOS|FxiOS/i.test(ua);
  const touchPoints = nav && typeof nav.maxTouchPoints === 'number' ? nav.maxTouchPoints : 0;
  const isSmallTouchScreen =
    ('ontouchstart' in window || touchPoints > 0) &&
    typeof window.innerWidth === 'number' &&
    window.innerWidth < 1024;
  return isMobileUA || Boolean(isSmallTouchScreen);
}

/**
 * Generates direct Gmail Compose URL with pre-filled recipient, subject, and body.
 * Works reliably on desktop browsers.
 */
export function createGmailComposeUrl(subject: string, body: string = ''): string {
  const params = new URLSearchParams();
  params.set('view', 'cm');
  params.set('fs', '1');
  params.set('to', OFFICIAL_EMAIL);
  params.set('su', subject);
  if (body) {
    params.set('body', body);
  }
  return `https://mail.google.com/mail/?${params.toString().replace(/\+/g, '%20')}`;
}

/**
 * Generates RFC 6068-compliant mailto URL.
 * Spaces are encoded as %20 (not +) to ensure universal mobile client parsing.
 */
export function createMailtoUrl(subject: string, body: string = ''): string {
  const encSubject = encodeURIComponent(subject);
  const encBody = body ? encodeURIComponent(body) : '';
  const queryParts: string[] = [];
  if (subject) queryParts.push(`subject=${encSubject}`);
  if (body) queryParts.push(`body=${encBody}`);
  const query = queryParts.length ? `?${queryParts.join('&')}` : '';
  return `mailto:${OFFICIAL_EMAIL}${query}`;
}

/**
 * Creates both Gmail Web Compose and Mailto URLs alongside device-appropriate href and target attributes.
 */
export function createEmailLinks(subject: string, body: string = ''): EmailLinks {
  const gmail = createGmailComposeUrl(subject, body);
  const mailto = createMailtoUrl(subject, body);
  const mobile = isMobileDevice();

  return {
    gmail,
    mailto,
    smartHref: mobile ? mailto : gmail,
    target: mobile ? undefined : '_blank',
    rel: mobile ? undefined : 'noopener noreferrer',
  };
}

/**
 * Returns props for HTML anchor (<a>) elements to ensure cross-device compatibility:
 * - Desktop: href is Gmail Compose web URL with target="_blank" and rel="noopener noreferrer".
 * - Mobile: href is mailto URL without target="_blank" (preventing blank about:blank tabs in Mobile Safari/Chrome),
 *   plus an onClick handler that guarantees prompt dispatch to the user's mobile mail client / Gmail app.
 */
export function getSmartEmailLink(subject: string, body: string = ''): SmartEmailLinkProps {
  const { gmail, mailto } = createEmailLinks(subject, body);
  const mobile = isMobileDevice();

  return {
    href: mobile ? mailto : gmail,
    target: mobile ? undefined : '_blank',
    rel: mobile ? undefined : 'noopener noreferrer',
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (isMobileDevice()) {
        e.preventDefault();
        window.location.href = mailto;
      }
    },
  };
}

/**
 * Programmatically triggers the email client in a user-initiated event (e.g. form submission):
 * - Mobile: Direct window.location.href = mailto (avoids popup-blocker issues and immediately triggers the Gmail app/mail client).
 * - Desktop: window.open(gmail, '_blank') to launch Gmail web compose in a new tab.
 */
export function openEmailClient(subject: string, body: string = ''): void {
  const { gmail, mailto } = createEmailLinks(subject, body);
  if (isMobileDevice()) {
    window.location.href = mailto;
  } else {
    const win = window.open(gmail, '_blank', 'noopener,noreferrer');
    if (!win || win.closed || typeof win.closed === 'undefined') {
      window.location.href = gmail;
    }
  }
}

/**
 * Standard pre-formatted inquiries by practice domain
 */
export const INQUIRY_TEMPLATES = {
  general: {
    subject: 'General Inquiry — Eiren Law Office',
    body: `Hello Eiren Law Office,\n\nI would like to make an official inquiry regarding your legal services.\n\nPlease let me know the appropriate next steps.\n\nThank you.`,
  },
  corporate: {
    subject: 'Corporate & Commercial Legal Inquiry',
    body: `Hello Eiren Law Office,\n\nI would like to consult regarding Corporate & Commercial legal services.\n\nPlease let me know the appropriate next steps for an initial discussion.\n\nThank you.`,
  },
  transactions: {
    subject: 'Transaction Advisory Inquiry',
    body: `Hello Eiren Law Office,\n\nI would like to consult regarding Transactions & Investment / M&A legal advisory.\n\nPlease let me know the appropriate next steps for an initial discussion.\n\nThank you.`,
  },
  regulatory: {
    subject: 'Regulatory & Compliance Inquiry',
    body: `Hello Eiren Law Office,\n\nI would like to consult regarding Regulatory & Compliance matters in Indonesia.\n\nPlease let me know the appropriate next steps for an initial discussion.\n\nThank you.`,
  },
  disputes: {
    subject: 'Disputes & Risk Inquiry',
    body: `Hello Eiren Law Office,\n\nI would like to consult regarding Commercial Disputes & Risk Mitigation.\n\nPlease let me know the appropriate next steps for an initial discussion.\n\nThank you.`,
  },
  krisna: {
    subject: 'Legal Counsel Inquiry — Krisna Murti Ardianto',
    body: `Hello Eiren Law Office,\n\nI would like to connect with Managing Partner Krisna Murti Ardianto regarding legal counsel.\n\nThank you.`,
  },
  asrifan: {
    subject: 'Legal Counsel Inquiry — Asrifan Satria Hawinhuda',
    body: `Hello Eiren Law Office,\n\nI would like to connect with Senior Partner Asrifan Satria Hawinhuda regarding legal counsel.\n\nThank you.`,
  },
};
