'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, 'public', file), 'utf8');

test('首页保留个人卡片：头像、昵称、座右铭与社交入口', () => {
  const home = read('index.html');
  assert.match(home, /<div id="container" class="container">/);
  assert.match(home, /class="logo"/);
  assert.match(home, /<b class="nickname">/);
  assert.match(home, /<b class="motto">/);
  assert.match(home, /<div class="social">/);
});

test('首页抽屉和博客侧栏输出相同的分类收藏，OpenAI 图标保留', () => {
  const drawer = read('index.html');
  const sidebar = read('archives/index.html');
  for (const html of [drawer, sidebar]) {
    assert.match(html, /src="\/images\/icons\/openai_mark\.png"/);
    assert.doesNotMatch(html, /sidebar-link-icon-text/);
  }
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
