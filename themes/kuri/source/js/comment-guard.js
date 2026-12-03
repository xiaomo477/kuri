/**
 * 评论请求守护与首屏预取。
 * 仅在当前页面内复用一次匿名首屏 GET；登录请求和写请求不复用。
 * 不使用持久缓存，不自动重试提交；超时覆盖完整响应体。
 */
(function () {
  'use strict';
  if (window.__wlCommentGuard) return;
  var config = document.getElementById('comment-loader') || document.getElementById('waline');
  if (!config) return;
  window.__wlCommentGuard = true;
  var server = new URL(config.getAttribute('data-server-url') || location.origin, location.href);
  var apiPath = server.pathname.replace(/\/?$/, '/') + 'api/';
  var FETCH_TIMEOUT = 9000;
  var TIP_DELAY = 12000;
  var first = null;

  function isWalineAPI(raw) {
    try {
      var url = new URL(raw, location.href);
      return url.origin === server.origin && url.pathname.indexOf(apiPath) === 0;
    } catch (error) { return false; }
  }
  function key(raw) {
    var url = new URL(raw, location.href);
    url.searchParams.sort();
    return url.href;
  }
  function waitFor(pending, signal) {
    if (!signal) return pending.then(function (response) { return response.clone(); });
    return new Promise(function (resolve, reject) {
      function cancel() { reject(signal.reason || new DOMException('Aborted', 'AbortError')); }
      if (signal.aborted) { cancel(); return; }
      signal.addEventListener('abort', cancel, { once: true });
      pending.then(function (response) {
        signal.removeEventListener('abort', cancel);
        resolve(response.clone());
      }, function (error) {
        signal.removeEventListener('abort', cancel);
        reject(error);
      });
    });
  }

  var nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function (input, init) {
      var raw = input && input.url ? input.url : String(input);
      if (!isWalineAPI(raw)) return nativeFetch.apply(this, arguments);
      var options = Object.assign({}, init);
      var method = String(options.method || (input && input.method) || 'GET').toUpperCase();
      var headers = new Headers(options.headers || (input && input.headers));
      var outer = options.signal || (input && input.signal);
      if (method !== 'GET' && method !== 'HEAD') first = null;
      if (first && method === 'GET' && !headers.has('authorization') &&
          !headers.has('cookie') && !document.cookie && key(raw) === first.key) {
        var saved = first;
        first = null;
        if (Date.now() - saved.time < FETCH_TIMEOUT) return waitFor(saved.pending, outer);
      }

      var controller = new AbortController();
      function cancel() { controller.abort(outer.reason); }
      if (outer) {
        if (outer.aborted) cancel();
        else outer.addEventListener('abort', cancel, { once: true });
      }
      options.signal = controller.signal;
      var timer;
      var timeout = new Promise(function (_, reject) {
        timer = setTimeout(function () {
          reject(new TypeError('评论请求超时；若刚提交留言，请先刷新确认是否已成功，不要重复提交。'));
          controller.abort();
        }, FETCH_TIMEOUT);
      });
      var pending = Promise.resolve().then(function () {
        return nativeFetch.call(window, input, options);
      }).then(async function (response) {
        var body = await response.arrayBuffer();
        var responseHeaders = new Headers(response.headers);
        responseHeaders.delete('content-encoding');
        responseHeaders.delete('content-length');
        return new Response(response.status === 204 || response.status === 205 || response.status === 304 ? null : body, {
          status: response.status, statusText: response.statusText, headers: responseHeaders
        });
      });
      return Promise.race([pending, timeout]).finally(function () {
        clearTimeout(timer);
        if (outer) outer.removeEventListener('abort', cancel);
      });
    };

    if (config.getAttribute('data-prefetch') === 'true' && !document.cookie) {
      var pagePath = location.pathname;
      try { pagePath = decodeURI(pagePath); } catch (error) {}
      // 与模板中明确指定的 pageSize、commentSorting 以及 Waline 的 URL 保持一致。
      var url = new URL(apiPath + 'comment', server.origin);
      url.searchParams.set('path', pagePath);
      url.searchParams.set('pageSize', '10');
      url.searchParams.set('page', '1');
      url.searchParams.set('lang', config.getAttribute('data-lang') || 'zh-CN');
      url.searchParams.set('sortBy', 'insertedAt_desc');
      var request = window.fetch(url.href, { credentials: 'omit' });
      first = { key: key(url.href), pending: request, time: Date.now() };
      request.catch(function () { first = null; });
    }
  }

  function armTip() {
    setTimeout(function () {
      var box = document.getElementById('waline');
      if (!box || box.querySelector('.wl-empty') || box.querySelector('.wl-card')) return;
      var tip = document.createElement('div');
      tip.className = 'wl-slow-tip';
      tip.setAttribute('role', 'status');
      tip.style.cssText = 'margin:0 0 1rem;padding:1rem;border:1px solid #8aa4b2;border-radius:12px;line-height:1.6';
      var text = document.createElement('p');
      text.textContent = '评论加载较慢或未成功。可以刷新评论区或重新加载页面；若刚提交留言，请先确认是否已成功，避免重复提交。';
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = '重新加载页面';
      button.addEventListener('click', function () { location.reload(); });
      tip.appendChild(text);
      tip.appendChild(button);
      box.parentNode.insertBefore(tip, box);
      var observer = new MutationObserver(function () {
        if (box.querySelector('.wl-empty') || box.querySelector('.wl-card')) {
          tip.remove();
          observer.disconnect();
        }
      });
      observer.observe(box, { childList: true, subtree: true });
    }, TIP_DELAY);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', armTip, { once: true });
  else armTip();
})();
