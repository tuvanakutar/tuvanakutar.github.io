// Our own Instagram widget: runs before every build.
// With INSTAGRAM_TOKEN it reads your posts from Instagram's API and downloads the pictures
// into public/ig/ (Instagram's own picture links expire), then writes src/data/instagram.json:
//   latest  – your newest 6 posts (used when you haven't picked posts in the panel)
//   byCode  – every post you pasted a link to in the panel (Instagram section or Shop the post),
//             with the slides you picked from a slideshow post.
// Without a token it writes empty data and the site uses the photos you uploaded in the panel.
import { mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outJson = join(root, 'src/data/instagram.json');
const outDir = join(root, 'public/ig');
const token = process.env.INSTAGRAM_TOKEN;
const FIELDS = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,children{media_type,media_url,thumbnail_url}';

export const codeOf = (url = '') => (url.match(/instagram\.com\/(?:[^/]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/) || [])[1] || '';

async function save(data) {
  await mkdir(dirname(outJson), { recursive: true });
  await writeFile(outJson, JSON.stringify(data, null, 2));
}

async function wanted() {
  const read = async (f) => JSON.parse(await readFile(join(root, 'src/content', f), 'utf8'));
  const settings = await read('settings.json');
  const shop = await read('shop.json');
  const want = new Map(); // code -> set of slide numbers (empty = first only)
  const add = (url, pick) => {
    const c = codeOf(url);
    if (!c) return;
    const s = want.get(c) || new Set();
    (pick && pick.length ? pick : [1]).forEach((n) => s.add(+n));
    want.set(c, s);
  };
  (settings.instagramPosts || []).forEach((p) => add(p.url, p.pick?.slice(0, 1)));
  shop.forEach((p) => p.ig?.url && add(p.ig.url, p.ig.pick));
  return want;
}

async function download(url, file) {
  const r = await fetch(url);
  if (!r.ok) return null;
  await writeFile(join(outDir, file), Buffer.from(await r.arrayBuffer()));
  return `/ig/${file}`;
}

const pic = (m) => (m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url);
// Works with both kinds of Instagram key: "Instagram login" (graph.instagram.com)
// and the newer "Unified login" (graph.facebook.com + your Instagram account id).
async function mediaBase(tok) {
  const a = await fetch(`https://graph.instagram.com/me?fields=id&access_token=${encodeURIComponent(tok)}`);
  if (a.ok) return 'https://graph.instagram.com/me/media';
  const b = await fetch(`https://graph.facebook.com/v26.0/me/assigned_instagram_accounts?access_token=${encodeURIComponent(tok)}`);
  if (!b.ok) throw new Error(`Instagram key not accepted (${a.status}/${b.status})`);
  const id = (await b.json()).data?.[0]?.id;
  if (!id) throw new Error('No Instagram account is shared with this key');
  return `https://graph.facebook.com/v26.0/${id}/media`;
}
const slidesOf = (m) => (m.children?.data?.length ? m.children.data : [m]);

if (!token) {
  console.log('[instagram] no INSTAGRAM_TOKEN, skipping');
  await save({ latest: [], byCode: {} });
  process.exit(0);
}

try {
  const want = await wanted();
  const found = new Map();
  const all = [];
  let next = `${await mediaBase(token)}?fields=${encodeURIComponent(FIELDS)}&limit=50&access_token=${encodeURIComponent(token)}`;
  for (let page = 0; next && page < 20; page++) {
    const res = await fetch(next);
    if (!res.ok) throw new Error(`Instagram API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    for (const m of body.data || []) {
      all.push(m);
      const c = codeOf(m.permalink);
      if (want.has(c)) found.set(c, m);
    }
    if (all.length >= 6 && [...want.keys()].every((c) => found.has(c))) break;
    next = body.paging?.next;
  }

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const latest = [];
  for (const m of all) {
    if (latest.length >= 6) break;
    const src = pic(m) || pic(slidesOf(m)[0]);
    const saved = src && (await download(src, `${m.id}.jpg`));
    if (saved) latest.push({ src: saved, href: m.permalink, alt: (m.caption || 'Instagram post').replace(/\s+/g, ' ').slice(0, 120) });
  }

  const byCode = {};
  for (const [code, picks] of want) {
    const m = found.get(code);
    if (!m) { console.warn(`[instagram] post ${code} not found on your account`); continue; }
    const slides = slidesOf(m);
    const out = {};
    for (const n of picks) {
      const s = slides[n - 1];
      const src = s && pic(s);
      const saved = src && (await download(src, `${code}-${n}.jpg`));
      if (saved) out[n] = saved;
    }
    byCode[code] = { href: m.permalink, count: slides.length, slides: out, alt: (m.caption || '').replace(/\s+/g, ' ').slice(0, 120) };
  }

  await save({ latest, byCode });
  console.log(`[instagram] ${latest.length} latest, ${Object.keys(byCode).length} picked posts`);
} catch (e) {
  // Never break the site because of Instagram.
  console.warn('[instagram] could not load posts:', e.message);
  await save({ latest: [], byCode: {} });
}
