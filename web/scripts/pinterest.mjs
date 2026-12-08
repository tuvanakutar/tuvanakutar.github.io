// Moodboard: runs before every build (on GitHub).
// Reads your newest pins from Pinterest's public RSS feed (pinterest.com/<you>/feed.rss) and the
// pins whose links you pasted in the panel (through Pinterest's public oEmbed endpoint), then saves
// the pictures into public/pins/ so the site doesn't depend on Pinterest's links.
// If Pinterest can't be reached, the pictures already on the live site are kept.
// Writes src/data/pins.json (used by the site) and public/pins/index.json (used by the panel).
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outJson = join(root, 'src/data/pins.json');
const outDir = join(root, 'public/pins');
const read = async (f) => { try { return JSON.parse(await readFile(join(root, f), 'utf8')); } catch { return null; } };

async function site() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  if (process.env.GITHUB_REPOSITORY_OWNER) return `https://${process.env.GITHUB_REPOSITORY_OWNER.toLowerCase()}.github.io`;
  return 'https://tuvanakutar.github.io';
}
const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 'u' + h.toString(36); };
export const pinId = (url = '') => (url.match(/pin\/(?:[^/]*--)?(\d+)/) || [])[1] || (/pin\.it\/|pinterest\./.test(url) ? hash(url.split('?')[0]) : '');
const big = (u) => u.replace(/\/(\d+x|originals)\//, '/736x/');
const decode = (s = '') => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");

async function download(url, file) {
  try {
    const r = await fetch(url);
    if (!r.ok || !/^image\//.test(r.headers.get('content-type') || '')) return null;
    await writeFile(join(outDir, file), Buffer.from(await r.arrayBuffer()));
    return `/pins/${file}`;
  } catch { return null; }
}

const settings = (await read('src/content/settings.json')) || {};
const mood = (await read('src/content/moodboard.json')) || {};
const user = String(mood.pinterestUser || settings.pinterest || '').replace(/^@/, '').trim();
const count = Math.max(0, Math.min(60, +mood.pinterestCount || 24));
const notes = [];

/* newest pins from the public RSS feed */
async function feed() {
  if ((!user && !mood.pinterestBoard) || mood.pinterestAuto === false || !count) return [];
  try {
    // a board link (pinterest.com/<you>/<board>/) shows that board; otherwise your newest pins
    const board = (String(mood.pinterestBoard || '').match(/pinterest\.[a-z.]+\/([^/?#]+)\/([^/?#]+)/) || []);
    const url = board[2] ? `https://www.pinterest.com/${board[1]}/${board[2]}.rss` : `https://www.pinterest.com/${encodeURIComponent(user)}/feed.rss`;
    const r = await fetch(url, { headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
    notes.push(`rss:${r.status}`);
    if (!r.ok) return [];
    const xml = await r.text();
    return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
      const it = m[1];
      const link = decode((it.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '').trim();
      const desc = decode((it.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '');
      const img = (desc.match(/<img[^>]+src="([^"]+)"/) || [])[1];
      const title = decode((it.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '').trim();
      return img && pinId(link) ? { id: pinId(link), href: link, img: big(img), alt: title } : null;
    }).filter(Boolean).slice(0, count);
  } catch (e) { notes.push(`rss:err:${e.message}`); return []; }
}

/* single pins pasted in the panel */
async function oembed(url) {
  try {
    const r = await fetch(`https://www.pinterest.com/oembed.json?url=${encodeURIComponent(url)}`);
    if (!r.ok) { notes.push(`oembed:${pinId(url)}:${r.status}`); return null; }
    const j = await r.json();
    return j.thumbnail_url ? { id: pinId(url), href: url, img: big(j.thumbnail_url), alt: j.title || '' } : null;
  } catch (e) { notes.push(`oembed:err:${e.message}`); return null; }
}

const SITE = await site();
let previous = { pins: {} };
try { const r = await fetch(`${SITE}/pins/index.json`, { cache: 'no-store' }); if (r.ok) previous = await r.json(); } catch {}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const pins = {};      // id -> { src, href, alt }
const latest = [];    // ids from the feed, newest first
async function keep(p) {
  if (!p?.id || pins[p.id]) return !!pins[p.id];
  const saved = await download(p.img, `${p.id}.jpg`);
  if (saved) { pins[p.id] = { src: saved, href: p.href, alt: p.alt }; return true; }
  return false;
}
async function fromLive(id) {
  const old = previous.pins?.[id];
  if (!old || pins[id]) return !!pins[id];
  const saved = await download(`${SITE}${old.src}`, `${id}.jpg`);
  if (saved) pins[id] = { ...old, src: saved };
  return !!saved;
}

for (const p of await feed()) if (await keep(p)) latest.push(p.id);
if (!latest.length) for (const id of previous.latest || []) if (await fromLive(id)) latest.push(id);

for (const it of mood.items || []) {
  if (it.type !== 'pin' || !it.url) continue;
  const id = pinId(it.url);
  if (!id || pins[id]) continue;
  if (!(await keep(await oembed(it.url)))) await fromLive(id);
}

await mkdir(dirname(outJson), { recursive: true });
await writeFile(outJson, JSON.stringify({ latest, pins }, null, 2));
await writeFile(join(outDir, 'index.json'), JSON.stringify({ updated: new Date().toISOString(), latest, pins, notes }));
console.log(`[pinterest] ${latest.length} pins from the feed, ${Object.keys(pins).length} saved`, notes.join(' '));
