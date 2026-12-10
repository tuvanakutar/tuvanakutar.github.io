// Content layer: the JSON files in src/content/, edited from the panel at /admin.
import { marked } from 'marked';
import settingsJson from '../content/settings.json';
import postsJson from '../content/posts.json';
import projectsJson from '../content/projects.json';
import seriesJson from '../content/series.json';
import shopJson from '../content/shop.json';
import mapsJson from '../content/maps.json';
import favoritesJson from '../content/favorites.json';
import moodJson from '../content/moodboard.json';
import qaJson from '../content/qa.json';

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
// portfolio series (each piece points to one with its "series" id); slug made from the name
export const getSeries = async () => {
  const seen = new Set<string>();
  return (seriesJson as any[]).filter((s) => s && s.id && s.name).map((s) => {
    let base = String(s.slug || s.name).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || s.id, slug = base, n = 2;
    while (seen.has(slug)) slug = `${base}-${n++}`;
    seen.add(slug);
    return { ...s, slug };
  });
};
export const getFavorites = async () => (favoritesJson as any[]).filter((f) => f && (f.name || f.image));
// Picture size (width/height) of a file in public/, read from its header – used to lay out the collage.
import { readFileSync } from 'node:fs';
export function ratioOf(src = ''): number {
  try {
    if (!src.startsWith('/')) return 1;
    const b = readFileSync(new URL(`../../public${src}`, import.meta.url));
    if (b[0] === 0x89 && b[1] === 0x50) return b.readUInt32BE(16) / b.readUInt32BE(20);              // png
    if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {                // webp
      const t = b.toString('ascii', 12, 16);
      if (t === 'VP8X') return (1 + b.readUIntLE(24, 3)) / (1 + b.readUIntLE(27, 3));
      if (t === 'VP8 ') return (b.readUInt16LE(26) & 0x3fff) / (b.readUInt16LE(28) & 0x3fff);
      if (t === 'VP8L') { const n = b.readUInt32LE(21); return (1 + (n & 0x3fff)) / (1 + ((n >> 14) & 0x3fff)); }
    }
    for (let i = 2; i < b.length - 9;) {                                                                // jpeg
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return b.readUInt16BE(i + 7) / b.readUInt16BE(i + 5);
      i += 2 + b.readUInt16BE(i + 2);
    }
  } catch {}
  return 1;
}

// Moodboard: your own photos and pasted pins (in your order), mixed with your newest Pinterest pins.
const pinFiles = import.meta.glob('../data/pins.json', { eager: true, import: 'default' });
const pinData: any = Object.values(pinFiles)[0] || { latest: [], pins: {} };
const pinIdOf = (url = '') => (url.match(/pin\/(?:[^/]*--)?(\d+)/) || [])[1] || (/pin\.it\/|pinterest\./.test(url) ? (() => { let h = 0; for (const c of url.split('?')[0]) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 'u' + h.toString(36); })() : '');
export const getMoodboard = async () => {
  const m: any = moodJson || {};
  const hidden = new Set(m.hidden || []);
  const used = new Set<string>();
  const mine = (m.items || []).map((it: any) => {
    if (it.type === 'pin') {
      const id = pinIdOf(it.url); const p = pinData.pins?.[id];
      if (!p || hidden.has(id)) return null;
      used.add(id);
      return { src: p.src, href: it.url, caption: it.caption || '', alt: p.alt || 'Pin', ratio: ratioOf(p.src) };
    }
    return it.image ? { src: img(it.image), href: it.link || '', caption: it.caption || '', alt: it.caption || 'Moodboard photo', ratio: ratioOf(img(it.image) || '') } : null;
  }).filter(Boolean);
  const feed = m.pinterestAuto === false ? [] : (pinData.latest || []).filter((id: string) => !hidden.has(id) && !used.has(id) && pinData.pins?.[id])
    .map((id: string) => ({ src: pinData.pins[id].src, href: pinData.pins[id].href, caption: '', alt: pinData.pins[id].alt || 'Pin', ratio: ratioOf(pinData.pins[id].src) }));
  // one of yours, then two pins, and so on
  const out: any[] = []; let a = 0, b = 0;
  while (a < mine.length || b < feed.length) {
    if (a < mine.length) out.push(mine[a++]);
    for (let k = 0; k < 2 && b < feed.length; k++) out.push(feed[b++]);
  }
  return out;
};
export const getQA = async () => (qaJson as any[]).filter((q) => q && q.question && q.answer && !q.hidden);
export const getMaps = async () => (mapsJson as any[]).filter((c) => c && c.slug);
export const getMap = async (slug: string) => (mapsJson as any[]).find((c) => c.slug === slug);
// in the order set in the panel (new posts go on top)
const slugify = (t = '') => t.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const shopAll = (() => {
  const seen = new Set<string>();
  return (shopJson as any[]).map((p) => {
    let base = slugify(p.slug || p.caption || '') || String(p.id || 'look').toLowerCase(), s = base, n = 2;
    while (seen.has(s)) s = `${base}-${n++}`;
    seen.add(s);
    return { ...p, slug: s };
  });
})();
export const getShopPosts = async (limit = 1000) => shopAll.slice(0, limit);
export const getShopPost = async (slug: string) => shopAll.find((p) => p.slug === slug);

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
  if (/^\/qa\/?$/.test(url)) return 'qa';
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
