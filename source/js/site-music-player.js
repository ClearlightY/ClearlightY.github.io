(function() {
  var PLAYER_ID = 'site-music-player';
  var STORAGE_KEY = 'site-music-player-state-v3';
  var NAV_LOCK_CLASS = 'site-nav-loading';
  var PLAYLIST_URL = '/music/playlist.json';
  var APLAYER_CSS_URL = 'https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.css';
  var APLAYER_JS_URL = 'https://cdn.jsdelivr.net/npm/aplayer@1.10.1/dist/APlayer.min.js';
  var state = window.__siteMusicPlayerState || (window.__siteMusicPlayerState = {});

  state.playlist = Array.isArray(state.playlist) ? state.playlist : [];

  function loadPersistedState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (err) {
      return {};
    }
  }

  function savePersistedState() {
    if (!state.aplayer || !state.aplayer.audio) {
      return;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
        index: typeof state.aplayer.list.index === 'number' ? state.aplayer.list.index : 0,
        currentTime: state.aplayer.audio.currentTime || 0,
        volume: state.aplayer.audio.volume,
        paused: state.aplayer.audio.paused,
        muted: state.aplayer.audio.muted,
        collapsed: !!state.collapsed,
        docked: !!state.docked,
        random: !!state.randomMode
      }));
    } catch (err) {
      return;
    }
  }

  function getTrackCount() {
    return Array.isArray(state.playlist) ? state.playlist.length : 0;
  }

  function getCurrentIndex() {
    if (state.aplayer && state.aplayer.list && typeof state.aplayer.list.index === 'number') {
      return state.aplayer.list.index;
    }
    return 0;
  }

  function createPlayerHost() {
    var host = document.getElementById(PLAYER_ID);
    if (host) {
      return host;
    }

    host = document.createElement('aside');
    host.id = PLAYER_ID;
    host.className = 'site-music-player is-collapsed is-docked';
    host.innerHTML = [
      '<button class="site-music-player__dock-toggle" type="button" aria-expanded="false" aria-label="展开音乐播放器">&#8250;</button>',
      '<div class="site-music-player__shell">',
      '  <div class="site-music-player__mount"></div>',
      '  <div class="site-music-player__toolbar">',
      '    <button class="site-music-player__action site-music-player__action--collapse" type="button" data-action="collapse">Hide</button>',
      '    <button class="site-music-player__action" type="button" data-action="prev">Prev</button>',
      '    <button class="site-music-player__action" type="button" data-action="next">Next</button>',
      '    <button class="site-music-player__action" type="button" data-action="random" aria-pressed="false">Sequence</button>',
      '  </div>',
      '</div>'
    ].join('');
    document.body.appendChild(host);
    return host;
  }

  function syncHint(message, isError) {
    if (!state.host) {
      return;
    }
    var hint = state.host.querySelector('.site-music-player__hint');
    if (!hint) {
      return;
    }
    hint.textContent = message;
    hint.classList.toggle('is-error', !!isError);
  }

  function syncCollapsedUI() {
    if (!state.host) {
      return;
    }
    var collapsed = state.collapsed !== false;
    state.host.classList.toggle('is-collapsed', collapsed);
  }

  function syncDockedUI() {
    if (!state.host) {
      return;
    }
    var docked = state.docked !== false && state.collapsed !== false;
    state.host.classList.toggle('is-docked', docked);
    var dockToggle = state.host.querySelector('.site-music-player__dock-toggle');
    if (dockToggle) {
      dockToggle.setAttribute('aria-expanded', docked ? 'false' : 'true');
      dockToggle.setAttribute('aria-label', docked ? '展开音乐播放器' : '收起音乐播放器');
      dockToggle.innerHTML = docked ? '&#8250;' : '&#8249;';
    }
  }

  function setCollapsed(nextValue) {
    state.collapsed = !!nextValue;
    state.docked = state.collapsed;
    syncCollapsedUI();
    syncDockedUI();
    savePersistedState();
  }

  function syncPlaylistControls() {
    if (!state.host) {
      return;
    }
    var randomBtn = state.host.querySelector('[data-action="random"]');
    var prevBtn = state.host.querySelector('[data-action="prev"]');
    var nextBtn = state.host.querySelector('[data-action="next"]');
    var hasTracks = getTrackCount() > 0;

    if (randomBtn) {
      randomBtn.disabled = !hasTracks;
      randomBtn.setAttribute('aria-pressed', state.randomMode ? 'true' : 'false');
      randomBtn.textContent = state.randomMode ? 'Random' : 'Sequence';
    }
    if (prevBtn) {
      prevBtn.disabled = !hasTracks;
    }
    if (nextBtn) {
      nextBtn.disabled = !hasTracks;
    }
  }

  function switchTrack(nextIndex, shouldAutoplay) {
    if (!state.aplayer || !state.aplayer.list || typeof state.aplayer.list.switch !== 'function') {
      return;
    }
    var total = getTrackCount();
    if (!total) {
      return;
    }
    var safeIndex = ((nextIndex % total) + total) % total;
    state.aplayer.list.switch(safeIndex);
    syncPlaylistControls();
    savePersistedState();
    if (shouldAutoplay) {
      setTimeout(function() {
        state.aplayer.play();
      }, 0);
    }
  }

  function playRandomTrack() {
    var total = getTrackCount();
    if (!total) {
      return;
    }
    var currentIndex = getCurrentIndex();
    var nextIndex = currentIndex;
    if (total > 1) {
      while (nextIndex === currentIndex) {
        nextIndex = Math.floor(Math.random() * total);
      }
    }
    var isPlaying = !!(state.aplayer && state.aplayer.audio && !state.aplayer.audio.paused);
    switchTrack(nextIndex, isPlaying);
  }

  function stepTrack(direction) {
    var total = getTrackCount();
    if (!total) {
      return;
    }
    if (state.randomMode && total > 1) {
      playRandomTrack();
      return;
    }
    var isPlaying = !!(state.aplayer && state.aplayer.audio && !state.aplayer.audio.paused);
    switchTrack(getCurrentIndex() + direction, isPlaying);
  }

  function setRandomMode(enabled) {
    state.randomMode = !!enabled;
    syncPlaylistControls();
    savePersistedState();
  }

  function restoreAPlayerState() {
    if (!state.aplayer || !state.aplayer.audio) {
      return;
    }
    var persisted = loadPersistedState();
    var audio = state.aplayer.audio;
    var listIndex = typeof persisted.index === 'number' ? persisted.index : 0;

    state.collapsed = typeof persisted.collapsed === 'boolean' ? persisted.collapsed : true;
    state.docked = state.collapsed;
    state.randomMode = !!persisted.random;

    if (state.aplayer.list && typeof state.aplayer.list.switch === 'function' && getTrackCount() > 0) {
      state.aplayer.list.switch(Math.max(0, Math.min(listIndex, getTrackCount() - 1)));
    }

    audio.volume = typeof persisted.volume === 'number' ? persisted.volume : 0.7;
    audio.muted = !!persisted.muted;

    if (typeof persisted.currentTime === 'number' && persisted.currentTime > 0) {
      audio.addEventListener('loadedmetadata', function onLoaded() {
        audio.removeEventListener('loadedmetadata', onLoaded);
        if (persisted.currentTime < audio.duration) {
          audio.currentTime = persisted.currentTime;
        }
      });
    }

    if (!state.playlist.length) {
      syncHint('Player is ready. Put your audio files under /source/music/ to enable playback.', false);
      syncCollapsedUI();
      syncDockedUI();
      syncPlaylistControls();
      return;
    }

    syncHint('Start playback once, then internal navigation will keep it running.', false);
    syncCollapsedUI();
    syncDockedUI();
    syncPlaylistControls();
  }

  function bindAPlayerEvents() {
    if (!state.aplayer || state.host.getAttribute('data-player-bound') === '1') {
      return;
    }
    state.host.setAttribute('data-player-bound', '1');

    var audio = state.aplayer.audio;

    state.host.addEventListener('click', function(e) {
      var btn = e.target && e.target.closest ? e.target.closest('.site-music-player__action') : null;
      if (!btn || !state.host.contains(btn)) {
        return;
      }
      var action = btn.getAttribute('data-action');
      if (action === 'collapse') {
        setCollapsed(true);
      } else if (action === 'prev') {
        stepTrack(-1);
      } else if (action === 'next') {
        stepTrack(1);
      } else if (action === 'random') {
        setRandomMode(!state.randomMode);
      }
    });

    state.aplayer.on('play', function() {
      syncHint('APlayer is active. Internal navigation will keep playback running.', false);
      savePersistedState();
    });
    state.aplayer.on('pause', savePersistedState);
    state.aplayer.on('loadstart', savePersistedState);
    state.aplayer.on('listswitch', function() {
      syncPlaylistControls();
      savePersistedState();
    });

    audio.addEventListener('timeupdate', function() {
      if (!state.lastSaveAt || Date.now() - state.lastSaveAt > 3000) {
        state.lastSaveAt = Date.now();
        savePersistedState();
      }
    });
    audio.addEventListener('volumechange', savePersistedState);
    audio.addEventListener('ended', function() {
      savePersistedState();
      if (state.randomMode && getTrackCount() > 1) {
        playRandomTrack();
      }
    });
    audio.addEventListener('error', function() {
      syncHint('Audio failed to load. Confirm that files under /source/music/ were generated correctly.', true);
    });

    if (window.matchMedia) {
      var media = window.matchMedia('(max-width: 767px)');
      var onViewportChange = function(evt) {
        if (typeof loadPersistedState().collapsed !== 'boolean') {
          setCollapsed(evt.matches);
        }
      };
      if (typeof media.addEventListener === 'function') {
        media.addEventListener('change', onViewportChange);
      } else if (typeof media.addListener === 'function') {
        media.addListener(onViewportChange);
      }
    }
  }

  function mountAPlayer() {
    if (state.aplayer || !window.APlayer) {
      return !!state.aplayer;
    }
    if (!getTrackCount()) {
      return false;
    }

    state.host = createPlayerHost();
    state.aplayer = new window.APlayer({
      container: state.host.querySelector('.site-music-player__mount'),
      fixed: false,
      mini: false,
      autoplay: false,
      theme: '#cc874c',
      loop: 'all',
      order: 'list',
      preload: 'none',
      volume: 0.7,
      mutex: false,
      listFolded: false,
      listMaxHeight: '220px',
      audio: state.playlist
    });

    restoreAPlayerState();
    bindAPlayerEvents();
    return true;
  }

  function ensureAPlayerAssets() {
    if (window.APlayer) {
      return Promise.resolve();
    }
    if (state.aplayerAssetsPromise) {
      return state.aplayerAssetsPromise;
    }

    if (!document.querySelector('link[href="' + APLAYER_CSS_URL + '"]')) {
      var css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = APLAYER_CSS_URL;
      document.head.appendChild(css);
    }

    state.aplayerAssetsPromise = new Promise(function(resolve, reject) {
      var existing = document.querySelector('script[src="' + APLAYER_JS_URL + '"]');
      if (existing) {
        if (window.APlayer) {
          resolve();
          return;
        }
        existing.addEventListener('load', function() { resolve(); }, { once: true });
        existing.addEventListener('error', function() { reject(new Error('APlayer load error')); }, { once: true });
        return;
      }
      var script = document.createElement('script');
      script.src = APLAYER_JS_URL;
      script.async = true;
      script.onload = function() { resolve(); };
      script.onerror = function() { reject(new Error('APlayer load error')); };
      document.head.appendChild(script);
    });
    return state.aplayerAssetsPromise;
  }

  function bootstrapPlayer() {
    if (state.playerBooted) {
      return state.playerBootPromise || Promise.resolve();
    }
    state.playerBooted = true;
    syncHint('Loading playlist...', false);
    state.playerBootPromise = Promise.all([loadPlaylist(), ensureAPlayerAssets()])
      .then(function() {
        if (!mountAPlayer()) {
          syncPlaylistControls();
        }
      })
      .catch(function() {
        syncHint('APlayer failed to load. Check CDN access or network.', true);
        syncPlaylistControls();
      });
    return state.playerBootPromise;
  }

  function bindHostDockToggle() {
    if (!state.host || state.host.getAttribute('data-dock-bound') === '1') {
      return;
    }
    state.host.setAttribute('data-dock-bound', '1');
    var dockToggle = state.host.querySelector('.site-music-player__dock-toggle');
    if (dockToggle) {
      dockToggle.addEventListener('click', function() {
        var nextCollapsed = state.collapsed === false;
        setCollapsed(nextCollapsed);
        if (!nextCollapsed) {
          bootstrapPlayer().then(function() {
            setCollapsed(false);
          });
        }
      });
    }
  }

  function waitForAPlayer() {
    bootstrapPlayer();
  }

  function loadPlaylist() {
    if (state.playlistLoaded) {
      return Promise.resolve(state.playlist);
    }
    state.playlistLoaded = true;
    return window.fetch(PLAYLIST_URL, { credentials: 'same-origin' })
      .then(function(res) {
        if (!res.ok) {
          throw new Error('HTTP ' + res.status);
        }
        return res.json();
      })
      .then(function(payload) {
        state.playlist = payload && Array.isArray(payload.tracks) ? payload.tracks : [];
        return state.playlist;
      })
      .catch(function() {
        state.playlist = [];
        state.playlistLoaded = false;
        throw new Error('playlist-load-failed');
      });
  }

  function shouldHandleLink(link, event) {
    if (!link || event.defaultPrevented) {
      return false;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return false;
    }
    if (link.target && link.target !== '_self') {
      return false;
    }
    if (link.hasAttribute('download')) {
      return false;
    }
    var href = link.getAttribute('href') || '';
    if (!href || href.indexOf('mailto:') === 0 || href.indexOf('tel:') === 0 || href.indexOf('javascript:') === 0) {
      return false;
    }
    if (href.charAt(0) === '#') {
      return false;
    }
    var url;
    try {
      url = new URL(link.href, window.location.href);
    } catch (err) {
      return false;
    }
    if (url.origin !== window.location.origin) {
      return false;
    }
    if (/\.(?:xml|json|txt|pdf|zip|rar|7z|png|jpe?g|gif|webp|svg|ico|mp3|wav|ogg|m4a|mp4|mov)$/i.test(url.pathname)) {
      return false;
    }
    if (url.pathname === window.location.pathname && url.search === window.location.search && url.hash) {
      return false;
    }
    return true;
  }

  function replaceNode(target, incoming, selector) {
    if (!target || !incoming) {
      return;
    }
    target.innerHTML = incoming.innerHTML;
    if (selector) {
      target.setAttribute('data-page-source', selector);
    }
  }

  function executeScriptsWithin(target) {
    if (!target) {
      return Promise.resolve();
    }
    var scripts = target.querySelectorAll('script');
    var chain = Promise.resolve();

    function cloneScript(source) {
      var script = document.createElement('script');
      var attrs = source.attributes;
      for (var i = 0; i < attrs.length; i++) {
        script.setAttribute(attrs[i].name, attrs[i].value);
      }
      script.text = source.text || source.textContent || '';
      return script;
    }

    for (var i = 0; i < scripts.length; i++) {
      (function(oldScript) {
        var parent = oldScript.parentNode;
        if (!parent) {
          return;
        }
        var newScript = cloneScript(oldScript);
        chain = chain.then(function() {
          return new Promise(function(resolve) {
            if (newScript.src) {
              newScript.onload = resolve;
              newScript.onerror = resolve;
            } else {
              resolve();
            }
            parent.replaceChild(newScript, oldScript);
            if (!newScript.src) {
              resolve();
            }
          });
        });
      })(scripts[i]);
    }

    return chain;
  }

  function syncPageAssets(nextDoc) {
    var nextLinks = Array.prototype.slice.call(nextDoc.querySelectorAll('link[rel="stylesheet"][data-page-asset]'));
    var desiredHrefs = {};
    for (var i = 0; i < nextLinks.length; i++) {
      var href = nextLinks[i].getAttribute('href') || '';
      if (href) desiredHrefs[href] = nextLinks[i];
    }
    var existingLinks = document.head.querySelectorAll('link[rel="stylesheet"][data-page-asset]');
    for (var j = 0; j < existingLinks.length; j++) {
      var exHref = existingLinks[j].getAttribute('href') || '';
      if (!desiredHrefs[exHref]) {
        existingLinks[j].parentNode.removeChild(existingLinks[j]);
      }
    }
    var pending = [];
    Object.keys(desiredHrefs).forEach(function(href) {
      var already = document.head.querySelector('link[rel="stylesheet"][href="' + href.replace(/"/g, '\\"') + '"]');
      if (already) return;
      var srcLink = desiredHrefs[href];
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.setAttribute('data-page-asset', srcLink.getAttribute('data-page-asset') || '1');
      pending.push(new Promise(function(resolve) {
        var timer = setTimeout(resolve, 1500);
        link.onload = function() { clearTimeout(timer); resolve(); };
        link.onerror = function() { clearTimeout(timer); resolve(); };
        document.head.appendChild(link);
      }));
    });
    return Promise.all(pending);
  }

  function syncPageHeader(nextDoc) {
    var curHeader = document.querySelector('header .header-inner');
    var nextHeader = nextDoc.querySelector('header .header-inner');
    if (curHeader && nextHeader) {
      var nextHeaderStyle = nextHeader.getAttribute('style');
      if (nextHeaderStyle) {
        curHeader.setAttribute('style', nextHeaderStyle);
      } else {
        curHeader.removeAttribute('style');
      }
    }
    var curBanner = document.getElementById('banner');
    var nextBanner = nextDoc.getElementById('banner');
    if (curBanner && nextBanner) {
      var nextBannerStyle = nextBanner.getAttribute('style');
      if (nextBannerStyle) {
        curBanner.setAttribute('style', nextBannerStyle);
      } else {
        curBanner.removeAttribute('style');
      }
      // Replace full banner inner content (.full-bg-img) so post meta (date/wordcount/views),
      // toplist banner views/stats, and home scroll-down-bar all transition cleanly with zero leftovers.
      var curInner = curBanner.querySelector('.full-bg-img');
      var nextInner = nextBanner.querySelector('.full-bg-img');
      if (curInner && nextInner) {
        curInner.parentNode.replaceChild(document.importNode(nextInner, true), curInner);
        return;
      }
    }
    var curSub = document.getElementById('subtitle');
    var nextSub = nextDoc.getElementById('subtitle');
    if (curSub && nextSub) {
      curSub.innerHTML = nextSub.innerHTML;
    }
  }

  var viewsReqSeq = 0;

  function formatViewCount(n) {
    var clean = String(n == null ? '' : n).replace(/,/g, '').trim();
    var num = Number(clean);
    if (!clean || !isFinite(num) || num < 0) return String(n == null ? '' : n);
    return String(Math.round(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function applyViewCounts(data) {
    if (!data) return;
    if (data.page_pv != null && String(data.page_pv).trim() !== '') {
      var pageVal = document.getElementById('busuanzi_value_page_pv');
      var pageCtn = document.getElementById('busuanzi_container_page_pv');
      if (pageVal) pageVal.textContent = formatViewCount(data.page_pv);
      if (pageCtn) {
        pageCtn.style.display = pageCtn.classList.contains('tl-banner-views') ? 'inline-flex' : 'inline';
      }
      var seps = document.querySelectorAll('.tl-banner-views-sep');
      for (var i = 0; i < seps.length; i++) {
        seps[i].style.display = 'inline';
      }
    }
    if (data.site_pv != null && String(data.site_pv).trim() !== '') {
      var spvVal = document.getElementById('busuanzi_value_site_pv');
      var spvCtn = document.getElementById('busuanzi_container_site_pv');
      if (spvVal) spvVal.textContent = formatViewCount(data.site_pv);
      if (spvCtn) spvCtn.style.display = 'inline';
    }
    if (data.site_uv != null && String(data.site_uv).trim() !== '') {
      var suvVal = document.getElementById('busuanzi_value_site_uv');
      var suvCtn = document.getElementById('busuanzi_container_site_uv');
      if (suvVal) suvVal.textContent = formatViewCount(data.site_uv);
      if (suvCtn) suvCtn.style.display = 'inline';
    }
  }

  function fetchBusuanziJsonp(seq) {
    return new Promise(function(resolve, reject) {
      var cbName = '__siteBszCb_' + seq + '_' + Math.floor(Math.random() * 1000000);
      var scriptEl = document.createElement('script');
      var settled = false;
      var timer = setTimeout(function() {
        cleanup();
        reject(new Error('busuanzi timeout'));
      }, 3500);

      function cleanup() {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { delete window[cbName]; } catch (e) { window[cbName] = undefined; }
        if (scriptEl.parentNode) scriptEl.parentNode.removeChild(scriptEl);
      }

      window[cbName] = function(payload) {
        cleanup();
        if (payload && typeof payload === 'object') {
          resolve(payload);
        } else {
          reject(new Error('busuanzi invalid payload'));
        }
      };

      scriptEl.type = 'text/javascript';
      scriptEl.async = true;
      scriptEl.referrerPolicy = 'no-referrer-when-downgrade';
      scriptEl.src = 'https://busuanzi.ibruce.info/busuanzi?jsonpCallback=' + cbName;
      scriptEl.onerror = function() {
        cleanup();
        reject(new Error('busuanzi blocked or failed'));
      };
      (document.head || document.documentElement).appendChild(scriptEl);
    });
  }

  function fetchLeanCloudViewsFallback() {
    var cfg = window.CONFIG && window.CONFIG.web_analytics && window.CONFIG.web_analytics.leancloud;
    if (!cfg || !cfg.app_id || !cfg.app_key || !cfg.server_url) {
      return Promise.reject(new Error('leancloud not configured'));
    }
    var base = String(cfg.server_url).replace(/\/+$/, '') + '/1.1';
    var headers = {
      'X-LC-Id': cfg.app_id,
      'X-LC-Key': cfg.app_key,
      'Content-Type': 'application/json'
    };
    var target = decodeURI(window.location.pathname.replace(/\/*(index\.html)?$/, '/'));
    var isLocal = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
    var allowIncr = !!(window.CONFIG.web_analytics.enable && !(window.Fluid && window.Fluid.ctx && window.Fluid.ctx.dnt) && !isLocal);

    return window.fetch(base + '/classes/Counter?where=' + encodeURIComponent(JSON.stringify({ target: target })), {
      method: 'GET',
      headers: headers
    }).then(function(r) {
      if (!r.ok) throw new Error('LC HTTP ' + r.status);
      return r.json();
    }).then(function(res) {
      var rec = res && res.results && res.results[0];
      if (rec) {
        var nextTime = (Number(rec.time) || 0) + (allowIncr ? 1 : 0);
        if (allowIncr && rec.objectId) {
          window.fetch(base + '/classes/Counter/' + encodeURIComponent(rec.objectId), {
            method: 'PUT',
            headers: headers,
            body: JSON.stringify({ time: { __op: 'Increment', amount: 1 } })
          }).catch(function() {});
        }
        return { page_pv: nextTime };
      }
      if (allowIncr) {
        return window.fetch(base + '/classes/Counter', {
          method: 'POST',
          headers: headers,
          body: JSON.stringify({ target: target, time: 1 })
        }).then(function() { return { page_pv: 1 }; }).catch(function() { return { page_pv: 1 }; });
      }
      return { page_pv: 1 };
    });
  }

  function refreshPageViews() {
    var hasAny = document.getElementById('busuanzi_container_page_pv') ||
      document.getElementById('busuanzi_container_site_pv') ||
      document.getElementById('busuanzi_container_site_uv');
    if (!hasAny) return;
    var seq = ++viewsReqSeq;
    fetchBusuanziJsonp(seq).then(function(payload) {
      if (seq !== viewsReqSeq) return;
      applyViewCounts(payload);
    }).catch(function() {
      if (seq !== viewsReqSeq) return;
      if (!document.getElementById('busuanzi_container_page_pv')) return;
      fetchLeanCloudViewsFallback().then(function(payload) {
        if (seq !== viewsReqSeq) return;
        applyViewCounts(payload);
      }).catch(function() {});
    });
  }

  function ensureInitialPageViews() {
    var checks = 0;
    function poll() {
      checks += 1;
      var pageCtn = document.getElementById('busuanzi_container_page_pv');
      var pageVal = document.getElementById('busuanzi_value_page_pv');
      if (pageCtn && pageVal) {
        var raw = String(pageVal.textContent || '').trim();
        var visible = pageCtn.style.display && pageCtn.style.display !== 'none';
        if (visible && raw) {
          applyViewCounts({
            page_pv: raw,
            site_pv: (document.getElementById('busuanzi_value_site_pv') || {}).textContent,
            site_uv: (document.getElementById('busuanzi_value_site_uv') || {}).textContent
          });
          return;
        }
        if (checks >= 7) {
          refreshPageViews();
          return;
        }
        setTimeout(poll, 350);
      }
    }
    setTimeout(poll, 350);
  }

  function syncPageScripts(nextDoc) {
    var nextScripts = Array.prototype.slice.call(nextDoc.querySelectorAll('script[data-page-asset][src]'));
    var chain = Promise.resolve();
    nextScripts.forEach(function(s) {
      var srcAttr = s.getAttribute('src') || '';
      if (!srcAttr) return;
      if (document.querySelector('script[src="' + srcAttr.replace(/"/g, '\\"') + '"]')) return;
      chain = chain.then(function() {
        return new Promise(function(resolve) {
          var el = document.createElement('script');
          el.src = srcAttr;
          el.defer = true;
          el.setAttribute('data-page-asset', s.getAttribute('data-page-asset') || '1');
          el.onload = resolve;
          el.onerror = resolve;
          document.body.appendChild(el);
        });
      });
    });
    return chain;
  }

  function syncDocumentSettings(nextDoc) {
    document.title = nextDoc.title;
    var nextHtml = nextDoc.documentElement;
    if (nextHtml) {
      var currentHtml = document.documentElement;
      var lang = nextHtml.getAttribute('lang');
      if (lang) {
        currentHtml.setAttribute('lang', lang);
      }
      var schema = nextHtml.getAttribute('data-default-color-scheme');
      if (schema) {
        currentHtml.setAttribute('data-default-color-scheme', schema);
      } else {
        currentHtml.removeAttribute('data-default-color-scheme');
      }
    }
  }

  function refreshLazyImages() {
    // Always unwrap critical UI & hover-revealed images (About avatar, WeChat QR popup)
    // because hidden hover elements never intersect viewport observers and PJAX swaps skip img-lazyload.js.
    var eagerImgs = document.querySelectorAll('.about-avatar img[lazyload], .qr-img[lazyload], .qr-trigger img[lazyload]');
    for (var e = 0; e < eagerImgs.length; e++) {
      eagerImgs[e].removeAttribute('srcset');
      eagerImgs[e].removeAttribute('lazyload');
    }

    var lazyImgs = document.querySelectorAll('img[lazyload]');
    var offset = (window.CONFIG && window.CONFIG.lazyload && window.CONFIG.lazyload.offset_factor) || 2;
    for (var i = 0; i < lazyImgs.length; i++) {
      (function(img) {
        if (window.Fluid && window.Fluid.utils && typeof window.Fluid.utils.waitElementVisible === 'function') {
          window.Fluid.utils.waitElementVisible(img, function() {
            img.removeAttribute('srcset');
            img.removeAttribute('lazyload');
          }, offset);
        } else {
          img.removeAttribute('srcset');
          img.removeAttribute('lazyload');
        }
      })(lazyImgs[i]);
    }
  }

  function refreshPageScripts() {
    if (window.Fluid && window.Fluid.boot) {
      if (window.Fluid.events) {
        if (typeof window.Fluid.events.registerParallaxEvent === 'function') {
          window.Fluid.events.registerParallaxEvent();
        }
        if (typeof window.Fluid.events.registerScrollDownArrowEvent === 'function') {
          window.Fluid.events.registerScrollDownArrowEvent();
        }
        if (typeof window.Fluid.events.registerScrollTopArrowEvent === 'function') {
          window.Fluid.events.registerScrollTopArrowEvent();
        }
        if (typeof window.Fluid.events.registerImageLoadedEvent === 'function') {
          window.Fluid.events.registerImageLoadedEvent();
        }
      }
      if (typeof window.Fluid.boot.refresh === 'function') {
        try { window.Fluid.boot.refresh(); } catch (e) {}
      }
    }
    refreshLazyImages();
    refreshPageViews();
    document.dispatchEvent(new CustomEvent('site:page-loaded', {
      detail: {
        url: window.location.href
      }
    }));
  }

  function navigate(url, options) {
    var nextUrl = typeof url === 'string' ? new URL(url, window.location.href) : url;
    if (state.navigating) {
      return Promise.resolve();
    }
    state.navigating = true;
    document.documentElement.classList.add(NAV_LOCK_CLASS);

    return window.fetch(nextUrl.href, {
      credentials: 'same-origin'
    }).then(function(res) {
      if (!res.ok) {
        throw new Error('Failed to load page');
      }
      return res.text();
    }).then(function(html) {
      var parser = new DOMParser();
      var nextDoc = parser.parseFromString(html, 'text/html');
      var nextMain = nextDoc.querySelector('main');
      var currentMain = document.querySelector('main');
      if (!nextMain || !currentMain) {
        window.location.href = nextUrl.href;
        return;
      }

      return syncPageAssets(nextDoc).then(function() {
        if (window.tocbot && typeof window.tocbot.destroy === 'function') {
          try { window.tocbot.destroy(); } catch (e) {}
        }
        syncDocumentSettings(nextDoc);
        syncPageHeader(nextDoc);
      var persistentSearch = document.getElementById('modalSearch');
      if (persistentSearch && currentMain.contains(persistentSearch)) {
        persistentSearch.parentNode.removeChild(persistentSearch);
      }
      replaceNode(currentMain, nextMain, 'main');
      if (persistentSearch) {
        var replacementSearch = currentMain.querySelector('#modalSearch');
        if (replacementSearch && replacementSearch.parentNode) {
          replacementSearch.parentNode.replaceChild(persistentSearch, replacementSearch);
        } else {
          currentMain.appendChild(persistentSearch);
        }
      }

      if (options && options.push) {
        window.history.pushState({ url: nextUrl.href }, '', nextUrl.href);
      }

      if (nextUrl.hash) {
        var hashTarget = document.getElementById(nextUrl.hash.slice(1));
        if (hashTarget) {
          hashTarget.scrollIntoView();
        }
      } else {
        window.scrollTo(0, 0);
      }

      return executeScriptsWithin(currentMain).then(function() {
          return syncPageScripts(nextDoc);
        }).then(function() {
          refreshPageScripts();
        });
      });
    }).catch(function() {
      window.location.href = nextUrl.href;
    }).finally(function() {
      state.navigating = false;
      document.documentElement.classList.remove(NAV_LOCK_CLASS);
    });
  }

  function bindNavigation() {
    if (document.documentElement.getAttribute('data-site-nav-bound') === '1') {
      return;
    }
    document.documentElement.setAttribute('data-site-nav-bound', '1');

    document.addEventListener('click', function(event) {
      var link = event.target && event.target.closest ? event.target.closest('a') : null;
      if (!shouldHandleLink(link, event)) {
        return;
      }
      event.preventDefault();
      navigate(link.href, { push: true });
    });

    window.addEventListener('popstate', function() {
      navigate(window.location.href, { push: false });
    });
  }

  function init() {
    state.host = createPlayerHost();
    var persisted = loadPersistedState();
    state.collapsed = typeof persisted.collapsed === 'boolean' ? persisted.collapsed : true;
    state.docked = state.collapsed;
    syncCollapsedUI();
    syncDockedUI();
    bindHostDockToggle();

    // Defer APlayer CDN CSS/JS & playlist fetch until browser is idle (or user clicks dock)
    // so initial First Contentful Paint is never blocked on any page.
    var idleBoot = function() {
      bootstrapPlayer();
    };
    if (state.collapsed === false) {
      idleBoot();
    } else if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(idleBoot, { timeout: 3500 });
    } else {
      window.setTimeout(idleBoot, 1800);
    }

    bindNavigation();
    refreshLazyImages();
    ensureInitialPageViews();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
