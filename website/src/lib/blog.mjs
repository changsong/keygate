import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_URL } from '../config.mjs';
import { t, url, esc } from './layout.mjs';
import { button, icon, sectionHead, ctaBand } from './components.mjs';
import { renderMarkdown } from './markdown.mjs';

const h = (lang, zh, en) => t(lang, zh, en);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BLOG_DIR = path.resolve(__dirname, '../../content/blog');

const pick = (value, lang, fallback = '') => {
  if (value == null) return fallback;
  if (typeof value === 'string') return value;
  return value[lang] || value.zh || value.en || fallback;
};

export function loadPosts() {
  if (!fs.existsSync(BLOG_DIR)) return [];
  const posts = [];
  for (const entry of fs.readdirSync(BLOG_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(BLOG_DIR, entry.name);
    const metaFile = path.join(dir, 'meta.json');
    const zhFile = path.join(dir, 'zh.md');
    const enFile = path.join(dir, 'en.md');
    if (!fs.existsSync(metaFile) || !fs.existsSync(zhFile) || !fs.existsSync(enFile)) continue;
    let meta;
    try {
      meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    } catch {
      console.warn(`blog: skipping ${entry.name} (invalid meta.json)`);
      continue;
    }
    if (meta.draft) continue;
    const slug = meta.slug || entry.name;
    if (!/^[a-z0-9][a-z0-9-]{0,80}$/.test(slug)) {
      console.warn(`blog: skipping ${entry.name} (bad slug "${slug}")`);
      continue;
    }
    posts.push({
      slug,
      date: meta.date || '',
      tags: Array.isArray(meta.tags) ? meta.tags.filter(Boolean) : [],
      title: meta.title || {},
      description: meta.description || {},
      tldr: meta.tldr || null,
      faq: Array.isArray(meta.faq) ? meta.faq : [],
      image: meta.image && typeof meta.image === 'object' ? meta.image : null,
      diagram: meta.diagram && typeof meta.diagram === 'object' ? meta.diagram : null,
      video: meta.video && typeof meta.video === 'object' ? meta.video : null,
      body: {
        zh: fs.readFileSync(zhFile, 'utf8'),
        en: fs.readFileSync(enFile, 'utf8'),
      },
    });
  }
  return posts.sort((a, b) => (a.date === b.date ? a.slug.localeCompare(b.slug) : a.date < b.date ? 1 : -1));
}

function readingTime(markdown, lang) {
  const text = String(markdown)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*`_|[\]()\-]/g, ' ');
  if (lang === 'en') {
    const words = text.split(/\s+/).filter(Boolean).length;
    return Math.max(1, Math.round(words / 200));
  }
  const cjk = (text.match(/[一-鿿]/g) || []).length;
  const latin = text.replace(/[一-鿿]/g, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(cjk / 300 + latin / 200));
}

function formatDate(lang, iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return iso || '';
  const [y, m, d] = iso.split('-').map(Number);
  if (lang === 'en') {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[m - 1]} ${d}, ${y}`;
  }
  return `${y}年${m}月${d}日`;
}

function plain(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const tagLabel = (tag) =>
  String(tag)
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());

function tldrList(tldr, lang) {
  const value = pick(tldr, lang, '');
  if (!value) return '';
  const items = Array.isArray(value) ? value : [value];
  return `<div class="tldr">
    <div class="tldr-head">${icon('bolt', 16)} ${h(lang, '核心要点 TL;DR', 'TL;DR')}</div>
    <ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
  </div>`;
}

function imageSrc(image, lang) {
  if (!image) return '';
  const src = image.src;
  if (!src) return '';
  return typeof src === 'string' ? src : src[lang] || src.zh || src.en || '';
}

function imageAlt(image, lang, fallback = '') {
  if (!image) return fallback;
  return pick(image.alt, lang, fallback);
}

function postThumb(lang, post) {
  const src = imageSrc(post.image, lang);
  if (!src) return '';
  return `<div class="post-thumb"><img src="${esc(src)}" alt="${esc(
    imageAlt(post.image, lang, pick(post.title, lang)),
  )}" loading="lazy" width="1200" height="630" /></div>`;
}

function articleHero(lang, post) {
  const src = imageSrc(post.image, lang);
  if (!src) return '';
  const credit = post.image.credit ? String(post.image.credit).trim() : '';
  return `<figure class="article-hero">
        <img src="${esc(src)}" alt="${esc(imageAlt(post.image, lang, pick(post.title, lang)))}" width="1200" height="630" fetchpriority="high" />
        ${credit ? `<figcaption>${esc(credit)}</figcaption>` : ''}
      </figure>`;
}

function articleDiagram(lang, post) {
  const langKey = lang === 'en' ? 'en' : 'zh';
  const diagram = post.diagram && post.diagram[langKey];
  if (!diagram || !diagram.src) return '';
  return `<figure class="article-figure">
        <img src="${esc(diagram.src)}" alt="${esc(diagram.alt || diagram.title || '')}" width="1200" loading="lazy" />
      </figure>`;
}

function videoEmbed(lang, video) {
  if (!video || !video.provider || !video.id) return '';
  const title = pick(video.title, lang, h(lang, '相关视频', 'Related video'));
  let src;
  if (video.provider === 'youtube') {
    src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.id)}`;
  } else {
    src = video.id.startsWith('BV')
      ? `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(video.id)}&page=1&high_quality=1&danmaku=0&autoplay=0`
      : `https://player.bilibili.com/player.html?aid=${encodeURIComponent(
          video.id.replace(/^av/i, ''),
        )}&page=1&high_quality=1&danmaku=0&autoplay=0`;
  }
  return `<figure class="article-video">
        <div class="article-video-frame">
          <iframe src="${esc(src)}" title="${esc(title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
        </div>
        ${title ? `<figcaption>${esc(title)}</figcaption>` : ''}
      </figure>`;
}

function relatedPosts(post, allPosts, lang) {
  const scored = allPosts
    .filter((other) => other.slug !== post.slug)
    .map((other) => ({
      post: other,
      score: other.tags.filter((tag) => post.tags.includes(tag)).length,
    }))
    .sort((a, b) => (b.score === a.score ? (a.post.date < b.post.date ? 1 : -1) : b.score - a.score));
  return scored.slice(0, 3).map((item) => item.post);
}

export function postCard(lang, post) {
  const href = url(lang, `/blog/${post.slug}/`);
  return `<article class="post-card">
    ${postThumb(lang, post)}
    <div class="post-meta"><time datetime="${post.date}">${formatDate(lang, post.date)}</time> · ${readingTime(
      post.body[lang === 'en' ? 'en' : 'zh'],
      lang,
    )} ${h(lang, '分钟阅读', 'min read')}</div>
    <h3><a href="${href}">${esc(pick(post.title, lang))}</a></h3>
    <p>${esc(pick(post.description, lang))}</p>
    <div class="post-tags">${post.tags
      .map((tag) => `<span>${esc(tagLabel(tag))}</span>`)
      .join('')}</div>
    <a class="post-link" href="${href}">${h(lang, '阅读全文', 'Read article')} ${icon('arrow', 15)}</a>
  </article>`;
}

export function renderBlogIndex(lang, posts) {
  const count = posts.length;
  const title = h(
    lang,
    '桌面软件授权与开发博客 · UnionUser',
    'Desktop software licensing & development blog · UnionUser',
  );
  const description = h(
    lang,
    '每天一篇：桌面软件技术选型、Electron / Tauri / .NET 开发实践，以及授权、激活、离线验签、订阅与防破解等桌面授权专题。',
    'A daily read on desktop software engineering: stack choices, Electron / Tauri / .NET practices, and licensing, activation, offline verification, subscriptions and anti-piracy.',
  );

  const latest = posts[0];
  const rest = posts.slice(1);

  const body = `
  <section class="docs-hero blog-hero">
    <div class="container">
      <div class="breadcrumbs"><a href="${url(lang, '/')}">${h(lang, '首页', 'Home')}</a><span>/</span><span>${h(lang, '博客', 'Blog')}</span></div>
      <h1>${h(lang, '桌面软件授权与开发博客', 'Desktop licensing & development')}</h1>
      <p>${h(
        lang,
        '聚焦桌面软件的技术选型、开发和授权落地。每天更新，中英双语，覆盖 Electron、Tauri、.NET、Qt 与授权服务器、离线验签、订阅计费等主题。',
        'Focused on desktop stack choices, engineering and licensing in production. Updated daily in both Chinese and English — Electron, Tauri, .NET, Qt, license servers, offline verification and subscriptions.',
      )}</p>
      <div class="hero-actions">
        <a class="btn btn-ghost btn-sm" href="${url(lang, '/blog/feed.xml')}">${h(lang, 'RSS 订阅', 'Subscribe via RSS')}</a>
        ${button(url(lang, '/contact/?plan=trial'), h(lang, '免费试用 UnionUser', 'Try UnionUser free'), 'primary', 'btn-sm')}
      </div>
    </div>
  </section>

  <section class="section">
    <div class="container">
      ${
        count === 0
          ? `<div class="empty-state">${h(lang, '第一篇文章正在路上，很快回来。', 'The first article is on its way. Check back soon.')}</div>`
          : `
      ${latest ? `<a class="featured-post" href="${url(lang, `/blog/${latest.slug}/`)}">
        ${postThumb(lang, latest)}
        <div class="post-meta"><time datetime="${latest.date}">${formatDate(lang, latest.date)}</time> · ${h(lang, '最新', 'Latest')}</div>
        <h2>${esc(pick(latest.title, lang))}</h2>
        <p>${esc(pick(latest.description, lang))}</p>
        <span class="post-link">${h(lang, '阅读全文', 'Read article')} ${icon('arrow', 15)}</span>
      </a>` : ''}
      ${
        rest.length
          ? `<div class="post-grid">${rest.map((post) => postCard(lang, post)).join('')}</div>`
          : ''
      }`
      }
    </div>
  </section>

  ${ctaBand(lang, {
    title: h(lang, '给你的桌面软件加上授权', 'Add licensing to your desktop app'),
    sub: h(
      lang,
      '免费档 1 个产品、100 份许可证，约 30 分钟接入。',
      'Start free with one product and 100 licenses — about 30 minutes to integrate.',
    ),
    primaryLabel: h(lang, '免费开始', 'Start free'),
    primaryHref: url(lang, '/contact/?plan=trial'),
    secondaryLabel: h(lang, '阅读文档', 'Read the docs'),
    secondaryHref: url(lang, '/docs/quickstart/'),
  })}
  `;

  return { title, description, body };
}

export function renderPost(lang, post, allPosts) {
  const isEn = lang === 'en';
  const bodyKey = isEn ? 'en' : 'zh';
  const title = pick(post.title, lang);
  const description = pick(post.description, lang);
  const pageTitle = `${title} · UnionUser`;
  const minutes = readingTime(post.body[bodyKey], lang);
  const ogImage = post.image?.og || null;
  const jsonLd = [];

  jsonLd.push({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: title,
    description,
    datePublished: post.date,
    dateModified: post.date,
    inLanguage: isEn ? 'en' : 'zh-CN',
    author: { '@type': 'Organization', name: 'UnionUser', url: SITE_URL },
    publisher: {
      '@type': 'Organization',
      name: 'UnionUser',
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/assets/logo.svg` },
    },
    mainEntityOfPage: `${SITE_URL}${url(lang, `/blog/${post.slug}/`)}`,
    keywords: post.tags.join(', '),
    ...(ogImage ? { image: `${SITE_URL}${ogImage}` } : {}),
  });

  jsonLd.push({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: h(lang, '首页', 'Home'), item: `${SITE_URL}${url(lang, '/')}` },
      { '@type': 'ListItem', position: 2, name: h(lang, '博客', 'Blog'), item: `${SITE_URL}${url(lang, '/blog/')}` },
      { '@type': 'ListItem', position: 3, name: title },
    ],
  });

  if (post.faq.length) {
    jsonLd.push({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: post.faq.map((item) => ({
        '@type': 'Question',
        name: plain(pick(item.q, lang)),
        acceptedAnswer: { '@type': 'Answer', text: plain(pick(item.a, lang)) },
      })),
    });
  }

  const related = relatedPosts(post, allPosts, lang);

  const body = `
  <article class="blog-article">
    <div class="container article-narrow">
      <div class="breadcrumbs">
        <a href="${url(lang, '/')}">${h(lang, '首页', 'Home')}</a><span>/</span>
        <a href="${url(lang, '/blog/')}">${h(lang, '博客', 'Blog')}</a><span>/</span>
        <span>${esc(title)}</span>
      </div>
      <header class="article-head">
        <h1>${esc(title)}</h1>
        <div class="post-meta">
          <time datetime="${post.date}">${formatDate(lang, post.date)}</time>
          <span>·</span><span>${minutes} ${h(lang, '分钟阅读', 'min read')}</span>
          ${post.tags.length ? `<span>·</span><span class="post-tags">${post.tags
            .map((tag) => `<span>${esc(tagLabel(tag))}</span>`)
            .join('')}</span>` : ''}
        </div>
        <p class="article-lede">${esc(description)}</p>
      </header>
      ${articleHero(lang, post)}
      ${tldrList(post.tldr, lang)}
      ${videoEmbed(lang, post.video)}
      ${articleDiagram(lang, post)}
      <div class="prose">${renderMarkdown(post.body[bodyKey])}</div>
      ${
        post.faq.length
          ? `<section class="article-faq">
        <h2>${h(lang, '常见问题', 'FAQ')}</h2>
        <div class="faq">${post.faq
          .map((item) => `<details><summary>${esc(pick(item.q, lang))}</summary><p>${esc(pick(item.a, lang))}</p></details>`)
          .join('')}</div>
      </section>`
          : ''
      }
      ${
        related.length
          ? `<section class="article-related">
        <h2>${h(lang, '继续阅读', 'Keep reading')}</h2>
        <div class="post-grid">${related.map((item) => postCard(lang, item)).join('')}</div>
      </section>`
          : ''
      }
    </div>
  </article>

  ${ctaBand(lang, {
    title: h(lang, '准备给桌面软件加授权？', 'Ready to license your desktop app?'),
    sub: h(
      lang,
      '免费档 1 个产品、100 份许可证；激活、离线验签、订阅与客户门户开箱即用。',
      'Free for one product and 100 licenses — activation, offline verification, subscriptions and a customer portal out of the box.',
    ),
    primaryLabel: h(lang, '免费开始', 'Start free'),
    primaryHref: url(lang, '/contact/?plan=trial'),
    secondaryLabel: h(lang, '查看定价', 'See pricing'),
    secondaryHref: url(lang, '/pricing/'),
  })}
  `;

  return {
    title: pageTitle,
    description,
    body,
    jsonLd,
    ogType: 'article',
    ogImage,
    headExtra: `<link rel="alternate" type="application/rss+xml" title="UnionUser Blog" href="${SITE_URL}${url(lang, '/blog/feed.xml')}" />`,
  };
}

const rfc822 = (iso) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00Z`) : new Date();
  return Number.isNaN(date.getTime()) ? new Date().toUTCString() : date.toUTCString();
};

export function renderFeed(lang, posts) {
  const items = posts
    .slice(0, 30)
    .map((post) => {
      const link = `${SITE_URL}${url(lang, `/blog/${post.slug}/`)}`;
      return `    <item>
      <title>${esc(pick(post.title, lang))}</title>
      <link>${link}</link>
      <guid isPermaLink="true">${link}</guid>
      <pubDate>${rfc822(post.date)}</pubDate>
      <description>${esc(pick(post.description, lang))}</description>
      ${post.tags.map((tag) => `<category>${esc(tag)}</category>`).join('\n      ')}
    </item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${h(lang, 'UnionUser 桌面软件授权博客', 'UnionUser desktop licensing blog')}</title>
    <link>${SITE_URL}${url(lang, '/blog/')}</link>
    <description>${h(
      lang,
      '桌面软件技术选型、开发与授权专题，每天更新。',
      'Desktop software stack choices, engineering and licensing topics, updated daily.',
    )}</description>
    <language>${lang === 'en' ? 'en' : 'zh-cn'}</language>
${items}
  </channel>
</rss>
`;
}
