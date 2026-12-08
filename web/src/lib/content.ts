// Content layer: the JSON files in src/content/, edited from the panel at /admin.
import { marked } from 'marked';
import settingsJson from '../content/settings.json';
import postsJson from '../content/posts.json';
import projectsJson from '../content/projects.json';
import shopJson from '../content/shop.json';
import mapsJson from '../content/maps.json';
import favoritesJson from '../content/favorites.json';

const byDateDesc = (a: any, b: any) => String(b.date || '').localeCompare(String(a.date || ''));

/** Picture path as stored by the panel ("/uploads/…"), or null. */
export function img(src: any): string | null {
  return typeof src === 'string' && src ? src : null;
}

/** A project's video: an uploaded file (/uploads/x.mp4) or a YouTube / Vimeo / Instagram / TikTok link. */
export function videoOf(url: any): { kind: 'file' | 'iframe'; src: string; ratio: string } | null {
  const u = typeof url === 'string' ? url.trim() : '';
  if (!u) return null;
  if (/\.(mp4|webm|mov|m4v)(\?|#|$)/i.test(u)) return { kind: 'file', src: u, ratio: '4 / 5' };
  let m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
  if (m) return { kind: 'iframe', src: `https://www.youtube-nocookie.com/embed/${m[1]}?rel=0&playsinline=1`, ratio: /shorts\//.test(u) ? '9 / 16' : '16 / 9' };
  m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (m) return { kind: 'iframe', src: `https://player.vimeo.com/video/${m[1]}`, ratio: '16 / 9' };
  m = u.match(/instagram\.com\/(?:[^/]+\/)?(p|reel|reels|tv)\/([\w-]+)/);
  if (m) return { kind: 'iframe', src: `https://www.instagram.com/${m[1] === 'p' ? 'p' : 'reel'}/${m[2]}/embed/`, ratio: '9 / 15' };
  m = u.match(/tiktok\.com\/.*\/video\/(\d+)/);
  if (m) return { kind: 'iframe', src: `https://www.tiktok.com/embed/v2/${m[1]}`, ratio: '9 / 17' };
  return null;
}

export function richText(md: string): string {
  return marked.parse(md || '', { async: false }) as string;
}

export const getSettings = async () => settingsJson as any;
export const getPosts = async (limit = 1000) => [...(postsJson as any[])].sort(byDateDesc).slice(0, limit);
export const getPost = async (slug: string) => (postsJson as any[]).find((p) => p.slug === slug);
export const getProjects = async () => projectsJson as any[];
export const getFavorites = async () => (favoritesJson as any[]).filter((f) => f && (f.name || f.image));
export const getMaps = async () => (mapsJson as any[]).filter((c) => c && c.slug);
export const getMap = async (slug: string) => (mapsJson as any[]).find((c) => c.slug === slug);
// in the order set in the panel (new posts go on top)
export const getShopPosts = async (limit = 1000) => [...(shopJson as any[])].slice(0, limit);

// What scripts/instagram.mjs saved at build time (empty without INSTAGRAM_TOKEN).
const igFiles = import.meta.glob('../data/instagram.json', { eager: true, import: 'default' });
const ig: any = Object.values(igFiles)[0] || {};
const igLatest: any[] = Array.isArray(ig) ? ig : ig.latest || [];
const igByCode: Record<string, any> = ig.byCode || {};
export const codeOf = (url = '') => (url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || '';

/** Instagram section: the posts you pasted in the panel, else your newest 6, else uploaded photos. */
export async function getInstagram(settings: any): Promise<{ src: string; href: string; alt: string }[]> {
  const profile = `https://instagram.com/${settings.instagram || 'tuvanakutar'}`;
  const picked = (settings.instagramPosts || [])
    .map((p: any) => {
      const hit = igByCode[codeOf(p.url)];
      const n = (p.pick && p.pick[0]) || 1;
      const src = img(p.photos?.[n - 1]) || hit?.slides?.[n] || img(p.cover);
      return src ? { src, href: p.url, alt: hit?.alt || 'Instagram post' } : null;
    })
    .filter(Boolean);
  if (picked.length) return picked;
  if (igLatest.length) return igLatest;
  return (settings.instagramPhotos || []).slice(0, 6).filter(Boolean).map((src: string) => ({ src, href: profile, alt: 'Instagram post' }));
}

/** A shop post's pictures: the slides picked from an Instagram post, else the uploaded photos. */
export function shopSlides(post: any): string[] {
  if (post.ig?.url || post.ig?.photos?.length) {
    const hit = igByCode[codeOf(post.ig.url)];
    const picks: number[] = post.ig.pick?.length ? post.ig.pick : [1];
    const got = picks.map((n) => img(post.ig.photos?.[n - 1]) || hit?.slides?.[n]).filter(Boolean);
    if (got.length) return got;
  }
  const list = [...(post.images || []), post.image].filter(Boolean);
  return list.length ? list : [''];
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
