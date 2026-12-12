'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function guard(fetchImpl, { prefetch = false, cookie = '' } = {}) {
  const timers = new Map();
  let id = 0;
  const box = {
    getAttribute: name => ({ 'data-server-url': 'https://xiaomoo.top', 'data-lang': 'zh-CN', 'data-prefetch': prefetch ? 'true' : 'false' })[name],
    querySelector: () => null
  };
  const window = { fetch: fetchImpl };
  const context = {
    window,
    document: { getElementById: () => box, cookie },
    location: { origin: 'https://xiaomoo.top', href: 'https://xiaomoo.top/love/messages/', pathname: '/love/messages/' },
    URL, Headers, Response, AbortController, Promise, TypeError, DOMException,
    setTimeout: (fn, ms) => { timers.set(++id, { fn, ms }); return id; },
    clearTimeout: key => timers.delete(key)
  };
  vm.runInNewContext(read('themes/kuri/source/js/comment-guard.js'), context);
  return { fetch: window.fetch.bind(window), timers };
}

test('首页保留每日背景，主站脚本本地加载，不加载空统计', () => {
  const html = read('public/index.html');
  assert.match(html, /<script src="\/js\/mdui\.min\.js" defer>/);
  assert.match(html, /as="image" href="https:\/\/api\.ee123\.net\/img\/bingimg\/dayimg\.jpg"/);
  assert.doesNotMatch(html, /home-bg\.webp|fonts\.googleapis\.com|LA_COLLECT|<script[^>]+src="\/\/cdn\.kuri/);
  assert.doesNotMatch(html, /<script[^>]+src="https?:\/\/blog\.kuri/);
  assert.doesNotMatch(html, /id="load-music"/);
  assert.match(html, /<meting-js[\s\S]*?server="netease"[\s\S]*?id="164238075"/);
  assert.match(html, /<link rel="stylesheet" href="\/lib\/aplayer\/aplayer\.min\.css"/);
  assert.match(html, /<script src="\/lib\/aplayer\/aplayer\.min\.js" defer><\/script>\s*<script src="\/lib\/meting\/meting\.min\.js" defer>/);
  for (const asset of ['aplayer/aplayer.min.css', 'aplayer/aplayer.min.js', 'meting/meting.min.js']) {
    assert.ok(fs.statSync(path.join(root, 'public/lib', asset)).size > 0);
  }
  assert.doesNotMatch(read('public/css/style.css'), /fonts\.googleapis/);
  assert.doesNotMatch(html, /data-prefetch="true"/);
  assert.ok(fs.statSync(path.join(root, 'public/js/mdui.min.js')).size > 0);
  // 检查所有普通内联脚本语法；播放器代码也在这里验证。
  for (const match of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (!/type="module"/.test(match[1])) new vm.Script(match[2]);
  }
});

test('侧栏页面引用与 CSS 内容匹配的版本，避免部署后继续复用旧样式', () => {
  const { createHash } = require('node:crypto');
  for (const asset of ['style.css', 'site-structure.css']) {
    const version = createHash('sha256')
      .update(fs.readFileSync(path.join(root, 'public/css', asset)))
      .digest('hex').slice(0, 12);
    for (const file of ['public/index.html', 'public/archives/index.html', 'public/friends/index.html']) {
      const html = read(file);
      assert.ok(html.includes('href="/css/' + asset + '?v=' + version + '"'), file + ': ' + asset);
      assert.ok(!html.includes('href="/css/' + asset + '"'), file + ': ' + asset);
    }
  }
});

test('每个包含评论的博客页面都在 head 引入样式和请求守护，覆盖友链页', () => {
  function check(file) {
    const html = fs.readFileSync(file, 'utf8');
    if (!/id="waline"/.test(html)) return;
    const head = html.split('</head>')[0];
    assert.match(head, /rel="stylesheet" href="\/waline\/waline\.css"/, file);
    assert.match(head, /src="\/js\/comment-guard\.js"/, file);
    assert.match(head, /rel="modulepreload" href="\/waline\/waline\.js"/, file);
  }
  check(path.join(root, 'public/friends/index.html'));
  for (const entry of fs.readdirSync(path.join(root, 'public'), { recursive: true })) {
    if (entry.endsWith('.html')) check(path.join(root, 'public', entry));
  }
});

test('留言板使用同源评论地址，外部表情包关闭，Functions 仅处理动态路径', () => {
  const html = read('public/love/messages/index.html');
  assert.match(html, /data-server-url="https:\/\/xiaomoo\.top"/);
  assert.match(html, /serverURL: 'https:\/\/xiaomoo\.top'/);
  assert.match(html, /emoji: \[\]/);
  assert.match(html, /data-prefetch="true"/);
  assert.match(html, /rel="modulepreload" href="\/waline\/waline.js"/);
  assert.equal((html.match(/src="\/js\/comment-guard.js"/g) || []).length, 1);
  assert.doesNotMatch(html, /unpkg\.com|rel="preconnect"/);
  const routes = JSON.parse(read('public/_routes.json'));
  assert.deepEqual(routes.include, ['/api/*', '/ui/*', '/token']);
});

test('正常评论响应仍能解析 JSON；不截获其他站内和站外 API', async () => {
  let count = 0;
  const original = new Response('{"errno":0}', { headers: { 'content-type': 'application/json' } });
  const g = guard(async () => { count++; return original; });
  const result = await g.fetch('/api/comment?page=1');
  assert.deepEqual(await result.json(), { errno: 0 });
  assert.equal(count, 1);
  assert.equal([...g.timers.values()].filter(t => t.ms === 9000).length, 0);

  for (const url of ['/json/bg.json', 'https://other.example/api/comment']) {
    const untouched = new Response('not waline');
    const passthrough = guard(async () => untouched);
    assert.equal(await passthrough.fetch(url), untouched);
  }
});

test('同源评论响应体卡住也会超时，而不仅仅是等待响应头超时', async () => {
  let signal;
  const g = guard(async (_input, options) => {
    signal = options.signal;
    return { arrayBuffer: () => new Promise(() => {}) };
  });
  const pending = g.fetch('/api/comment');
  await Promise.resolve();
  await Promise.resolve();
  const timer = [...g.timers.values()].find(t => t.ms === 9000);
  assert.ok(timer);
  timer.fn();
  await assert.rejects(pending, /评论请求超时/);
  assert.equal(signal.aborted, true);
});

test('保留调用方的取消信号', async () => {
  const outer = new AbortController();
  const g = guard((_input, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener('abort', () => reject(new Error('outer cancelled')));
  }));
  const pending = g.fetch('/api/comment', { signal: outer.signal });
  await Promise.resolve();
  outer.abort();
  await assert.rejects(pending, /outer cancelled/);
});

const firstURL = '/api/comment?path=%2Flove%2Fmessages%2F&pageSize=10&page=1&lang=zh-CN&sortBy=insertedAt_desc';

test('预取与匿名首屏请求合并一次，刷新仍请求新数据', async () => {
  let count = 0;
  const g = guard(async () => { count++; return new Response('{"errno":0}'); }, { prefetch: true });
  const result = await g.fetch(firstURL);
  assert.deepEqual(await result.json(), { errno: 0 });
  assert.equal(count, 1);
  await g.fetch(firstURL);
  assert.equal(count, 2);
});

test('登录用户绕过匿名预取，提交留言只发送一次并清除预取', async () => {
  const calls = [];
  const g = guard(async (_url, options) => {
    calls.push(options);
    return new Response('{"errno":0}');
  }, { prefetch: true });
  await g.fetch(firstURL, { headers: { Authorization: 'Bearer test-token' } });
  assert.equal(calls.length, 2);
  await g.fetch('/api/comment', { method: 'POST', body: '{}' });
  assert.equal(calls.filter(c => c.method === 'POST').length, 1);
  await g.fetch(firstURL);
  assert.equal(calls.length, 4);
});

test('有 Cookie 时不进行匿名预取', async () => {
  let count = 0;
  const g = guard(async () => { count++; return new Response('{}'); }, { prefetch: true, cookie: 'session=test' });
  await g.fetch(firstURL);
  assert.equal(count, 1);
});

test('相册使用全部缩略图，灯箱数据仍指向大图，视频不预取', () => {
  const html = read('public/album/index.html');
  const manifest = JSON.parse(read('source/_data/image_sizes.json'));
  const thumbs = [...html.matchAll(/<img src="(\/images\/album-thumbs\/[^"<>]+)"/g)];
  assert.equal(thumbs.length, 77);
  assert.equal(Object.keys(manifest).length, 77);
  for (const match of thumbs) assert.ok(fs.existsSync(path.join(root, 'public', match[1])));
  assert.doesNotMatch(html, /preload="metadata"/);
  assert.equal((html.match(/<video src=[^>]+preload="none"/g) || []).length, 11);
  const data = JSON.parse(/id="lp-photo-data" type="application\/json">([\s\S]*?)<\/script>/.exec(html)[1]);
  assert.equal(data.length, 88);
  assert.ok(data.every(p => p.src.startsWith('/images/love/')));
});
