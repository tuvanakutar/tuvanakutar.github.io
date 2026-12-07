// Content layer: the JSON files in src/content/, edited from the panel at /admin.
import { marked } from 'marked';
import settingsJson from '../content/settings.json';
import postsJson from '../content/posts.json';
import projectsJson from '../content/projects.json';
import shopJson from '../content/shop.json';

const byDateDesc = (a: any, b: any) => String(b.date || '').localeCompare(String(a.date || ''));

/** Picture path as stored by the panel ("/uploads/…"), or null. */
export function img(src: any): string | null {
  return typeof src === 'string' && src ? src : null;
}

export function richText(md: string): string {
  return marked.parse(md || '', { async: false }) as string;
}

export const getSettings = async () => settingsJson as any;
export const getPosts = async (limit = 1000) => [...(postsJson as any[])].sort(byDateDesc).slice(0, limit);
export const getPost = async (slug: string) => (postsJson as any[]).find((p) => p.slug === slug);
export const getProjects = async () => projectsJson as any[];
export const getShopPosts = async (limit = 1000) => [...(shopJson as any[])].sort(byDateDesc).slice(0, limit);

/** Instagram posts: our own widget's saved posts (scripts/instagram.mjs), else photos picked in the panel. */
export async function getInstagram(settings: any): Promise<{ src: string; href: string; alt: string; video?: boolean }[]> {
  const profile = `https://instagram.com/${settings.instagram || 'tuvanakutar'}`;
  const files = import.meta.glob('../data/instagram.json', { eager: true, import: 'default' });
  const saved = (Object.values(files)[0] as any[]) || [];
  if (saved.length) return saved;
  return (settings.instagramPhotos || []).slice(0, 6).filter(Boolean).map((src: string) => ({ src, href: profile, alt: 'Instagram post' }));
}

export type Link = { label: string; url?: string; text?: string; value?: string };

const isExternal = (u = '') => /^https?:\/\//.test(u);
/** Attributes for a link: external ones open in a new tab. */
export const linkAttrs = (u = '') => (isExternal(u) ? { href: u, target: '_blank', rel: 'noopener' } : { href: u });

/** Which section a menu/footer link points to, so turning the section off hides the link too. */
function sectionOf(url = '') {
  if (/\/portfolio/.test(url)) return 'portfolio';
  const m = url.match(/#(\w+)/);
  return m ? m[1] : '';
}
export function visible(link: Link, on: Record<string, boolean>) {
  const sec = sectionOf(link.url);
  if (sec === 'about') return on.socials !== false || on.currently !== false;
  return !sec || on[sec] !== false;
}

/** Editable link lists, with defaults built from older settings files. */
export function lists(s: any) {
  const t = s.texts || {};
  const ig = s.instagram ? `https://instagram.com/${s.instagram}` : '';
  const nav: Link[] = s.navLinks ?? [
    { label: t.navPortfolio || 'Portfolio', url: '/portfolio/' },
    { label: t.navJournal || 'Journal', url: '/#journal' },
    { label: t.navShop || 'Shop', url: '/#shop' },
    { label: t.navAbout || 'About', url: '/#about' },
    { label: t.navContact || 'Contact', url: '/#contact' },
    ...(ig ? [{ label: t.navInstagram || 'Instagram', url: ig }] : []),
  ];
  const footer: Link[] = s.footerLinks ?? [
    ...(ig ? [{ label: 'Instagram', url: ig }] : []),
    ...(s.pinterest ? [{ label: 'Pinterest', url: `https://pinterest.com/${s.pinterest}` }] : []),
    { label: t.navContact || 'Contact', url: '/#contact' },
  ];
  const socials: Link[] = s.socialLinks ?? [
    ...(ig ? [{ label: 'Instagram', text: '@' + s.instagram, url: ig }] : []),
    ...(s.pinterest ? [{ label: 'Pinterest', text: '@' + s.pinterest, url: `https://pinterest.com/${s.pinterest}` }] : []),
    { label: t.emailRibbon || 'Email', text: s.email || t.emailRibbonEmpty || '', url: s.email ? `mailto:${s.email}` : '/#contact' },
  ];
  const c = s.currently || {};
  const currently: Link[] = s.currentlyItems ?? [
    { label: t.labelReading || 'Reading', value: c.reading },
    { label: t.labelSewing || 'Sewing', value: c.sewing },
    { label: t.labelWearing || 'Wearing', value: c.wearing },
    { label: t.labelListening || 'Listening', value: c.listening },
  ];
  return {
    nav: nav.filter((l) => l.label),
    footer: footer.filter((l) => l.label),
    socials: socials.filter((l) => l.label),
    currently: currently.filter((l) => l.label && l.value),
  };
}

export function fmtDate(d?: string) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, (m || 1) - 1, day || 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
