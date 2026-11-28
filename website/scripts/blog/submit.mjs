#!/usr/bin/env node
// Submits recent blog URLs to Baidu, IndexNow (Bing/Yandex) and optionally
// Google's Indexing API.
// Env: BAIDU_PUSH_URL (full endpoint incl. token, optional),
//      INDEXNOW_KEY (optional; otherwise read from website/static/<key>.txt),
//      GOOGLE_SA_JSON (path to service account JSON, optional),
//      SITE_URL, BLOG_SUBMIT_DAYS (default 2), BLOG_SKIP_VERIFY=1, BLOG_DRY_RUN=1.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEBSITE = path.resolve(__dirname, '../..');
const CONTENT = path.join(WEBSITE, 'content', 'blog');
const STATE_FILE = path.join(CONTENT, '.submitted.json');
const SITE = (process.env.SITE_URL || 'https://unionuser.com').replace(/\/$/, '');
const BAIDU = process.env.BAIDU_PUSH_URL || '';
const GOOGLE_SA = process.env.GOOGLE_SA_JSON || '';
const DAYS_BACK = Math.max(1, Number(process.env.BLOG_SUBMIT_DAYS || 2));
const SKIP_VERIFY = process.env.BLOG_SKIP_VERIFY === '1';
const DRY = process.env.BLOG_DRY_RUN === '1' || process.argv.includes('--dry-run');

const log = (...args) => console.log('[submit]', ...args);

function beijingDate() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}

function daysAgo(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - days);
  return value.toISOString().slice(0, 10);
}

function readPosts() {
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

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(state) {
  if (DRY) return;
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

function indexNowKey() {
  if (process.env.INDEXNOW_KEY) return process.env.INDEXNOW_KEY.trim();
  const dir = path.join(WEBSITE, 'static');
  if (!fs.existsSync(dir)) return '';
  const file = fs.readdirSync(dir).find((name) => /^[a-f0-9]{32}\.txt$/.test(name));
  return file ? file.replace(/\.txt$/, '') : '';
}

async function verifyLive(urls) {
  if (SKIP_VERIFY) return urls;
  const live = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
      if (res.ok) live.push(url);
      else log(`skip (HTTP ${res.status}): ${url}`);
    } catch (error) {
      log(`skip (${error.name}): ${url}`);
    }
  }
  return live;
}

async function pushBaidu(urls) {
  if (!BAIDU) {
    log('Baidu skipped: BAIDU_PUSH_URL not set');
    return [];
  }
  const batch = urls.slice(0, 10);
  const res = await fetch(BAIDU, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: batch.join('\n'),
    signal: AbortSignal.timeout(20_000),
  });
  const text = (await res.text()).trim();
  if (!res.ok) throw new Error(`Baidu HTTP ${res.status}: ${text.slice(0, 300)}`);
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`Baidu unexpected response: ${text.slice(0, 300)}`);
  }
  if (typeof data.success !== 'number') {
    throw new Error(`Baidu error: ${text.slice(0, 300)}`);
  }
  log(`Baidu accepted ${data.success}, remaining quota ${data.remain ?? '?'}`);
  const rejected = [...(data.not_same_site || []), ...(data.not_valid || [])];
  if (rejected.length) log(`Baidu rejected: ${rejected.join(', ')}`);
  return batch.slice(0, data.success);
}

async function pushIndexNow(urls) {
  const key = indexNowKey();
  if (!key) {
    log('IndexNow skipped: no key (set INDEXNOW_KEY or add static/<key>.txt)');
    return [];
  }
  const host = new URL(SITE).host;
  const res = await fetch('https://api.indexnow.org/indexnow', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ host, key, keyLocation: `${SITE}/${key}.txt`, urlList: urls }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 300);
    throw new Error(`IndexNow HTTP ${res.status}: ${text}`);
  }
  log(`IndexNow accepted ${urls.length} urls`);
  return urls;
}

async function googleAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/indexing',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    }),
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const assertion = `${header}.${payload}.${signer.sign(sa.private_key, 'base64url')}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`Google token HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return (await res.json()).access_token;
}

async function pushGoogle(urls) {
  if (!GOOGLE_SA) {
    log('Google skipped: GOOGLE_SA_JSON not set (sitemap + IndexNow still cover it)');
    return [];
  }
  const sa = JSON.parse(fs.readFileSync(GOOGLE_SA, 'utf8'));
  const token = await googleAccessToken(sa);
  const accepted = [];
  for (const url of urls) {
    const res = await fetch('https://indexing.googleapis.com/v3/urlNotifications:publish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ url, type: 'URL_UPDATED' }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) accepted.push(url);
    else log(`Google rejected (${res.status}): ${url} ${(await res.text()).slice(0, 120)}`);
  }
  log(`Google accepted ${accepted.length}/${urls.length} urls`);
  return accepted;
}

async function main() {
  const today = beijingDate();
  const cutoff = daysAgo(today, DAYS_BACK);
  const posts = readPosts().filter((post) => post.date >= cutoff);
  if (!posts.length) {
    log(`no posts since ${cutoff}, nothing to submit`);
    return;
  }

  const state = readState();
  const candidates = [];
  for (const post of posts) {
    candidates.push(`${SITE}/blog/${post.slug}/`, `${SITE}/en/blog/${post.slug}/`);
  }
  candidates.push(`${SITE}/blog/`, `${SITE}/en/blog/`);

  const fresh = [...new Set(candidates)].filter((url) => !state[url]);
  log(`${posts.length} recent post(s), ${fresh.length} url(s) not yet submitted`);
  if (!fresh.length) return;

  const live = await verifyLive(fresh);
  if (DRY) {
    log(`dry run, would submit: ${live.join(', ')}`);
    return;
  }

  const recorded = new Set();
  const stamp = new Date().toISOString();
  for (const [name, push] of [
    ['Baidu', pushBaidu],
    ['IndexNow', pushIndexNow],
    ['Google', pushGoogle],
  ]) {
    try {
      for (const url of await push(live)) recorded.add(url);
    } catch (error) {
      console.error(`[submit] ${name} failed: ${error.message}`);
    }
  }

  for (const url of recorded) state[url] = stamp;
  writeState(state);
  log(`recorded ${recorded.size} submitted url(s)`);
  if (!recorded.size) process.exitCode = 1;
}

main().catch((error) => {
  console.error('[submit] failed:', error.message);
  process.exit(1);
});
