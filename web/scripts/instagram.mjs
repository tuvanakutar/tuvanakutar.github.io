// Our own Instagram widget: runs before every build (on GitHub).
// You only paste post links in the panel. For every link this script fetches the post's public
// embed page (the same one Instagram gives anyone who embeds a post), reads all the pictures of
// the post – every slide of a slideshow – and saves them into public/ig/ (Instagram's own picture
// links expire). No Instagram key needed.
// If INSTAGRAM_TOKEN is set it is also used for "latest posts" (when no links are pasted).
// If Instagram can't be reached, the pictures already on the live site are kept.
// Writes src/data/instagram.json (used by the site) and public/ig/index.json (used by the panel).
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outJson = join(root, 'src/data/instagram.json');
const outDir = join(root, 'public/ig');
const token = process.env.INSTAGRAM_TOKEN;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const MAX_SLIDES = 20;

export const codeOf = (url = '') => (url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || '';
const read = async (f) => JSON.parse(await readFile(join(root, f), 'utf8'));

async function site() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  // on GitHub: <account>.github.io (it forwards to your own domain once that is connected)
  if (process.env.GITHUB_REPOSITORY_OWNER) return `https://${process.env.GITHUB_REPOSITORY_OWNER.toLowerCase()}.github.io`;
  try { const d = (await readFile(join(root, 'public/CNAME'), 'utf8')).trim(); if (d) return `https://${d}`; } catch {}
  return 'https://tuvkut.github.io';
}

async function wanted() {
  const settings = await read('src/content/settings.json');
  const shop = await read('src/content/shop.json');
  const codes = new Set();
  (settings.instagramPosts || []).forEach((p) => codeOf(p.url) && codes.add(codeOf(p.url)));
  shop.forEach((p) => codeOf(p.ig?.url) && codes.add(codeOf(p.ig.url)));
  return [...codes];
}

async function download(url, file) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!r.ok) return null;
    await writeFile(join(outDir, file), Buffer.from(await r.arrayBuffer()));
    return `/ig/${file}`;
  } catch { return null; }
}

/* Read a post's pictures from its public embed page */
function fromEmbed(html) {
  const key = '"contextJSON":"';
  const at = html.indexOf(key);
  if (at >= 0) {
    let s = '';
    for (let j = at + key.length; j < html.length; j++) {
      const ch = html[j];
      if (ch === '\\') { s += ch + html[j + 1]; j++; continue; }
      if (ch === '"') break;
      s += ch;
    }
    try {
      const m = JSON.parse(JSON.parse(`"${s}"`)).gql_data?.shortcode_media;
      if (m) {
        const kids = m.edge_sidecar_to_children?.edges?.map((e) => e.node) || [];
        const list = (kids.length ? kids : [m]).map((n) => n.display_url).filter(Boolean);
        const alt = (m.edge_media_to_caption?.edges?.[0]?.node?.text || '').replace(/\s+/g, ' ').slice(0, 120);
        if (list.length) return { list, alt };
      }
    } catch {}
  }
  const img = html.match(/class="EmbeddedMediaImage"[^>]*src="([^"]+)"/);
  return img ? { list: [img[1].replace(/&amp;/g, '&')], alt: '' } : null;
}

async function scrape(code) {
  for (const path of [`p/${code}/embed/captioned/`, `p/${code}/embed/`]) {
    try {
      const r = await fetch(`https://www.instagram.com/${path}`, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
      if (!r.ok) continue;
      const got = fromEmbed(await r.text());
      if (got) return got;
    } catch {}
  }
  return null;
}

/* Optional: newest posts through the official API (only if INSTAGRAM_TOKEN exists) */
async function latestFromApi() {
  if (!token) return [];
  try {
    const tk = encodeURIComponent(token);
    let base = 'https://graph.instagram.com/me/media';
    if (!(await fetch(`https://graph.instagram.com/me?fields=id&access_token=${tk}`)).ok) {
      const b = await fetch(`https://graph.facebook.com/v26.0/me/assigned_instagram_accounts?access_token=${tk}`);
      const id = b.ok ? (await b.json()).data?.[0]?.id : null;
      if (!id) return [];
      base = `https://graph.facebook.com/v26.0/${id}/media`;
    }
    const r = await fetch(`${base}?fields=id,caption,media_type,media_url,thumbnail_url,permalink&limit=6&access_token=${tk}`);
    if (!r.ok) return [];
    const out = [];
    for (const m of (await r.json()).data || []) {
      const src = m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url;
      const saved = src && (await download(src, `latest-${m.id}.jpg`));
      if (saved) out.push({ src: saved, href: m.permalink, alt: (m.caption || 'Instagram post').replace(/\s+/g, ' ').slice(0, 120) });
    }
    return out;
  } catch { return []; }
}

const SITE = await site();
let previous = { byCode: {} };
try { const r = await fetch(`${SITE}/ig/index.json`, { cache: 'no-store' }); if (r.ok) previous = await r.json(); } catch {}

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const byCode = {};
let fresh = 0, kept = 0;
for (const code of await wanted()) {
  const got = await scrape(code);
  if (got) {
    const slides = {};
    for (const [i, u] of got.list.slice(0, MAX_SLIDES).entries()) {
      const saved = await download(u, `${code}-${i + 1}.jpg`);
      if (saved) slides[i + 1] = saved;
    }
    if (Object.keys(slides).length) {
      byCode[code] = { href: `https://www.instagram.com/p/${code}/`, count: got.list.length, slides, alt: got.alt };
      fresh++;
      continue;
    }
  }
  // Instagram didn't answer: keep the copy from the live site
  const old = previous.byCode?.[code];
  if (old) {
    const slides = {};
    for (const [n, p] of Object.entries(old.slides || {})) {
      const saved = await download(`${SITE}${p}`, p.split('/').pop());
      if (saved) slides[n] = saved;
    }
    if (Object.keys(slides).length) { byCode[code] = { ...old, slides }; kept++; continue; }
  }
  console.warn(`[instagram] could not get pictures for ${code}`);
}

const latest = await latestFromApi();
const data = { latest, byCode };
await mkdir(dirname(outJson), { recursive: true });
await writeFile(outJson, JSON.stringify(data, null, 2));
await writeFile(join(outDir, 'index.json'), JSON.stringify({ updated: new Date().toISOString(), byCode }));
console.log(`[instagram] ${fresh} posts from Instagram, ${kept} kept from the live site, ${latest.length} latest`);
