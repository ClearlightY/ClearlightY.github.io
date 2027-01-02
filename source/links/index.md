---
title: Links
banner_img: /img/site/banner-links.webp
banner_img_height: 60
banner_mask_alpha: 0.25
comment: 'valine'
---

{% raw %}
<div class="fl-page" id="links">
  <section class="pf-section">
    <div class="pf-section__head">
      <h2 class="pf-section__title">友链列表</h2>
      <span class="pf-badge">已收录 4 个站点</span>
    </div>

    <div class="fl-grid">
      <a class="fl-card" href="https://yongtaiq.github.io/" target="_blank" rel="noopener noreferrer">
        <img class="fl-card__avatar" src="https://yongtaiq.github.io/images/avatar.png" alt="闲话茶楼" loading="lazy" onerror="this.onerror=null;this.src='/img/favicon.ico'" />
        <div class="fl-card__body">
          <div class="fl-card__top">
            <span class="fl-card__name">闲话茶楼</span>
            <span class="fl-card__ext" aria-hidden="true">↗</span>
          </div>
          <p class="fl-card__desc">欢迎来找我随便聊点什么哦</p>
          <div class="fl-card__host">yongtaiq.github.io</div>
        </div>
      </a>

      <a class="fl-card" href="https://www.leader755.com/" target="_blank" rel="noopener noreferrer">
        <img class="fl-card__avatar" src="https://cdn.leader755.com/public/wx_avatar.png" alt="leader755 Blogs" loading="lazy" onerror="this.onerror=null;this.src='/img/favicon.ico'" />
        <div class="fl-card__body">
          <div class="fl-card__top">
            <span class="fl-card__name">leader755 Blogs</span>
            <span class="fl-card__ext" aria-hidden="true">↗</span>
          </div>
          <p class="fl-card__desc">分享 Web 前端相关的技术文章，会记录日常生活中的琐事和大家一起分享。</p>
          <div class="fl-card__host">www.leader755.com</div>
        </div>
      </a>

      <a class="fl-card" href="https://xiyu.pro" target="_blank" rel="noopener noreferrer">
        <img class="fl-card__avatar" src="https://github.com/identicons/chucklu.png" alt="XiYu博客" loading="lazy" onerror="this.onerror=null;this.src='/img/favicon.ico'" />
        <div class="fl-card__body">
          <div class="fl-card__top">
            <span class="fl-card__name">XiYu博客</span>
            <span class="fl-card__ext" aria-hidden="true">↗</span>
          </div>
          <p class="fl-card__desc">XiYu 博客</p>
          <div class="fl-card__host">xiyu.pro</div>
        </div>
      </a>

      <a class="fl-card" href="https://3636.top" target="_blank" rel="noopener noreferrer">
        <img class="fl-card__avatar" src="https://3636.top/favicon.ico" alt="369导航" loading="lazy" onerror="this.onerror=null;this.src='/img/favicon.ico'" />
        <div class="fl-card__body">
          <div class="fl-card__top">
            <span class="fl-card__name">369导航</span>
            <span class="fl-card__ext" aria-hidden="true">↗</span>
          </div>
          <p class="fl-card__desc">综合网址导航，收录各类实用站点</p>
          <div class="fl-card__host">3636.top</div>
        </div>
      </a>
    </div>

    <div class="fl-notice">
      <span>排名不分先后，欢迎互访交流 (～￣▽￣)～</span>
      <span class="pf-section__sub">友链位长期开放，欢迎入驻</span>
    </div>
  </section>

  <section class="pf-section">
    <div class="pf-section__head">
      <h2 class="pf-section__title">申请互换友链</h2>
      <span class="pf-section__sub">添加本站后在下方留言即可</span>
    </div>

    <div class="fl-apply-grid">
      <div class="fl-panel">
        <h3 class="fl-panel__title">申请要求与说明</h3>
        <ul class="fl-panel__list">
          <li>博客可稳定访问，原则上优先与原创技术或生活记录类博客互换。</li>
          <li>页面整洁，无繁杂弹窗与广告推广。</li>
          <li>博客主页已被百度或 Google 等主流搜索引擎正常收录。</li>
        </ul>
        <h3 class="fl-panel__title">友链声明</h3>
        <ul class="fl-panel__list">
          <li>本站优先保存 HTTPS 形式的头像图片链接。</li>
          <li>定期清理长期无法访问的站点；如更换域名或头像请在评论区留言更新。</li>
          <li>如单方面取消本站友链，本站也会同步移除，感谢理解。</li>
        </ul>
      </div>

      <div class="fl-panel">
        <h3 class="fl-panel__title">本站友链信息</h3>
        <dl class="fl-site-kv">
          <dt>网站名称</dt>
          <dd>ClearlightY</dd>
          <dt>网站地址</dt>
          <dd><a href="https://clearlight.com.cn/" target="_blank" rel="noopener">https://clearlight.com.cn/</a></dd>
          <dt>网站描述</dt>
          <dd>Fear can hold you prisoner, Hope can set you free.</dd>
          <dt>网站头像</dt>
          <dd><a href="https://clearlight.com.cn/img/site/avatar.webp" target="_blank" rel="noopener">https://clearlight.com.cn/img/site/avatar.webp</a></dd>
        </dl>

        <div class="fl-copy-row">
          <button type="button" class="fl-btn fl-btn--primary" data-fl-copy="text">📋 一键复制友链信息</button>
          <button type="button" class="fl-btn" data-fl-copy="yaml">复制 YAML</button>
          <span class="fl-copy-hint" data-fl-copy-status aria-live="polite"></span>
        </div>
      </div>
    </div>
  </section>
</div>
<script>
(function() {
  var root = document.getElementById('links');
  if (!root || root.getAttribute('data-fl-bound') === '1') return;
  root.setAttribute('data-fl-bound', '1');

  var FORMATS = {
    text: [
      '网站名称：ClearlightY',
      '网站地址：https://clearlight.com.cn/',
      '网站描述：Fear can hold you prisoner, Hope can set you free.',
      '网站头像：https://clearlight.com.cn/img/site/avatar.webp'
    ].join('\n'),
    yaml: [
      '- title: ClearlightY',
      '  link: https://clearlight.com.cn/',
      '  intro: Fear can hold you prisoner, Hope can set you free.',
      '  image: https://clearlight.com.cn/img/site/avatar.webp'
    ].join('\n')
  };

  function copyString(str) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(str);
    }
    return new Promise(function(resolve, reject) {
      try {
        var ta = document.createElement('textarea');
        ta.value = str;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        resolve();
      } catch (err) {
        reject(err);
      }
    });
  }

  root.addEventListener('click', function(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-fl-copy]') : null;
    if (!btn) return;
    var mode = btn.getAttribute('data-fl-copy');
    var payload = FORMATS[mode];
    if (!payload) return;

    var statusEl = root.querySelector('[data-fl-copy-status]');
    var origText = btn.textContent;
    copyString(payload).then(function() {
      btn.classList.add('is-copied');
      btn.textContent = '✓ 已复制';
      if (statusEl) statusEl.textContent = mode === 'yaml' ? 'YAML 格式已复制到剪贴板' : '友链信息已复制到剪贴板';
      setTimeout(function() {
        btn.classList.remove('is-copied');
        btn.textContent = origText;
      }, 1800);
    }).catch(function() {
      if (statusEl) statusEl.textContent = '复制失败，请手动选中上方信息';
    });
  });
})();
</script>
{% endraw %}
