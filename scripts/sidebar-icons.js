/**
 * 侧边栏图标助手
 *
 * sidebar_icon(url) → 该链接对应的图标路径；找不到返回空字符串
 *
 * 图标由 tools/fetch-favicons.mjs 抓取到 source/images/icons/，
 * 映射表存在 source/_data/sidebar_icons.json（host → 路径）。
 * 运行态不依赖任何第三方接口。
 */
'use strict';

function hostOf(url) {
  const s = String(url || '').trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    return new URL(s).hostname.toLowerCase();
  } catch {
    return '';
  }
}

hexo.extend.helper.register('sidebar_icon', function (url) {
  const host = hostOf(url);
  if (!host) return '';

  const map = (this.site && this.site.data && this.site.data.sidebar_icons) || {};
  const found = map[host] || map[host.replace(/^www\./, '')] || map['www.' + host];
  if (!found) return '';

  return this.url_for ? this.url_for(found) : found;
});

/**
 * sidebar_icon_initial(name) → 没有图标时显示的首字
 */
hexo.extend.helper.register('sidebar_icon_initial', function (name) {
  const text = String(name || '').trim();
  if (!text) return '?';
  // 用码点切分，避免 emoji / 生僻字被截断
  return Array.from(text)[0].toUpperCase();
});
