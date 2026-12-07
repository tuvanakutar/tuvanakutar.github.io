// Our own Instagram widget: runs before every build.
// Reads the latest posts from the Instagram API with INSTAGRAM_TOKEN,
// downloads the pictures into public/ig/ (Instagram's own picture links expire)
// and writes src/data/instagram.json for the site to show in polaroids.
// Without a token it writes an empty list and the site uses the photos picked in the CMS.
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outJson = join(root, 'src/data/instagram.json');
const outDir = join(root, 'public/ig');
const token = process.env.INSTAGRAM_TOKEN;
const COUNT = 6;

async function save(list) {
  await mkdir(dirname(outJson), { recursive: true });
  await writeFile(outJson, JSON.stringify(list, null, 2));
}

if (!token) {
  console.log('[instagram] no INSTAGRAM_TOKEN, skipping');
  await save([]);
  process.exit(0);
}

try {
  const fields = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp';
  const res = await fetch(`https://graph.instagram.com/me/media?fields=${fields}&limit=${COUNT * 2}&access_token=${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error(`Instagram API ${res.status}: ${await res.text()}`);
  const { data = [] } = await res.json();

  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  const posts = [];
  for (const p of data) {
    if (posts.length >= COUNT) break;
    const pic = p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url;
    if (!pic) continue;
    const r = await fetch(pic);
    if (!r.ok) continue;
    const file = `${p.id}.jpg`;
    await writeFile(join(outDir, file), Buffer.from(await r.arrayBuffer()));
    posts.push({
      src: `/ig/${file}`,
      href: p.permalink,
      alt: (p.caption || 'Instagram post').replace(/\s+/g, ' ').slice(0, 120),
      video: p.media_type === 'VIDEO',
      date: p.timestamp,
    });
  }
  await save(posts);
  console.log(`[instagram] saved ${posts.length} posts`);
} catch (e) {
  // Never break the site because of Instagram: fall back to the CMS photos.
  console.warn('[instagram] could not load posts:', e.message);
  await save([]);
}
