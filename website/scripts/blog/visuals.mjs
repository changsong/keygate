// Blog visuals: a hero image (stock photo or generated SVG) and one SVG
// diagram per post. Stock photos come from Pexels when PEXELS_API_KEY is set,
// otherwise from Openverse (CC0 / public domain only). Everything falls back
// to a generated SVG, so the daily job never fails because a photo API is down.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const log = (...args) => console.log('[blog:visuals]', ...args);
const PHOTO_MAX_BYTES = 6 * 1024 * 1024;
const PHOTO_TIMEOUT = 15_000;

const xml = (value) =>
  String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const isZh = (lang) => lang !== 'en';

function wrapZh(text, max) {
  const clean = String(text).replace(/\s+/g, ' ').trim();
  const lines = [];
  for (let i = 0; i < clean.length && lines.length < 4; i += max) lines.push(clean.slice(i, i + max));
  return lines;
}

function wrapWords(text, max) {
  const words = String(text).replace(/\s+/g, ' ').trim().split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    if (!line) line = word;
    else if ((line + ' ' + word).length <= max) line += ' ' + word;
    else {
      lines.push(line);
      line = word;
    }
    if (lines.length === 4) break;
  }
  if (line && lines.length < 4) lines.push(line);
  return lines;
}

const wrap = (text, max, lang) => (isZh(lang) ? wrapZh(text, max) : wrapWords(text, max));

export function renderHeroSvg({ title, tags, lang }) {
  const zh = isZh(lang);
  const lines = wrap(title, zh ? 15 : 26, lang);
  const fontSize = zh ? 52 : 46;
  const lineHeight = zh ? 66 : 58;
  const startY = 340 - ((lines.length - 1) * lineHeight) / 2;
  const label = zh ? '授权基础设施 · 桌面软件' : 'Licensing infrastructure for desktop software';
  const tagList = (Array.isArray(tags) ? tags : []).slice(0, 3);

  const titleText = lines
    .map(
      (line, i) =>
        `<text x="80" y="${Math.round(startY + i * lineHeight)}" font-size="${fontSize}" font-weight="700" fill="#f8fafc" letter-spacing="${zh ? 1 : 0}">${xml(line)}</text>`,
    )
    .join('\n  ');

  let tagX = 80;
  const tagRects = tagList
    .map((tag) => {
      const width = Math.max(84, String(tag).length * 12 + 32);
      const rect = `<rect x="${tagX}" y="548" width="${width}" height="36" rx="18" fill="#ffffff" fill-opacity="0.08" stroke="#ffffff" stroke-opacity="0.16"/><text x="${tagX + width / 2}" y="572" text-anchor="middle" font-size="16" font-weight="600" fill="#c7d2fe">${xml(tag)}</text>`;
      tagX += width + 12;
      return rect;
    })
    .join('\n  ');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="${xml(title)}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0b1220"/>
      <stop offset="0.65" stop-color="#141a33"/>
      <stop offset="1" stop-color="#1e1b4b"/>
    </linearGradient>
    <linearGradient id="stroke" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#818cf8"/>
      <stop offset="1" stop-color="#34d399"/>
    </linearGradient>
    <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M40 0H0V40" fill="none" stroke="#ffffff" stroke-opacity="0.045"/>
    </pattern>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect width="1200" height="630" fill="url(#grid)"/>
  <circle cx="1010" cy="120" r="190" fill="#4f46e5" opacity="0.16"/>
  <circle cx="1110" cy="500" r="230" fill="#10b981" opacity="0.10"/>
  <g transform="translate(960 330)" fill="none" stroke="url(#stroke)" stroke-width="2" opacity="0.55">
    <circle r="148"/>
    <circle r="96"/>
    <circle r="52"/>
    <path d="M0 52v96"/>
  </g>
  <text x="80" y="88" font-size="26" font-weight="700" fill="#a5b4fc" letter-spacing="5">UNIONUSER</text>
  <text x="80" y="128" font-size="20" fill="#94a3b8">${xml(label)}</text>
  ${titleText}
  ${tagRects}
  <text x="80" y="604" font-size="16" fill="#64748b">unionuser.com</text>
</svg>
`;
}

export function normalizeDiagram(spec, lang) {
  if (!spec || typeof spec !== 'object') return null;
  const type = spec.type === 'compare' ? 'compare' : spec.type === 'flow' ? 'flow' : null;
  if (!type) return null;
  const items = (Array.isArray(spec.items) ? spec.items : [])
    .filter((item) => item && item.label)
    .slice(0, type === 'compare' ? 2 : 5)
    .map((item) => ({
      label: String(item.label).trim().slice(0, 40),
      note: String(item.note || '').trim().slice(0, 160),
    }));
  if (items.length < (type === 'compare' ? 2 : 3)) return null;
  const title = String(spec.title || '').trim().slice(0, 48) || (lang === 'en' ? 'How it works' : '核心结构');
  return { type, title, items };
}

function flowSvg(spec, lang) {
  const zh = isZh(lang);
  const items = spec.items;
  const gap = 34;
  const left = 60;
  const boxW = (1200 - left * 2 - gap * (items.length - 1)) / items.length;
  const boxY = 128;
  const boxH = 190;
  const titleFont = 30;
  const boxes = [];
  items.forEach((item, i) => {
    const x = left + i * (boxW + gap);
    const labelLines = wrap(item.label, zh ? 7 : 18, lang).slice(0, 2);
    const noteLines = wrap(item.note, zh ? Math.max(6, Math.floor((boxW - 40) / 15)) : Math.max(8, Math.floor((boxW - 40) / 7.6)), lang).slice(0, 3);
    const labelY = boxY + 78;
    const noteY = labelY + 34;
    boxes.push(`<g>
    <rect x="${x.toFixed(1)}" y="${boxY}" width="${boxW.toFixed(1)}" height="${boxH}" rx="18" fill="#ffffff" stroke="#dbe3ff" stroke-width="1.5"/>
    <rect x="${x.toFixed(1)}" y="${boxY}" width="${boxW.toFixed(1)}" height="6" rx="3" fill="#6366f1"/>
    <circle cx="${(x + 26).toFixed(1)}" cy="${boxY + 34}" r="14" fill="#eef2ff"/>
    <text x="${(x + 26).toFixed(1)}" y="${boxY + 39}" text-anchor="middle" font-size="14" font-weight="700" fill="#4f46e5">${i + 1}</text>
    ${labelLines
      .map(
        (line, k) =>
          `<text x="${(x + boxW / 2).toFixed(1)}" y="${labelY + k * 26}" text-anchor="middle" font-size="${zh ? 20 : 17}" font-weight="700" fill="#0f172a">${xml(line)}</text>`,
      )
      .join('')}
    ${noteLines
      .map(
        (line, k) =>
          `<text x="${(x + boxW / 2).toFixed(1)}" y="${noteY + k * 22}" text-anchor="middle" font-size="14" fill="#64748b">${xml(line)}</text>`,
      )
      .join('')}
  </g>`);
    if (i < items.length - 1) {
      const arrowX = x + boxW + 8;
      const arrowY = boxY + boxH / 2;
      boxes.push(`<path d="M${arrowX} ${arrowY}h${gap - 16}m-7 -7l7 7-7 7" fill="none" stroke="#94a3b8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="420" viewBox="0 0 1200 420" role="img" aria-label="${xml(spec.title)}">
  <rect width="1200" height="420" fill="#f8fafc"/>
  <text x="60" y="66" font-size="${titleFont}" font-weight="700" fill="#0f172a">${xml(spec.title)}</text>
  ${boxes.join('\n  ')}
  <text x="60" y="382" font-size="14" fill="#94a3b8">UnionUser</text>
</svg>
`;
}

function compareSvg(spec, lang) {
  const zh = isZh(lang);
  const panels = spec.items.map((item, i) => {
    const x = i === 0 ? 60 : 630;
    const width = 510;
    const bullets = item.note
      ? item.note.split(/[；;\n]+/).map((line) => line.trim()).filter(Boolean).slice(0, 3)
      : [];
    const bulletText = bullets.length
      ? bullets
          .map((bullet, k) => {
            const lines = wrap(bullet, zh ? 18 : 44, lang).slice(0, 2);
            const baseY = 232 + k * 58;
            return `<circle cx="${x + 34}" cy="${baseY - 5}" r="4" fill="#6366f1"/>${lines
              .map(
                (line, j) =>
                  `<text x="${x + 48}" y="${baseY + j * 21}" font-size="15" fill="#475569">${xml(line)}</text>`,
              )
              .join('')}`;
          })
          .join('')
      : '';
    return `<g>
    <rect x="${x}" y="118" width="${width}" height="286" rx="18" fill="#ffffff" stroke="#dbe3ff" stroke-width="1.5"/>
    <rect x="${x}" y="118" width="${width}" height="8" rx="4" fill="${i === 0 ? '#6366f1' : '#10b981'}"/>
    <text x="${x + width / 2}" y="176" text-anchor="middle" font-size="${zh ? 24 : 21}" font-weight="700" fill="#0f172a">${xml(item.label)}</text>
    ${bulletText}
  </g>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="460" viewBox="0 0 1200 460" role="img" aria-label="${xml(spec.title)}">
  <rect width="1200" height="460" fill="#f8fafc"/>
  <text x="60" y="66" font-size="30" font-weight="700" fill="#0f172a">${xml(spec.title)}</text>
  ${panels.join('\n  ')}
  <text x="60" y="432" font-size="14" fill="#94a3b8">UnionUser</text>
</svg>
`;
}

export function renderDiagramSvg(spec, lang) {
  return spec.type === 'compare' ? compareSvg(spec, lang) : flowSvg(spec, lang);
}

const EXT_BY_TYPE = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

async function downloadImage(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(PHOTO_TIMEOUT) });
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = EXT_BY_TYPE[type];
  if (!ext) return null;
  const length = Number(res.headers.get('content-length') || 0);
  if (length && length > PHOTO_MAX_BYTES) return null;
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 20_000 || buffer.length > PHOTO_MAX_BYTES) return null;
  const hash = createHash('sha256').update(buffer).digest('hex');
  return { buffer, ext, type, hash };
}

async function pexelsPhoto(topic, excluded) {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return null;
  const query = encodeURIComponent([...(topic.tags || []).slice(0, 2), 'technology'].join(' '));
  const res = await fetch(
    `https://api.pexels.com/v1/search?query=${query}&orientation=landscape&size=large&per_page=6`,
    { headers: { Authorization: key }, signal: AbortSignal.timeout(PHOTO_TIMEOUT) },
  );
  if (!res.ok) throw new Error(`pexels ${res.status}`);
  const data = await res.json();
  for (const photo of data.photos || []) {
    if (!photo?.src?.large2x) continue;
    const image = await downloadImage(photo.src.large2x);
    if (image && !excluded.has(image.hash)) {
      return {
        ...image,
        credit: `Photo by ${photo.photographer || 'Pexels'} on Pexels`,
      };
    }
  }
  return null;
}

// Openverse relevance is fuzzy: filter to images whose title/tags at least
// mention something technical, so a CC0 painting never ends up as a hero.
const TECH_HINTS =
  /(comput|software|program|cod(e|ing)|develop|technolog|desktop|laptop|keyboard|server|\bdata\b|network|electron|circuit|office|workspace|screen|digital)/i;

async function openversePhoto(topic, excluded) {
  const queries = [
    [...(topic.tags || []).slice(0, 2), 'software'].join(' '),
    'software development',
    'desktop computer',
  ];
  for (const query of [...new Set(queries)]) {
    const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(query)}&license=cc0,pdm&page_size=20&mature=false`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'UnionUserBot/1.0 (+https://unionuser.com)' },
      signal: AbortSignal.timeout(PHOTO_TIMEOUT),
    });
    if (!res.ok) throw new Error(`openverse ${res.status}`);
    const data = await res.json();
    for (const result of data.results || []) {
      if (!result?.url) continue;
      const hints = [result.title, ...(Array.isArray(result.tags) ? result.tags.map((tag) => tag?.name || tag) : [])].join(' ');
      if (!TECH_HINTS.test(hints)) continue;
      const width = Number(result.width || 0);
      const height = Number(result.height || 0);
      if (width < 1200 || height < 600) continue;
      const ratio = width / height;
      if (ratio < 1.4 || ratio > 2.2) continue;
      const image = await downloadImage(result.url);
      if (image && !excluded.has(image.hash)) {
        return {
          ...image,
          credit: `Photo: ${result.creator || 'Openverse'} · ${String(result.license || 'CC0').toUpperCase()}`,
        };
      }
    }
  }
  return null;
}

async function fetchStockPhoto(topic, excluded) {
  try {
    const photo = await pexelsPhoto(topic, excluded);
    if (photo) return photo;
  } catch (error) {
    log(`pexels failed: ${error.message}`);
  }
  try {
    return await openversePhoto(topic, excluded);
  } catch (error) {
    log(`openverse failed: ${error.message}`);
    return null;
  }
}

function cleanOldFiles(dir) {
  for (const name of fs.readdirSync(dir)) {
    if (/^(hero|diagram)(-[a-z]+)?\.(svg|jpe?g|png|webp)$/i.test(name)) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
}

export function normalizeVideo(video) {
  if (!video || typeof video !== 'object') return null;
  const provider = video.provider === 'youtube' ? 'youtube' : video.provider === 'bilibili' ? 'bilibili' : null;
  const id = String(video.id || '').trim();
  if (!provider || !id) return null;
  if (provider === 'youtube' && !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  if (provider === 'bilibili' && !/^(BV[0-9A-Za-z]{10}|av\d{6,})$/i.test(id)) return null;
  const title = video.title && typeof video.title === 'object'
    ? { zh: String(video.title.zh || '').slice(0, 120), en: String(video.title.en || '').slice(0, 120) }
    : null;
  return { provider, id, title };
}

export async function buildVisuals({ dir, slug, topic, zhDoc, enDoc, excludeHashes = [] }) {
  fs.mkdirSync(dir, { recursive: true });
  cleanOldFiles(dir);
  const visual = { image: null, diagram: null };

  const zhSpec = normalizeDiagram(zhDoc.diagram, 'zh');
  const enSpec = normalizeDiagram(enDoc.diagram, 'en');
  const diagram = {};
  if (zhSpec) {
    const file = `diagram-zh.svg`;
    fs.writeFileSync(path.join(dir, file), renderDiagramSvg(zhSpec, 'zh'), 'utf8');
    diagram.zh = { src: `/blog/${slug}/${file}`, alt: zhSpec.title, title: zhSpec.title };
  }
  if (enSpec) {
    const file = `diagram-en.svg`;
    fs.writeFileSync(path.join(dir, file), renderDiagramSvg(enSpec, 'en'), 'utf8');
    diagram.en = { src: `/blog/${slug}/${file}`, alt: enSpec.title, title: enSpec.title };
  }
  if (diagram.zh || diagram.en) visual.diagram = diagram;

  const photo = await fetchStockPhoto(topic, new Set(excludeHashes));
  if (photo) {
    const file = `hero.${photo.ext}`;
    fs.writeFileSync(path.join(dir, file), photo.buffer);
    visual.image = {
      src: `/blog/${slug}/${file}`,
      alt: { zh: zhDoc.title, en: enDoc.title },
      credit: photo.credit,
      og: `/blog/${slug}/${file}`,
    };
    log(`stock hero: ${file} (${photo.credit})`);
  } else {
    fs.writeFileSync(path.join(dir, 'hero-zh.svg'), renderHeroSvg({ title: zhDoc.title, tags: topic.tags, lang: 'zh' }), 'utf8');
    fs.writeFileSync(path.join(dir, 'hero-en.svg'), renderHeroSvg({ title: enDoc.title, tags: topic.tags, lang: 'en' }), 'utf8');
    visual.image = {
      src: { zh: `/blog/${slug}/hero-zh.svg`, en: `/blog/${slug}/hero-en.svg` },
      alt: { zh: zhDoc.title, en: enDoc.title },
      credit: '',
      og: null,
    };
    log('generated SVG hero');
  }

  return visual;
}
