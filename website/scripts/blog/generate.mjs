#!/usr/bin/env node
// Generates one bilingual blog post per day from the topic queue.
// Env: DEEPSEEK_API_KEY (required), DEEPSEEK_MODEL (default deepseek-chat),
//      PEXELS_API_KEY (optional stock photos; Openverse is the keyless fallback).
// Flags: --force (ignore today's existing post), --dry-run (no writes),
//        --slug=<slug> (rewrite an existing post in place, keeping date and URL).
// A topic may pin a whitelisted video:
//   "video": { "provider": "youtube"|"bilibili", "id": "...", "title": { "zh": "...", "en": "..." } }

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildVisuals, normalizeVideo } from './visuals.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEBSITE = path.resolve(__dirname, '../..');
const CONTENT = path.join(WEBSITE, 'content', 'blog');
const TOPICS_FILE = path.join(__dirname, 'topics.json');
const API = 'https://api.deepseek.com/chat/completions';

const API_KEY = process.env.DEEPSEEK_API_KEY || '';
const MODEL = process.env.DEEPSEEK_MODEL || 'deepseek-chat';
const ARGS = process.argv.slice(2);
const FORCE = process.env.BLOG_FORCE === '1' || ARGS.includes('--force');
const DRY = process.env.BLOG_DRY_RUN === '1' || ARGS.includes('--dry-run');
const SLUG_EQ = ARGS.find((arg) => arg.startsWith('--slug='));
const SLUG_IDX = ARGS.indexOf('--slug');
const REWRITE_SLUG = SLUG_EQ ? SLUG_EQ.slice('--slug='.length) : SLUG_IDX >= 0 ? ARGS[SLUG_IDX + 1] : null;

const log = (...args) => console.log('[blog]', ...args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const beijingDate = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const zhChars = (text) => (String(text).match(/[一-鿿]/g) || []).length;
const enWords = (text) => String(text).replace(/```[\s\S]*?```/g, ' ').split(/\s+/).filter(Boolean).length;

function existingPosts() {
  if (!fs.existsSync(CONTENT)) return [];
  const posts = [];
  for (const entry of fs.readdirSync(CONTENT, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    try {
      posts.push(JSON.parse(fs.readFileSync(path.join(CONTENT, entry.name, 'meta.json'), 'utf8')));
    } catch {
      // ignore incomplete directories
    }
  }
  return posts;
}

function usedHeroHashes(exceptSlug) {
  const hashes = [];
  if (!fs.existsSync(CONTENT)) return hashes;
  for (const entry of fs.readdirSync(CONTENT, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === exceptSlug) continue;
    for (const name of fs.readdirSync(path.join(CONTENT, entry.name))) {
      if (!/^hero\.(jpe?g|png|webp)$/i.test(name)) continue;
      hashes.push(createHash('sha256').update(fs.readFileSync(path.join(CONTENT, entry.name, name))).digest('hex'));
    }
  }
  return hashes;
}

function pickTopic(posts) {
  const topics = JSON.parse(fs.readFileSync(TOPICS_FILE, 'utf8'));
  const used = new Set(posts.map((post) => post.topicId).filter(Boolean));
  return { topics, topic: topics.find((item) => !used.has(item.id)) || null, usedCount: used.size };
}

async function inspiration(tags) {
  const titles = [];
  const queries = [tags.slice(0, 2).join(' '), 'desktop app licensing'];
  for (const query of queries) {
    try {
      const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=6`;
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (res.ok) {
        const data = await res.json();
        for (const hit of data.hits || []) if (hit.title) titles.push(hit.title);
      }
    } catch (error) {
      log(`hn search failed (${query}): ${error.name}`);
    }
  }
  try {
    const tag = (tags[0] || 'programming').replace(/[^a-z0-9]/gi, '');
    const res = await fetch(`https://dev.to/api/articles?tag=${encodeURIComponent(tag)}&top=7&per_page=6`, {
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const data = await res.json();
      for (const article of Array.isArray(data) ? data : []) if (article.title) titles.push(article.title);
    }
  } catch (error) {
    log(`dev.to fetch failed: ${error.name}`);
  }
  return [...new Set(titles)].slice(0, 10);
}

async function chat(messages, { maxTokens = 4000, temperature = 1.1 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({
          model: MODEL,
          messages,
          temperature,
          max_tokens: maxTokens,
          response_format: { type: 'json_object' },
        }),
        signal: AbortSignal.timeout(180_000),
      });
      if (res.ok) {
        const data = await res.json();
        return data.choices?.[0]?.message?.content || '';
      }
      const text = await res.text();
      lastError = new Error(`DeepSeek ${res.status}: ${text.slice(0, 300)}`);
      if (res.status !== 429 && res.status < 500) throw lastError;
    } catch (error) {
      lastError = error;
      if (error.message?.startsWith('DeepSeek ')) throw error;
    }
    log(`api attempt ${attempt} failed: ${lastError.message}`);
    await sleep(2000 * 2 ** attempt);
  }
  throw lastError;
}

function parseJson(text) {
  const trimmed = String(text).trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '');
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error('no JSON object in model output');
  return JSON.parse(trimmed.slice(start, end + 1));
}

function normalizeBody(body) {
  return String(body)
    .replace(/^```(?:markdown|md)\s*/i, '')
    .replace(/```\s*$/i, '')
    .replace(/^#\s+.*$/m, '')
    .trim();
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function checkZh(doc) {
  assert(doc.title && doc.title.length >= 8, 'zh title too short');
  assert(doc.description && doc.description.length >= 40, 'zh description too short');
  assert(Array.isArray(doc.tldr) && doc.tldr.length >= 3, 'zh tldr needs 3 items');
  assert(typeof doc.body === 'string' && doc.body.startsWith('## '), 'zh body must start with ##');
  assert(zhChars(doc.body) >= 1000, `zh body too short (${zhChars(doc.body)} chars)`);
  assert(Array.isArray(doc.faq) && doc.faq.length >= 2, 'zh faq needs 2+ items');
  for (const item of doc.faq) assert(item.q && item.a, 'zh faq item missing q/a');
}

function checkEn(doc) {
  assert(doc.title && doc.title.split(/\s+/).length >= 4, 'en title too short');
  assert(doc.description && enWords(doc.description) >= 15, 'en description too short');
  assert(Array.isArray(doc.tldr) && doc.tldr.length >= 3, 'en tldr needs 3 items');
  assert(typeof doc.body === 'string' && doc.body.startsWith('## '), 'en body must start with ##');
  assert(enWords(doc.body) >= 450, `en body too short (${enWords(doc.body)} words)`);
  assert(Array.isArray(doc.faq) && doc.faq.length >= 2, 'en faq needs 2+ items');
}

const LINKS_ZH = `可用内链（按需自然嵌入 1-3 个）：
- /use-cases/desktop-app-licensing/ 桌面软件授权方案
- /docs/quickstart/ 快速开始
- /docs/guides/javascript/ JS 接入示例
- /pricing/ 定价`;

function zhPrompt(topic, titles) {
  return `请写一篇面向桌面软件开发者的中文技术文章。

主题：${topic.zh}
写作角度：${topic.angle}
标签：${topic.tags.join(', ')}

要求：
1. 目标读者是正在开发或商业化桌面软件的工程师、独立开发者、技术型创始人。
2. 输出严格 JSON，字段：title, description, tldr, body, faq。
   - title：18-36 个汉字，具体、有信息量，不要标题党。
   - description：110-160 个汉字，说明文章解决什么问题，用作 meta description。
   - tldr：3 条，每条 15-40 个汉字的要点。
   - body：Markdown 正文，1400-2000 汉字。以 "## " 二级标题开头，3-5 个二级小节，每节 2-4 段；至少包含一个 Markdown 表格、一个代码块（js/ts/rust 等合适语言）或一个列表；可用 ### 三级标题。不要写 H1，不要写 FAQ 章节，不要写 TL;DR 章节（这两项由字段单独提供）。
   - faq：3 个问答，q 为问题，a 为 40-120 字回答。
   - diagram：可选，若文章结构适合用一张示意图表达，给出 {type, title, items}。
     - type："flow"（3-5 个按顺序的步骤或组件）或 "compare"（恰好 2 个方案的对比）。
     - title：8-16 个汉字的图标题（例如「离线激活流程」）。
     - items：flow 每项 {label: ≤10 字, note: ≤36 字}；compare 每项 {label: ≤14 字, note: 2-3 个短句用「；」分隔，每句 ≤28 字}。
     表达不了就省略 diagram 字段，不要硬凑。
3. 内容具体、可落地：给出结构、代码片段、参数选择、边界条件与取舍；避免空泛口号和营销腔。
4. 不要提及任何具体文章、作者或来源；不要编造统计数据。
5. ${LINKS_ZH}
6. 全部使用简体中文，术语保留英文原文（如 token、Ed25519、webhook）。

参考以下近期热门标题（仅用于理解读者关注点，不要照抄，也不要提到它们）：
${titles.map((title) => `- ${title}`).join('\n')}

只输出 JSON，不要输出 Markdown 代码围栏或任何解释。`;
}

function enPrompt(zhPost) {
  return `You are an English technical writer on the same team. Rewrite the Chinese draft below into idiomatic English — not a literal translation. Keep the same structure and depth, but write for English-speaking desktop developers.

Chinese draft (JSON):
${JSON.stringify(zhPost)}

Requirements:
1. Output strict JSON with fields: title, description, tldr, body, faq, diagram.
   - title: 6-12 English words, specific and informative, no clickbait.
   - description: 20-32 English words for the meta description.
   - tldr: 3 bullets, 8-20 words each.
   - body: Markdown, roughly 800-1200 English words, same structure as the Chinese draft (3-5 "## " sections, keep the table and code block). No H1, no FAQ or TL;DR sections.
   - faq: 3 items matching the Chinese draft, answers in 1-3 sentences.
   - diagram: if the Chinese draft has one, translate it and keep the same type and item count; title under 6 words, labels under 4 words, notes one short clause. Omit the field if the draft has no diagram.
2. Internal links must use the English site paths: /en/use-cases/desktop-app-licensing/, /en/docs/quickstart/, /en/docs/guides/javascript/, /en/pricing/.
3. Do not mention sources and do not invent statistics.

Output JSON only.`;
}

function merge(zhDoc, enDoc, topic, date, titles) {
  const faq = zhDoc.faq.slice(0, 3).map((item, index) => ({
    q: { zh: item.q, en: enDoc.faq[index]?.q || item.q },
    a: { zh: item.a, en: enDoc.faq[index]?.a || item.a },
  }));
  return {
    slug: topic.slug,
    date,
    topicId: topic.id,
    tags: topic.tags,
    title: { zh: zhDoc.title.trim(), en: enDoc.title.trim() },
    description: { zh: zhDoc.description.trim(), en: enDoc.description.trim() },
    tldr: { zh: zhDoc.tldr.slice(0, 3), en: enDoc.tldr.slice(0, 3) },
    faq,
    video: normalizeVideo(topic.video),
    inspiration: titles,
  };
}

async function main() {
  if (!API_KEY) {
    console.error('DEEPSEEK_API_KEY is not set');
    process.exit(1);
  }
  const today = beijingDate();
  const posts = existingPosts();
  const rewrite = REWRITE_SLUG ? posts.find((post) => post.slug === REWRITE_SLUG) : null;
  if (REWRITE_SLUG && !rewrite) {
    console.error(`no existing post with slug "${REWRITE_SLUG}"`);
    process.exit(1);
  }
  if (!REWRITE_SLUG && !FORCE && posts.some((post) => post.date === today)) {
    log(`a post for ${today} already exists, skipping`);
    return;
  }

  let topic;
  if (rewrite) {
    const topics = JSON.parse(fs.readFileSync(TOPICS_FILE, 'utf8'));
    topic =
      topics.find((item) => item.id === rewrite.topicId) ||
      topics.find((item) => item.slug === rewrite.slug) || {
        id: rewrite.topicId || rewrite.slug,
        slug: rewrite.slug,
        tags: Array.isArray(rewrite.tags) ? rewrite.tags : [],
        zh: rewrite.title?.zh || rewrite.slug,
        en: rewrite.title?.en || rewrite.slug,
        angle: '',
      };
    log(`rewriting: ${rewrite.slug} (date ${rewrite.date || today})`);
  } else {
    const picked = pickTopic(posts);
    topic = picked.topic;
    if (!topic) {
      log(`all ${picked.topics.length} topics used (${picked.usedCount} posts); add more topics to topics.json`);
      return;
    }
    log(`topic: ${topic.id} (${picked.usedCount}/${picked.topics.length} used)`);
  }
  const date = rewrite ? rewrite.date || today : today;

  const titles = await inspiration(topic.tags);
  log(`inspiration: ${titles.length} headlines`);

  let zhDoc;
  let enDoc;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const content = await chat([
      { role: 'system', content: '你是一名务实、具体的桌面软件技术作者，输出严格 JSON。' },
      { role: 'user', content: zhPrompt(topic, titles) },
    ]);
    zhDoc = parseJson(content);
    zhDoc.body = normalizeBody(zhDoc.body);
    try {
      checkZh(zhDoc);
      break;
    } catch (error) {
      log(`zh validation failed (attempt ${attempt}): ${error.message}`);
      if (attempt === 2) throw error;
    }
  }

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const content = await chat([
      {
        role: 'system',
        content: 'You write precise technical articles for desktop software developers. Output strict JSON.',
      },
      { role: 'user', content: enPrompt(zhDoc) },
    ]);
    enDoc = parseJson(content);
    enDoc.body = normalizeBody(enDoc.body);
    try {
      checkEn(enDoc);
      break;
    } catch (error) {
      log(`en validation failed (attempt ${attempt}): ${error.message}`);
      if (attempt === 2) throw error;
    }
  }

  const meta = merge(zhDoc, enDoc, topic, date, titles);
  log(`zh: ${zhChars(zhDoc.body)} chars, en: ${enWords(enDoc.body)} words`);

  if (DRY) {
    log(`diagram: ${JSON.stringify({ zh: zhDoc.diagram || null, en: enDoc.diagram || null })}`);
    log('dry run, not writing files');
    console.log(JSON.stringify(meta, null, 2));
    return;
  }

  const dir = path.join(CONTENT, topic.slug);
  fs.mkdirSync(dir, { recursive: true });
  try {
    const visual = await buildVisuals({
      dir,
      slug: topic.slug,
      topic,
      zhDoc,
      enDoc,
      excludeHashes: usedHeroHashes(topic.slug),
    });
    if (visual.image) meta.image = visual.image;
    if (visual.diagram) meta.diagram = visual.diagram;
  } catch (error) {
    log(`visuals failed, publishing text only: ${error.message}`);
  }
  fs.writeFileSync(path.join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'zh.md'), `${zhDoc.body.trim()}\n`, 'utf8');
  fs.writeFileSync(path.join(dir, 'en.md'), `${enDoc.body.trim()}\n`, 'utf8');
  log(`wrote ${path.relative(WEBSITE, dir)}`);
}

main().catch((error) => {
  console.error('[blog] generation failed:', error.message);
  process.exit(1);
});
