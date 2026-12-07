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

export function fmtDate(d?: string) {
  if (!d) return '';
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, (m || 1) - 1, day || 1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
