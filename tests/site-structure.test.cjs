'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, 'public', file), 'utf8');

function primaryNav(html) {
  const match = html.match(/<nav class="site-primary-nav"[\s\S]*?<\/nav>/);
  assert.ok(match, '主要栏目导航存在');
  return match[0];
}

test('首页有明确内容入口，主要页面只有一个当前栏目，最近文章可访问', () => {
  const home = read('index.html');
  assert.match(home, /<main[^>]*home-container/);
  for (const [file, current] of [['index.html', '/'], ['archives/index.html', '/archives/'], ['friends/index.html', '/friends/']]) {
    const nav = primaryNav(read(file));
    assert.equal((nav.match(/aria-current="page"/g) || []).length, 1, file);
    assert.ok(nav.includes('href="' + current + '" aria-current="page"'), file);
    for (const url of ['/archives/', '/friends/', '/success/']) assert.ok(nav.includes('href="' + url + '"'));
  }
  const recent = [...home.matchAll(/<article class="home-recent-item">[\s\S]*?<a href="([^"]+)"/g)];
  assert.equal(recent.length, 3);
  for (const [, url] of recent) {
    const html = read(decodeURIComponent(url).replace(/^\//, '') + 'index.html');
    assert.ok(primaryNav(html).includes('href="/archives/" aria-current="page"'));
  }
});

test('首页抽屉和博客侧栏输出相同分类收藏，OpenAI 图标保留', () => {
  const getSidebar = html => {
    const match = html.match(/<nav class="mdui-list sidebar-navigation"[\s\S]*?<\/nav>/);
    assert.ok(match);
    return match[0];
  };
  const sidebar = getSidebar(read('index.html'));
  assert.equal(sidebar, getSidebar(read('archives/index.html')));
  assert.match(sidebar, /src="\/images\/icons\/openai_mark\.png"/);
  assert.doesNotMatch(sidebar, /sidebar-link-icon-text/);
});

test('归档分页保留在归档栏目，上一页下一页可往返', () => {
  const homeArchive = read('archives/index.html');
  const next = /<a href="([^"]+)" rel="next"/.exec(homeArchive);
  assert.ok(next);
  assert.equal(next[1], '/archives/page/2/');
  const second = read('archives/page/2/index.html');
  assert.match(second, /<a href="\/archives\/" rel="prev"/);
  const yearArchive = read('archives/2026/index.html');
  assert.match(yearArchive, /href="\/archives\/2026\/page\/2\/" rel="next"/);
  assert.match(read('tags/AI工具/index.html'), /标签：AI工具/);
});
