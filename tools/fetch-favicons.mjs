#!/usr/bin/env node
/**
 * 抓取侧边栏每个链接的站点图标（favicon / apple-touch-icon）
 *
 * 用法：
 *   node tools/fetch-favicons.mjs          # 只抓缺失的
 *   node tools/fetch-favicons.mjs --force  # 全部重新抓
 *
 * 产物：
 *   source/images/icons/<slug>.<ext>       # 本地缓存的图标文件
 *   source/_data/sidebar_icons.json        # host -> 图标路径 映射
 *
 * 图标来源优先级：页面 <link rel="icon"> > /favicon.ico > 第三方图标服务
 * 全部走本地缓存，页面运行时不再依赖第三方接口。
 */
'use strict';

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'source/images/icons');
const DATA_FILE = path.join(ROOT, 'source/_data/sidebar_icons.json');
const CONFIG = path.join(ROOT, '_config.kuri.yml');
const FORCE = process.argv.includes('--force');
const CONCURRENCY = 6;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const slugOf = (host) =>
  host.replace(/^www\./, '').replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '');

function sniff(buf) {
  if (!buf || buf.length < 8) return null;
  const hex = buf.subarray(0, 4).toString('hex');
  if (hex.startsWith('89504e47')) return 'png';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (hex.startsWith('474946')) return 'gif';
  if (hex.startsWith('00000100') || hex.startsWith('00000200')) return 'ico';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp';
  const head = buf.subarray(0, 400).toString('utf8').trim().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
  return null;
}

async function get(url, timeout = 9000) {
  const res = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
    headers: { 'user-agent': UA, accept: 'image/*,text/html;q=0.8,*/*;q=0.5' }
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return { buf: Buffer.from(await res.arrayBuffer()), ct, finalUrl: res.url };
}

const hrefScore = (u) => {
  const s = u.toLowerCase();
  if (s.includes('.svg')) return 6;
  if (s.includes('apple-touch')) return 5;
  if (s.includes('.png')) return 4;
  if (s.includes('.webp')) return 3;
  if (s.includes('.ico')) return 2;
  return 3;
};

async function iconsFromHtml(host) {
  const found = [];
  try {
    const { buf, ct, finalUrl } = await get(`https://${host}/`);
    if (!ct.includes('text/html')) return found;
    const html = buf.toString('utf8');
    const linkRe = /<link\b[^>]*>/gi;
    let m;
    while ((m = linkRe.exec(html))) {
      const tag = m[0];
      const rel = /rel\s*=\s*["']?([^"'>\s]+)/i.exec(tag);
      if (!rel || !/icon/i.test(rel[1])) continue;
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag);
      if (!href) continue;
      try {
        found.push(new URL(href[1].replace(/&amp;/g, '&'), finalUrl).href);
      } catch { /* ignore */ }
    }
  } catch { /* 首页拿不到就算了 */ }
  return [...new Set(found)].sort((a, b) => hrefScore(b) - hrefScore(a)).slice(0, 4);
}

const fallbackUrls = (host) => [
  `https://${host}/favicon.ico`,
  `https://${host}/apple-touch-icon.png`,
  `https://www.google.com/s2/favicons?domain=${host}&sz=128`,
  `https://logo.clearbit.com/${host}?size=64`,
  `https://icons.duckduckgo.com/ip3/${host}.ico`,
  `https://icon.horse/icon/${host}`
];

// favicon.im 等服务的「灰底 f」占位图，不算有效图标
function isPlaceholder(buf, ext) {
  if (ext !== 'svg') return false;
  const text = buf.toString('utf8');
  return /fill="#808080"/i.test(text) && /<text/i.test(text);
}

async function fetchOne(host, manifest) {
  const slug = slugOf(host);
  const existing = manifest[host];
  if (!FORCE && existing) {
    try {
      await fs.access(path.join(ROOT, 'source', existing.replace(/^\//, '')));
      return { host, status: 'cached', file: existing };
    } catch { /* 文件丢了就重抓 */ }
  }

  const urls = [...(await iconsFromHtml(host)), ...fallbackUrls(host)];
  for (const url of urls) {
    try {
      const { buf, ct } = await get(url);
      if (ct.includes('text/html')) continue; // 404 页面
      const ext = sniff(buf);
      if (!ext) continue;
      if (buf.length < 70) continue; // 空壳
      if (isPlaceholder(buf, ext)) continue; // 占位图
      const file = `${slug}.${ext}`;
      await fs.writeFile(path.join(OUT_DIR, file), buf);
      manifest[host] = `/images/icons/${file}`;
      return { host, status: 'ok', file: manifest[host], bytes: buf.length, from: url };
    } catch { /* 换下一个 */ }
  }
  delete manifest[host];
  return { host, status: 'fail' };
}

async function pool(items, limit, worker) {
  const results = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        results[idx] = await worker(items[idx]);
      }
    })
  );
  return results;
}

async function main() {
  const cfg = yaml.load(await fs.readFile(CONFIG, 'utf8'));
  const sidebar = cfg.sidebar || {};
  const hosts = [];
  for (const group of Object.keys(sidebar)) {
    for (const name of Object.keys(sidebar[group])) {
      const url = String(sidebar[group][name][0]);
      if (!/^https?:\/\//i.test(url)) continue;
      try {
        const h = new URL(url).hostname.toLowerCase();
        if (!hosts.includes(h)) hosts.push(h);
      } catch { /* ignore */ }
    }
  }

  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });

  let manifest = {};
  try {
    manifest = JSON.parse(await fs.readFile(DATA_FILE, 'utf8'));
  } catch { manifest = {}; }

  console.log(`[icons] ${hosts.length} 个站点，并发 ${CONCURRENCY}${FORCE ? '（--force 全量重抓）' : ''}`);
  const results = await pool(hosts, CONCURRENCY, async (host) => {
    const r = await fetchOne(host, manifest);
    const tag = r.status === 'ok' ? '✓' : r.status === 'cached' ? '·' : '✗';
    console.log(`${tag} ${host}${r.file ? ' -> ' + r.file : ''}`);
    return r;
  });

  // 清掉配置里已删除站点的旧图标
  const keep = new Set(hosts);
  for (const host of Object.keys(manifest)) if (!keep.has(host)) delete manifest[host];

  const sorted = {};
  for (const host of Object.keys(manifest).sort()) sorted[host] = manifest[host];
  await fs.writeFile(DATA_FILE, JSON.stringify(sorted, null, 2) + '\n');

  const ok = results.filter((r) => r.status === 'ok').length;
  const cached = results.filter((r) => r.status === 'cached').length;
  const fail = results.filter((r) => r.status === 'fail');
  console.log(`\n[icons] 新抓 ${ok}，命中缓存 ${cached}，失败 ${fail.length}`);
  if (fail.length) console.log('[icons] 失败站点（将回退为首字占位）：' + fail.map((f) => f.host).join(', '));
}

main().catch((e) => {
  console.error('[icons] 出错：', e);
  process.exit(1);
});
