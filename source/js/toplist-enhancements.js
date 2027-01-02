(function() {
  'use strict';

  var PREFS_KEY = 'toplist_workspace_prefs_v1';
  var DAY_CACHE_NAME = 'toplist-day-cache-v3';
  var MAX_BASELINE_GAP_HOURS = 4;

  var lifecycle = window.__toplistV6Lifecycle || (window.__toplistV6Lifecycle = {
    pageLoadedBound: false,
    abortController: null,
    portal: null,
    observer: null
  });

  var appState = {
    root: null,
    dayDataBase: '/toplist/day-data/',
    searchBase: '/toplist/search/',
    indexUrl: '/toplist/index.json',
    recentBundleUrl: '/toplist/recent-7d.json',
    index: null,
    indexByDate: {},
    dayCache: {},
    inFlightDays: {},
    recentBundleLoaded: false,
    searchCache: {},
    currentDate: '',
    currentHour: '',
    view: 'hourly', // 'hourly' | 'digest' | 'compare'
    filter: 'all',
    category: '',
    hideAds: false,
    showMutedTemporarily: false,
    sort: 'rank',
    search: '',
    compareRightDate: '',
    compareRightHour: '',
    monthlyKey: '',
    monthlyCategory: '',
    monthlySeq: 0,
    prefs: { watchlist: [], mutelist: [], sort: 'rank', hideAds: false, density: 'comfortable' },
    prefsVersion: 0,
    requestSeq: 0,
    loadingTimer: null,
    playTimer: null,
    isPlaying: false,
    playSpeed: 1,
    activeOverlay: null,
    lastFocus: null,
    flashTitle: ''
  };

  /* -------------------- Utilities -------------------- */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isDesktop() {
    return window.matchMedia && window.matchMedia('(min-width: 768px)').matches;
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function getSignal() {
    return lifecycle.abortController ? lifecycle.abortController.signal : undefined;
  }

  function on(target, event, handler, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    var signal = getSignal();
    var finalOpts = opts && typeof opts === 'object' ? Object.assign({}, opts) : (opts ? { capture: true } : {});
    if (signal) finalOpts.signal = signal;
    target.addEventListener(event, handler, finalOpts);
  }

  function toUtcHourIndex(dateStr, hourStr) {
    var m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    var h = String(hourStr || '').slice(0, 2);
    if (!m || !/^\d{2}$/.test(h)) return null;
    var hourNum = Number(h);
    if (!isFinite(hourNum)) return null;
    return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hourNum) / 3600000);
  }

  function buildWeiboUrl(title) {
    return 'https://s.weibo.com/weibo?q=%23' + encodeURIComponent(String(title || '').trim()) + '%23';
  }

  function formatHeat(n) {
    var num = Number(n);
    if (!isFinite(num) || num <= 0) return '';
    return String(Math.round(num)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function formatHeatCompact(n) {
    var num = Number(n);
    if (!isFinite(num) || num === 0) return '0';
    var abs = Math.abs(num);
    var sign = num > 0 ? '+' : '-';
    if (abs >= 10000) {
      return sign + (abs / 10000).toFixed(abs >= 100000 ? 0 : 1) + '\u4e07';
    }
    return sign + formatHeat(abs);
  }

  function formatHeatShort(n) {
    var num = Number(n);
    if (!isFinite(num) || num <= 0) return '--';
    if (num >= 10000) {
      return (num / 10000).toFixed(num >= 1000000 ? 0 : 1) + '\u4e07';
    }
    return formatHeat(num);
  }

  function loadPrefs() {
    var defaults = { watchlist: [], mutelist: [], sort: 'rank', hideAds: false, density: 'comfortable' };
    try {
      var raw = window.localStorage.getItem(PREFS_KEY);
      if (!raw) return defaults;
      var parsed = JSON.parse(raw);
      var validSorts = ['rank', 'heat', 'rise', 'heat-delta'];
      return {
        watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist.filter(Boolean) : [],
        mutelist: Array.isArray(parsed.mutelist) ? parsed.mutelist.filter(Boolean) : [],
        sort: validSorts.indexOf(parsed.sort) >= 0 ? parsed.sort : 'rank',
        hideAds: !!parsed.hideAds,
        density: parsed.density === 'compact' ? 'compact' : 'comfortable'
      };
    } catch (err) {
      return defaults;
    }
  }

  function savePrefs() {
    appState.prefsVersion += 1;
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(appState.prefs));
    } catch (err) {}
  }

  function matchesKeywords(title, list) {
    if (!list || !list.length) return false;
    var low = String(title || '').toLowerCase();
    for (var i = 0; i < list.length; i++) {
      var kw = String(list[i] || '').trim().toLowerCase();
      if (kw && low.indexOf(kw) !== -1) return true;
    }
    return false;
  }

  function showToast(msg) {
    var portal = ensurePortal();
    var old = portal.querySelector('.tl-toast');
    if (old) old.remove();
    var el = document.createElement('div');
    el.className = 'tl-toast';
    el.setAttribute('role', 'status');
    el.textContent = msg;
    portal.appendChild(el);
    setTimeout(function() {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 2000);
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(function() {
        showToast(successMsg || '\u5df2\u590d\u5236\u5230\u526a\u8d34\u677f');
      }).catch(function() {
        fallbackCopy(text, successMsg);
      });
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, successMsg) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(successMsg || '\u5df2\u590d\u5236\u5230\u526a\u8d34\u677f');
    } catch (err) {}
    document.body.removeChild(ta);
  }

  function downloadFile(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
  }

  /* -------------------- Data Normalization & Analytics -------------------- */
  function normalizeDayPayload(raw) {
    if (!raw) return null;
    if (raw.v === 2 && Array.isArray(raw.hours)) {
      return raw;
    }
    // Backward compatibility with legacy v1 day payload
    if (Array.isArray(raw.panels)) {
      return {
        v: 2,
        d: raw.date || '',
        u: raw.updatedAt || '',
        prev: null,
        hours: raw.panels.map(function(p) {
          return {
            h: p.hourLabel || '--',
            t: p.updatedAt || '',
            e: (p.entries || []).map(function(e) {
              return [e.title || '', Number(String(e.heat || '').replace(/,/g, '')) || 0, '', '', 0, e.url || ''];
            })
          };
        })
      };
    }
    return null;
  }

  function expandTuple(tuple, rank) {
    var title = tuple[0] || '';
    var heat = Number(tuple[1]) || 0;
    var label = tuple[2] || '';
    var cat = tuple[3] || '';
    var cats = cat ? String(cat).split(/[,，、\/]+/).map(function(s) { return s.trim(); }).filter(Boolean) : [];
    var isAd = !!tuple[4];
    var url = tuple[5] || buildWeiboUrl(title);
    return {
      rank: rank,
      title: title,
      heat: heat,
      label: label,
      cat: cat,
      cats: cats,
      isAd: isAd,
      url: url
    };
  }

  function canUseCacheStorage() {
    return typeof window !== 'undefined' && 'caches' in window && typeof window.caches.open === 'function';
  }

  function buildDayCacheUrl(dateStr) {
    var base = String(appState.dayDataBase || '/toplist/day-data/').replace(/\/?$/, '/');
    var meta = appState.indexByDate[dateStr];
    var ver = meta ? ('?v=3&c=' + (meta.c || 0) + '&u=' + encodeURIComponent(meta.u || '')) : '?v=3';
    return base + 'toplist-day-' + encodeURIComponent(dateStr) + '.json' + ver;
  }

  function isPersistableDay(dateStr) {
    var latestDate = appState.index && appState.index.days && appState.index.days[0] ? appState.index.days[0].d : '';
    return !!(dateStr && latestDate && dateStr < latestDate);
  }

  function readDayFromCacheStorage(dateStr) {
    if (!canUseCacheStorage() || !isPersistableDay(dateStr)) {
      return Promise.resolve(null);
    }
    var cacheKey = buildDayCacheUrl(dateStr);
    return window.caches.open(DAY_CACHE_NAME)
      .then(function(cache) { return cache.match(cacheKey); })
      .then(function(res) { return res ? res.json() : null; })
      .then(function(raw) { return normalizeDayPayload(raw); })
      .catch(function() { return null; });
  }

  function writeDayToCacheStorage(dateStr, normPayload) {
    if (!canUseCacheStorage() || !isPersistableDay(dateStr) || !normPayload) {
      return Promise.resolve();
    }
    var cacheKey = buildDayCacheUrl(dateStr);
    return window.caches.open(DAY_CACHE_NAME)
      .then(function(cache) {
        var res = new Response(JSON.stringify(normPayload), {
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
        return cache.put(cacheKey, res);
      })
      .catch(function() {});
  }

  function fetchDay(dateStr) {
    if (!dateStr) return Promise.resolve(null);
    if (appState.dayCache[dateStr]) {
      return Promise.resolve(appState.dayCache[dateStr]);
    }
    if (appState.inFlightDays[dateStr]) {
      return appState.inFlightDays[dateStr];
    }

    var base = String(appState.dayDataBase || '/toplist/day-data/').replace(/\/?$/, '/');
    var url = isPersistableDay(dateStr)
      ? buildDayCacheUrl(dateStr)
      : (base + 'toplist-day-' + encodeURIComponent(dateStr) + '.json');

    var promise = readDayFromCacheStorage(dateStr).then(function(cached) {
      if (cached) {
        appState.dayCache[dateStr] = cached;
        return cached;
      }
      return fetch(url, { credentials: 'same-origin' })
        .then(function(res) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          return res.json();
        })
        .then(function(raw) {
          var norm = normalizeDayPayload(raw);
          if (norm) {
            appState.dayCache[dateStr] = norm;
            writeDayToCacheStorage(dateStr, norm);
          }
          return norm;
        });
    }).finally(function() {
      delete appState.inFlightDays[dateStr];
    });

    appState.inFlightDays[dateStr] = promise;
    return promise;
  }

  function prefetchDay(dateStr) {
    if (!dateStr || appState.dayCache[dateStr] || appState.inFlightDays[dateStr]) return;
    if (appState.indexByDate && !appState.indexByDate[dateStr]) return;
    fetchDay(dateStr).catch(function() {});
  }

  function prefetchRecentBundle() {
    if (appState.recentBundleLoaded || !appState.recentBundleUrl || !appState.index || !appState.index.days) {
      return;
    }
    appState.recentBundleLoaded = true;
    var recentTargets = appState.index.days.slice(1, 8).map(function(d) { return d.d; });
    if (!recentTargets.length) return;

    // First hydrate any already-persisted recent days from local Cache Storage (0 network cost!)
    Promise.all(recentTargets.map(function(dt) {
      if (appState.dayCache[dt]) return Promise.resolve(true);
      return readDayFromCacheStorage(dt).then(function(cached) {
        if (cached) {
          appState.dayCache[dt] = cached;
          return true;
        }
        return false;
      });
    })).then(function(results) {
      var missingAny = results.some(function(ok) { return !ok; });
      if (!missingAny) return;

      var sigParts = recentTargets.map(function(dt) {
        var meta = appState.indexByDate[dt];
        return (meta ? (meta.c || 0) : 0);
      });
      var bundleUrl = appState.recentBundleUrl + (appState.recentBundleUrl.indexOf('?') === -1 ? '?' : '&') +
        'v=3_' + encodeURIComponent(recentTargets[0] + '_' + sigParts.join('.'));
      if (canUseCacheStorage() && typeof window.caches.delete === 'function') {
        window.caches.delete('toplist-day-cache-v2').catch(function() {});
      }

      return fetch(bundleUrl, { credentials: 'same-origin' })
        .then(function(res) { return res.ok ? res.json() : null; })
        .then(function(bundle) {
          if (!bundle || !bundle.days) return;
          Object.keys(bundle.days).forEach(function(dt) {
            var norm = normalizeDayPayload(bundle.days[dt]);
            if (norm) {
              appState.dayCache[dt] = norm;
              writeDayToCacheStorage(dt, norm);
            }
          });
        })
        .catch(function() {});
    });
  }

  function registerToplistSw() {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    var loc = window.location;
    var allowed = loc.protocol === 'https:' || loc.hostname === 'localhost' || loc.hostname === '127.0.0.1';
    if (!allowed) return;
    var swUrl = String(appState.indexUrl || '/toplist/index.json').replace(/[^/]+$/, 'sw.js');
    var scopeUrl = String(appState.indexUrl || '/toplist/index.json').replace(/[^/]+$/, '');
    navigator.serviceWorker.register(swUrl, { scope: scopeUrl }).catch(function() {});
  }

  function scheduleIdlePrefetch() {
    var run = function() {
      if (!appState.root) return;
      prefetchRecentBundle();
      registerToplistSw();
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1200 });
    } else {
      setTimeout(run, 400);
    }
  }

  function fetchSearchMonth(monthKey) {
    if (appState.searchCache[monthKey]) {
      return Promise.resolve(appState.searchCache[monthKey]);
    }
    var base = String(appState.searchBase || '/toplist/search/').replace(/\/?$/, '/');
    var latestMonth = appState.index && appState.index.months && appState.index.months[0] ? appState.index.months[0] : '';
    var ver = monthKey === latestMonth
      ? ('?v=3&h=' + (appState.index ? (appState.index.totalHours || 0) : 0))
      : '?v=3';
    var url = base + encodeURIComponent(monthKey) + '.json' + ver;
    return fetch(url, { credentials: 'same-origin' })
      .then(function(res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function(data) {
        appState.searchCache[monthKey] = data;
        return data;
      });
  }

  function computeHourSnapshot(dayData, hourLabel) {
    if (!dayData || !dayData.hours || !dayData.hours.length) return null;
    var cacheKey = (hourLabel || '') + '|' + appState.prefsVersion;
    if (dayData._snapCache && dayData._snapCache[cacheKey]) {
      return dayData._snapCache[cacheKey];
    }
    var idx = 0;
    for (var i = 0; i < dayData.hours.length; i++) {
      if (dayData.hours[i].h === hourLabel) {
        idx = i;
        break;
      }
    }
    var curr = dayData.hours[idx];
    var prev = dayData.hours[idx + 1] || null;
    var prevDate = dayData.d;
    if (!prev && dayData.prev) {
      prev = dayData.prev;
      prevDate = dayData.prev.d;
    }

    var hasBaseline = false;
    var gapHours = null;
    var crossDay = false;
    var compareFrom = '';
    var prevRankMap = {};
    var prevHeatMap = {};

    if (prev && prev.e) {
      var cIdx = toUtcHourIndex(dayData.d, curr.h);
      var pIdx = toUtcHourIndex(prevDate, prev.h);
      gapHours = cIdx !== null && pIdx !== null ? cIdx - pIdx : null;
      if (gapHours !== null && gapHours > 0 && gapHours <= MAX_BASELINE_GAP_HOURS) {
        hasBaseline = true;
        crossDay = prevDate !== dayData.d;
        compareFrom = crossDay ? (prevDate.slice(5) + ' ' + prev.h) : prev.h;
        for (var p = 0; p < prev.e.length; p++) {
          var pTitle = prev.e[p][0];
          if (!prevRankMap[pTitle]) {
            prevRankMap[pTitle] = p + 1;
            prevHeatMap[pTitle] = Number(prev.e[p][1]) || 0;
          }
        }
      }
    }

    var maxHeat = 1;
    for (var k = 0; k < curr.e.length; k++) {
      var hVal = Number(curr.e[k][1]) || 0;
      if (hVal > maxHeat) maxHeat = hVal;
    }

    var stats = { total: curr.e.length, new: 0, up: 0, down: 0, same: 0, dropped: 0, watchHits: 0, adCount: 0 };
    var categories = {};
    var currentTitles = {};

    var entries = curr.e.map(function(tuple, index) {
      var e = expandTuple(tuple, index + 1);
      currentTitles[e.title] = true;
      if (e.isAd) stats.adCount += 1;
      for (var ci = 0; ci < e.cats.length; ci++) {
        categories[e.cats[ci]] = (categories[e.cats[ci]] || 0) + 1;
      }
      e.isWatchHit = matchesKeywords(e.title, appState.prefs.watchlist);
      e.isMuted = matchesKeywords(e.title, appState.prefs.mutelist);
      if (e.isWatchHit) stats.watchHits += 1;
      e.heatPct = e.heat > 0 ? Math.min(100, Math.max(4, Math.round(Math.pow(e.heat / maxHeat, 0.72) * 100))) : 0;

      if (!hasBaseline) {
        e.direction = 'none';
        e.delta = null;
        e.heatDelta = null;
        e.shortLabel = '';
        e.longLabel = '\u6682\u65e0\u66f4\u8fd1\u57fa\u51c6\u65f6\u6bb5\u53ef\u5bf9\u6bd4';
        e.emphasis = 'default';
      } else {
        var prevRank = prevRankMap[e.title];
        var refText = gapHours === 1 && !crossDay ? '\u8f83\u4e0a\u4e00\u5c0f\u65f6' : ('\u8f83 ' + compareFrom);
        if (!prevRank) {
          e.direction = 'new';
          e.delta = null;
          e.heatDelta = null;
          e.shortLabel = 'NEW';
          e.longLabel = refText + '\u65b0\u4e0a\u699c';
          e.emphasis = 'new';
          stats.new += 1;
        } else {
          var delta = prevRank - e.rank;
          var prevHeat = prevHeatMap[e.title] || 0;
          e.delta = delta;
          e.heatDelta = prevHeat > 0 && e.heat > 0 ? (e.heat - prevHeat) : null;
          if (delta > 0) {
            e.direction = 'up';
            e.shortLabel = '\u25b2 +' + delta;
            e.longLabel = refText + '\u4e0a\u5347 ' + delta + ' \u4f4d\uff08\u539f #' + prevRank + '\uff09';
            e.emphasis = delta >= 5 ? 'rise' : 'default';
            stats.up += 1;
          } else if (delta < 0) {
            e.direction = 'down';
            e.shortLabel = '\u25bc ' + delta;
            e.longLabel = refText + '\u4e0b\u964d ' + Math.abs(delta) + ' \u4f4d\uff08\u539f #' + prevRank + '\uff09';
            e.emphasis = 'default';
            stats.down += 1;
          } else {
            e.direction = 'same';
            e.shortLabel = '\u2014';
            e.longLabel = refText + '\u6301\u5e73';
            e.emphasis = 'default';
            stats.same += 1;
          }
        }
      }
      return e;
    });

    var dropped = [];
    if (hasBaseline && prev && prev.e) {
      var prevMaxHeat = 1;
      for (var pm = 0; pm < prev.e.length; pm++) {
        if ((Number(prev.e[pm][1]) || 0) > prevMaxHeat) prevMaxHeat = Number(prev.e[pm][1]) || 0;
      }
      for (var d = 0; d < prev.e.length; d++) {
        var de = expandTuple(prev.e[d], d + 1);
        if (!currentTitles[de.title]) {
          de.direction = 'dropped';
          de.shortLabel = '\u843d\u699c (\u539f#' + de.rank + ')';
          de.longLabel = '\u4e0a\u4e00\u57fa\u51c6\u65f6\u6bb5\u6392\u540d #' + de.rank + '\uff0c\u672c\u65f6\u6bb5\u5df2\u843d\u699c';
          de.emphasis = de.rank <= 15 ? 'rise' : 'default';
          de.heatPct = de.heat > 0 ? Math.min(100, Math.max(4, Math.round(Math.pow(de.heat / prevMaxHeat, 0.72) * 100))) : 0;
          de.isWatchHit = matchesKeywords(de.title, appState.prefs.watchlist);
          de.isMuted = matchesKeywords(de.title, appState.prefs.mutelist);
          dropped.push(de);
        }
      }
      stats.dropped = dropped.length;
    }

    var compareText = !hasBaseline
      ? '\u6682\u65e0\u66f4\u8fd1\u57fa\u51c6\u65f6\u6bb5\u53ef\u5bf9\u6bd4'
      : (gapHours === 1 && !crossDay
        ? '\u5bf9\u6bd4 ' + compareFrom + '\uff08\u4e0a\u4e00\u5c0f\u65f6\uff09'
        : (gapHours === 1 && crossDay
          ? '\u5bf9\u6bd4\u6628\u65e5 ' + compareFrom
          : '\u5bf9\u6bd4 ' + compareFrom + '\uff08\u95f4\u9694 ' + gapHours + ' \u5c0f\u65f6\uff09'));

    var snapResult = {
      date: dayData.d,
      hourIndex: idx,
      hour: curr.h,
      updatedAt: curr.t || '',
      pinned: curr.g || [],
      hasBaseline: hasBaseline,
      compareFrom: compareFrom,
      gapHours: gapHours,
      crossDay: crossDay,
      compareText: compareText,
      stats: stats,
      categories: categories,
      entries: entries,
      dropped: dropped
    };
    if (!dayData._snapCache) dayData._snapCache = {};
    dayData._snapCache[cacheKey] = snapResult;
    return snapResult;
  }

  function computeDailyDigest(dayData) {
    if (!dayData || !dayData.hours || !dayData.hours.length) return null;
    if (dayData._digestCache) return dayData._digestCache;
    var chronoHours = dayData.hours.slice().reverse();
    var topicMap = {};
    var hourlyActivity = [];
    var risers = [];
    var prevRankMap = null;
    var prevHourIdx = null;

    if (dayData.prev && dayData.prev.e) {
      var pIdx = toUtcHourIndex(dayData.prev.d, dayData.prev.h);
      if (pIdx !== null) {
        prevHourIdx = pIdx;
        prevRankMap = {};
        for (var pr = 0; pr < dayData.prev.e.length; pr++) {
          var pt = dayData.prev.e[pr][0];
          if (!prevRankMap[pt]) prevRankMap[pt] = pr + 1;
        }
      }
    }

    for (var h = 0; h < chronoHours.length; h++) {
      var hr = chronoHours[h];
      var curHourIdx = toUtcHourIndex(dayData.d, hr.h);
      var hasBase = prevRankMap && prevHourIdx !== null && curHourIdx !== null && (curHourIdx - prevHourIdx) > 0 && (curHourIdx - prevHourIdx) <= MAX_BASELINE_GAP_HOURS;
      var totalHeat = 0;
      var maxHeat = 0;
      var newCount = 0;
      var topTitle = hr.e.length ? hr.e[0][0] : '';
      var currRankMap = {};

      for (var i = 0; i < hr.e.length; i++) {
        var row = hr.e[i];
        var title = row[0] || '';
        var heat = Number(row[1]) || 0;
        var rank = i + 1;
        if (!currRankMap[title]) currRankMap[title] = rank;
        totalHeat += heat;
        if (heat > maxHeat) maxHeat = heat;

        var rec = topicMap[title];
        if (!rec) {
          rec = {
            title: title,
            hoursCount: 0,
            rankSum: 0,
            bestRank: rank,
            maxHeat: heat,
            peakHour: hr.h,
            firstHour: hr.h,
            lastHour: hr.h,
            ranks: []
          };
          topicMap[title] = rec;
        }
        rec.hoursCount += 1;
        rec.rankSum += rank;
        if (rank < rec.bestRank) rec.bestRank = rank;
        if (heat > rec.maxHeat) {
          rec.maxHeat = heat;
          rec.peakHour = hr.h;
        }
        rec.lastHour = hr.h;
        rec.ranks.push({ h: hr.h, r: rank, heat: heat });

        if (hasBase) {
          var prevRank = prevRankMap[title];
          if (!prevRank) {
            newCount += 1;
            if (rank <= 8) {
              risers.push({ title: title, hour: hr.h, rank: rank, delta: null, type: 'debut', score: (12 - rank) * 6 });
            }
          } else {
            var delta = prevRank - rank;
            if (delta >= 5) {
              risers.push({ title: title, hour: hr.h, rank: rank, delta: delta, type: 'climb', score: delta * 2 + (51 - rank) });
            }
          }
        }
      }

      prevRankMap = currRankMap;
      prevHourIdx = curHourIdx;

      hourlyActivity.push({
        hour: hr.h,
        totalHeat: totalHeat,
        maxHeat: maxHeat,
        newCount: newCount,
        topTitle: topTitle
      });
    }

    var allTopics = Object.keys(topicMap).map(function(k) {
      var r = topicMap[k];
      r.avgRank = r.rankSum / r.hoursCount;
      r.dominanceScore = r.hoursCount * 12 + (51 - r.avgRank) * 1.1;
      return r;
    });

    var topDominant = allTopics.slice().sort(function(a, b) {
      if (b.hoursCount !== a.hoursCount) return b.hoursCount - a.hoursCount;
      return a.avgRank - b.avgRank;
    }).slice(0, 10);

    var topPeakHeat = allTopics.slice().sort(function(a, b) {
      return b.maxHeat - a.maxHeat;
    }).slice(0, 10);

    var riserBest = {};
    for (var rIdx = 0; rIdx < risers.length; rIdx++) {
      var item = risers[rIdx];
      if (!riserBest[item.title] || item.score > riserBest[item.title].score) {
        riserBest[item.title] = item;
      }
    }
    var topRisers = Object.keys(riserBest).map(function(k) { return riserBest[k]; })
      .sort(function(a, b) { return b.score - a.score; })
      .slice(0, 10);

    var busiestHour = hourlyActivity.slice().sort(function(a, b) { return b.totalHeat - a.totalHeat; })[0] || null;

    dayData._digestCache = {
      date: dayData.d,
      hourCount: chronoHours.length,
      uniqueCount: allTopics.length,
      allTopics: allTopics,
      peakTopic: topPeakHeat[0] || null,
      busiestHour: busiestHour,
      hourlyActivity: hourlyActivity,
      topDominant: topDominant,
      topPeakHeat: topPeakHeat,
      topRisers: topRisers
    };
    return dayData._digestCache;
  }

  var RELATED_STOP_BIGRAMS = {
    '\u56de\u5e94': 1, '\u600e\u4e48': 1, '\u4ec0\u4e48': 1, '\u771f\u7684': 1, '\u4e00\u4e2a': 1,
    '\u4e00\u8d77': 1, '\u81ea\u5df1': 1, '\u8fd9\u4e48': 1, '\u53ef\u4ee5': 1, '\u4e0d\u4f1a': 1,
    '\u4e3a\u4ec0': 1, '\u5b98\u65b9': 1, '\u901a\u62a5': 1, '\u6700\u65b0': 1, '\u4eca\u5929': 1,
    '\u4eca\u5e74': 1, '\u5fae\u535a': 1, '\u89c6\u9891': 1, '\u7f51\u53cb': 1, '\u4e0d\u662f': 1,
    '\u8fd9\u662f': 1, '\u90fd\u662f': 1, '\u8fd8\u662f': 1, '\u6ca1\u6709': 1, '\u5df2\u7ecf': 1,
    '\u73b0\u5728': 1, '\u65f6\u5019': 1, '\u539f\u6765': 1, '\u611f\u89c9': 1, '\u592a\u597d': 1
  };

  function extractTopicTokens(title) {
    var tokens = {};
    var str = String(title || '').trim();
    if (!str) return tokens;

    // Alphanumeric entities (e.g. SU7, iPhone, AI, v2ray, 4AM), skipping standalone years 2024..2029
    var enMatches = str.toLowerCase().match(/[a-z0-9]{2,}/g);
    if (enMatches) {
      for (var i = 0; i < enMatches.length; i++) {
        var tok = enMatches[i];
        if (/^202[0-9]$/.test(tok)) continue;
        tokens['e:' + tok] = true;
      }
    }

    // CJK 2-char bigrams across contiguous Han character spans
    var cjkSpans = str.match(/[\u4e00-\u9fff]{2,}/g);
    if (cjkSpans) {
      for (var s = 0; s < cjkSpans.length; s++) {
        var span = cjkSpans[s];
        for (var c = 0; c < span.length - 1; c++) {
          var bg = span.slice(c, c + 2);
          if (!RELATED_STOP_BIGRAMS[bg]) {
            tokens['c:' + bg] = true;
          }
        }
      }
    }
    return tokens;
  }

  function ensureRelatedIndex(dayData) {
    if (dayData._relIndex) return dayData._relIndex;
    var digest = computeDailyDigest(dayData);
    var topics = (digest && digest.allTopics) ? digest.allTopics : [];
    var df = {};
    var entries = [];
    for (var i = 0; i < topics.length; i++) {
      var toks = extractTopicTokens(topics[i].title);
      var keys = Object.keys(toks);
      for (var k = 0; k < keys.length; k++) {
        df[keys[k]] = (df[keys[k]] || 0) + 1;
      }
      entries.push({ topic: topics[i], tokens: toks, keys: keys });
    }
    var n = Math.max(1, topics.length);
    var idf = {};
    Object.keys(df).forEach(function(k) {
      idf[k] = Math.log((n + 1) / (df[k] + 1)) + 1;
    });
    for (var e = 0; e < entries.length; e++) {
      var norm = 0;
      var ks = entries[e].keys;
      for (var j = 0; j < ks.length; j++) {
        var w = idf[ks[j]] || 1;
        norm += w * w;
      }
      entries[e].norm = Math.sqrt(norm) || 1;
    }
    dayData._relIndex = { entries: entries, df: df, idf: idf, total: n };
    return dayData._relIndex;
  }

  function computeRelatedTopics(dayData, targetTitle) {
    if (!dayData || !targetTitle) return [];
    var idx = ensureRelatedIndex(dayData);
    var targetToks = extractTopicTokens(targetTitle);
    var targetKeys = Object.keys(targetToks);
    if (!targetKeys.length) return [];

    var tNormSq = 0;
    for (var k = 0; k < targetKeys.length; k++) {
      var tw = idx.idf[targetKeys[k]] || 1;
      tNormSq += tw * tw;
    }
    var tNorm = Math.sqrt(tNormSq) || 1;
    var rareDfLimit = Math.max(8, Math.floor(idx.total * 0.08));
    var targetLower = targetTitle.toLowerCase();
    var scored = [];

    for (var i = 0; i < idx.entries.length; i++) {
      var cand = idx.entries[i];
      if (cand.topic.title === targetTitle) continue;
      var dot = 0;
      var shared = 0;
      var hasRare = false;
      for (var j = 0; j < targetKeys.length; j++) {
        var key = targetKeys[j];
        if (cand.tokens[key]) {
          var w = idx.idf[key] || 1;
          dot += w * w;
          shared += 1;
          if ((idx.df[key] || 999) <= rareDfLimit) hasRare = true;
        }
      }
      if (!shared) continue;
      var cos = dot / (tNorm * cand.norm);
      var candLower = cand.topic.title.toLowerCase();
      var containsBonus = (targetLower.length >= 3 && candLower.indexOf(targetLower) !== -1) ||
        (candLower.length >= 3 && targetLower.indexOf(candLower) !== -1) ? 0.25 : 0;
      var score = cos + containsBonus;
      if (score >= 0.22 && (hasRare || shared >= 2 || containsBonus > 0)) {
        scored.push({ topic: cand.topic, score: score });
      }
    }

    scored.sort(function(a, b) {
      if (Math.abs(b.score - a.score) > 0.04) return b.score - a.score;
      return b.topic.hoursCount - a.topic.hoursCount || a.topic.bestRank - b.topic.bestRank;
    });
    return scored.slice(0, 5).map(function(x) { return x.topic; });
  }

  function collectCachedCrossDayPresence(title, currentDate) {
    var byDate = {};
    Object.keys(appState.dayCache).forEach(function(dt) {
      var dObj = appState.dayCache[dt];
      if (!dObj || !dObj.hours) return;
      var hoursCount = 0;
      var bestRank = 999;
      var maxHeat = 0;
      var peakHour = '';
      for (var h = 0; h < dObj.hours.length; h++) {
        var hr = dObj.hours[h];
        for (var i = 0; i < hr.e.length; i++) {
          if (hr.e[i][0] === title) {
            hoursCount += 1;
            var rk = i + 1;
            var ht = Number(hr.e[i][1]) || 0;
            if (rk < bestRank) bestRank = rk;
            if (ht >= maxHeat) {
              maxHeat = ht;
              peakHour = hr.h;
            }
            break;
          }
        }
      }
      if (hoursCount > 0) {
        byDate[dt] = {
          date: dt,
          hoursCount: hoursCount,
          bestRank: bestRank,
          maxHeat: maxHeat,
          peakHour: peakHour,
          isCurrent: dt === currentDate
        };
      }
    });
    return byDate;
  }

  function renderCrossDayHtml(byDate, monthMatches, loadingMonths) {
    var daysList = Object.keys(byDate).sort().map(function(k) { return byDate[k]; });
    var extraArchives = (monthMatches || []).filter(function(m) {
      return !byDate[m.peakDay];
    });

    var totalSpotted = daysList.length + extraArchives.length;
    if (totalSpotted <= 1 && !loadingMonths) {
      return '<div class="tl-crossday-empty">\u4eca\u65e5\u72ec\u7acb\u4e0a\u699c\u8bdd\u9898\uff08\u8fd1\u671f\u672a\u89c1\u8de8\u65e5\u5ef6\u7eed\u8bb0\u5f55\uff09</div>';
    }

    var badgeText = totalSpotted > 1
      ? ('\u8de8 ' + totalSpotted + ' \u5929\u4e0a\u699c \u00b7 \u70b9\u51fb\u8df3\u8f6c\u5f53\u65e5\u73b0\u573a')
      : '\u6b63\u5728\u68c0\u7d22\u540c\u6708\u5386\u53f2\u8bb0\u5f55...';

    var pills = daysList.map(function(d) {
      var cls = 'tl-crossday-pill' + (d.isCurrent ? ' is-current' : '');
      var attrs = d.isCurrent ? '' : (' data-drawer-jump-date="' + esc(d.date) + '" data-drawer-jump-hour="' + esc(d.peakHour) + '"');
      return '<button type="button" class="' + cls + '"' + attrs + (d.isCurrent ? ' disabled' : '') + '>' +
        '<strong>' + esc(d.date.slice(5)) + '</strong>' +
        '<span>#' + d.bestRank + ' \u00b7 ' + d.hoursCount + 'h' + (d.isCurrent ? ' (\u5f53\u524d)' : '') + '</span>' +
      '</button>';
    });

    extraArchives.forEach(function(m) {
      pills.push(
        '<button type="button" class="tl-crossday-pill" data-drawer-jump-date="' + esc(m.peakDay) + '" data-drawer-jump-hour="' + esc(m.peakHour) + '">' +
          '<strong>' + esc(m.peakDay.slice(5)) + '</strong>' +
          '<span>#' + m.bestRank + ' \u00b7 ' + m.hoursCount + 'h</span>' +
        '</button>'
      );
    });

    return '<div class="tl-crossday-meta">' + esc(badgeText) + '</div>' +
      '<div class="tl-crossday-pills">' + pills.join('') + '</div>';
  }

  function computeTopicTrajectory(dayData, title) {
    if (!dayData || !dayData.hours) return null;
    var chrono = dayData.hours.slice().reverse();
    var points = [];
    var bestRank = 999;
    var maxHeat = 0;
    var url = buildWeiboUrl(title);

    for (var i = 0; i < chrono.length; i++) {
      var hr = chrono[i];
      var found = null;
      for (var j = 0; j < hr.e.length; j++) {
        if (hr.e[j][0] === title) {
          found = expandTuple(hr.e[j], j + 1);
          break;
        }
      }
      if (found) {
        url = found.url;
        if (found.rank < bestRank) bestRank = found.rank;
        if (found.heat > maxHeat) maxHeat = found.heat;
        points.push({ hour: hr.h, rank: found.rank, heat: found.heat, present: true });
      } else {
        points.push({ hour: hr.h, rank: null, heat: 0, present: false });
      }
    }

    var presentPoints = points.filter(function(p) { return p.present; });
    return {
      date: dayData.d,
      title: title,
      url: url,
      points: points,
      presentPoints: presentPoints,
      hoursCount: presentPoints.length,
      bestRank: presentPoints.length ? bestRank : null,
      maxHeat: maxHeat,
      firstHour: presentPoints.length ? presentPoints[0].hour : '--',
      lastHour: presentPoints.length ? presentPoints[presentPoints.length - 1].hour : '--'
    };
  }

  /* -------------------- Pure SVG Chart Generators -------------------- */
  function renderSparklineSvg(ranks) {
    if (!ranks || ranks.length < 2) {
      return '<svg class="tl-spark" viewBox="0 0 54 20" aria-hidden="true"><line x1="4" y1="10" x2="50" y2="10" stroke="var(--tl-accent)" stroke-width="1.8" stroke-dasharray="2 2"/></svg>';
    }
    var w = 54, h = 20, pad = 2;
    var coords = ranks.map(function(pt, idx) {
      var x = pad + (idx / (ranks.length - 1)) * (w - pad * 2);
      var y = pad + ((Math.min(50, Math.max(1, pt.r)) - 1) / 49) * (h - pad * 2);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return '<svg class="tl-spark" viewBox="0 0 54 20" aria-hidden="true"><polyline fill="none" stroke="var(--tl-accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" points="' + coords + '"/></svg>';
  }

  function renderMiniActivitySvg(activity, activeHour) {
    if (!activity || !activity.length) return '';
    var w = 270, h = 88, padB = 18, padT = 12;
    var maxVal = 1;
    for (var i = 0; i < activity.length; i++) {
      if (activity[i].totalHeat > maxVal) maxVal = activity[i].totalHeat;
    }
    var step = w / activity.length;
    var barW = Math.max(4, Math.min(14, step - 3));
    var bars = activity.map(function(pt, idx) {
      var ratio = pt.totalHeat > 0 ? Math.pow(pt.totalHeat / maxVal, 0.72) : 0;
      var bh = Math.max(5, Math.round(ratio * (h - padB - padT)));
      var cx = idx * step + step / 2;
      var x = (cx - barW / 2).toFixed(1);
      var y = (h - padB - bh).toFixed(1);
      var isAct = pt.hour === activeHour;
      var dot = isAct
        ? '<circle cx="' + cx.toFixed(1) + '" cy="' + Math.max(4, (h - padB - bh - 5)).toFixed(1) + '" r="2.3" fill="var(--tl-accent)" pointer-events="none"/>'
        : '';
      var label = (idx === 0 || idx === activity.length - 1 || idx === Math.floor(activity.length / 2))
        ? '<text x="' + cx.toFixed(1) + '" y="' + (h - 3) + '" text-anchor="middle" font-size="9" fill="var(--tl-text-sec)">' + esc(pt.hour.slice(0, 2)) + '\u65f6</text>'
        : '';
      return '<rect class="tl-mini-bar' + (isAct ? ' is-active' : '') + '" data-action="pick-hour" data-hour="' + esc(pt.hour) + '" data-bar-heat="' + esc(formatHeatShort(pt.totalHeat)) + '" data-bar-new="' + pt.newCount + '" data-bar-top="' + esc(pt.topTitle) + '" x="' + x + '" y="' + y + '" width="' + barW.toFixed(1) + '" height="' + bh + '" rx="2.5"/>' + dot + label;
    }).join('');
    return '<svg class="tl-mini-chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="\u4eca\u65e5\u5404\u65f6\u6bb5\u70ed\u5ea6\u6ce2\u52a8">' + bars + '</svg>';
  }

  function renderDigestActivitySvg(activity) {
    if (!activity || !activity.length) return '';
    var w = 860, h = 160, padL = 16, padR = 16, padT = 18, padB = 26;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;
    var maxVal = 1;
    for (var i = 0; i < activity.length; i++) {
      if (activity[i].totalHeat > maxVal) maxVal = activity[i].totalHeat;
    }
    var step = plotW / activity.length;
    var barW = Math.max(8, Math.min(28, step - 6));
    var linePts = [];
    var bars = activity.map(function(pt, idx) {
      var bh = Math.max(6, Math.round((pt.totalHeat / maxVal) * plotH));
      var cx = padL + idx * step + step / 2;
      var x = cx - barW / 2;
      var y = padT + plotH - bh;
      linePts.push(cx.toFixed(1) + ',' + y.toFixed(1));
      var showLabel = activity.length <= 16 || idx % 2 === 0 || idx === activity.length - 1;
      var label = showLabel
        ? '<text x="' + cx.toFixed(1) + '" y="' + (h - 6) + '" text-anchor="middle" font-size="11" fill="var(--tl-text-sec)">' + esc(pt.hour.slice(0, 2)) + ':00</text>'
        : '';
      return '<rect class="tl-mini-bar" data-action="jump-hour-from-digest" data-hour="' + esc(pt.hour) + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh + '" rx="4"><title>' + esc(pt.hour + ' · \u603b\u70ed\u5ea6 ' + formatHeatShort(pt.totalHeat) + ' · NEW ' + pt.newCount + ' · Top1: ' + pt.topTitle) + '</title></rect>' + label;
    }).join('');
    var poly = linePts.length > 1
      ? '<polyline fill="none" stroke="var(--tl-new-fg)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + linePts.join(' ') + '" pointer-events="none"/>'
      : '';
    return '<svg class="tl-svg-chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="\u5168\u5929\u5404\u65f6\u6bb5\u70ed\u5ea6\u6ce2\u52a8">' + bars + poly + '</svg>';
  }

  function renderTrajectoryCharts(traj) {
    var pts = traj.points;
    if (!pts || !pts.length) return '';
    var w = 460, h = 156, padL = 32, padR = 14, padT = 16, padB = 24;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;

    // 1. Rank curve (inverted Y: 1 at top, 50 at bottom)
    var rankGuides = [1, 10, 25, 50].map(function(rk) {
      var y = padT + ((rk - 1) / 49) * plotH;
      return '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + y.toFixed(1) + '" stroke="var(--tl-border)" stroke-dasharray="3 3"/>' +
        '<text x="' + (padL - 5) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="var(--tl-text-sec)">#' + rk + '</text>';
    }).join('');

    var segments = [];
    var currentSeg = [];
    var dots = [];
    var xLabels = [];
    var denom = Math.max(1, pts.length - 1);

    for (var i = 0; i < pts.length; i++) {
      var x = padL + (pts.length === 1 ? plotW / 2 : (i / denom) * plotW);
      if (i === 0 || i === pts.length - 1 || (pts.length > 6 && i % Math.ceil(pts.length / 6) === 0)) {
        xLabels.push('<text x="' + x.toFixed(1) + '" y="' + (h - 5) + '" text-anchor="middle" font-size="10" fill="var(--tl-text-sec)">' + esc(pts[i].hour.slice(0, 2)) + '</text>');
      }
      if (pts[i].present) {
        var y = padT + ((Math.min(50, Math.max(1, pts[i].rank)) - 1) / 49) * plotH;
        currentSeg.push(x.toFixed(1) + ',' + y.toFixed(1));
        dots.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="4" fill="var(--tl-accent)" stroke="var(--tl-bg-card)" stroke-width="1.5"><title>' + esc(pts[i].hour + ' · #' + pts[i].rank + ' · \u70ed\u5ea6 ' + formatHeat(pts[i].heat)) + '</title></circle>');
      } else if (currentSeg.length) {
        segments.push(currentSeg);
        currentSeg = [];
      }
    }
    if (currentSeg.length) segments.push(currentSeg);

    var linesHtml = segments.map(function(seg) {
      return seg.length > 1
        ? '<polyline fill="none" stroke="var(--tl-accent)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" points="' + seg.join(' ') + '"/>'
        : '';
    }).join('');

    var rankSvg = '<div class="tl-svg-box"><h4 class="tl-svg-box__title">\u540d\u6b21\u8d70\u52bf\uff08\u8d8a\u9ad8\u8d8a\u9760\u524d\uff09</h4><svg class="tl-svg-chart" viewBox="0 0 ' + w + ' ' + h + '">' + rankGuides + linesHtml + dots.join('') + xLabels.join('') + '</svg></div>';

    // 2. Heat bar chart
    var maxHeat = Math.max(1, traj.maxHeat);
    var step = plotW / pts.length;
    var barW = Math.max(6, Math.min(24, step - 4));
    var heatBars = pts.map(function(pt, idx) {
      var cx = padL + idx * step + step / 2;
      if (!pt.present || !pt.heat) return '';
      var bh = Math.max(4, Math.round((pt.heat / maxHeat) * plotH));
      var y = padT + plotH - bh;
      return '<rect x="' + (cx - barW / 2).toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh + '" rx="3" fill="var(--tl-heat-fg)" opacity="0.78"><title>' + esc(pt.hour + ' · \u70ed\u5ea6 ' + formatHeat(pt.heat)) + '</title></rect>';
    }).join('');

    var heatSvg = '<div class="tl-svg-box"><h4 class="tl-svg-box__title">\u70ed\u5ea6\u53d8\u5316\uff08\u5cf0\u503c ' + esc(formatHeat(traj.maxHeat)) + '\uff09</h4><svg class="tl-svg-chart" viewBox="0 0 ' + w + ' ' + h + '">' + heatBars + xLabels.join('') + '</svg></div>';

    return rankSvg + heatSvg;
  }

  /* -------------------- Portal & Overlay Management -------------------- */
  function ensurePortal() {
    if (lifecycle.portal && document.body.contains(lifecycle.portal)) {
      return lifecycle.portal;
    }
    var stale = document.querySelectorAll('[data-tl-portal="1"]');
    for (var i = 0; i < stale.length; i++) stale[i].remove();
    var el = document.createElement('div');
    el.className = 'tl-portal-root';
    el.setAttribute('data-tl-portal', '1');
    document.body.appendChild(el);
    lifecycle.portal = el;
    return el;
  }

  function lockScroll() {
    var sw = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
    document.documentElement.classList.add('tl-overlay-open');
    document.documentElement.style.overflow = 'hidden';
    if (sw > 0 && isDesktop()) document.body.style.paddingRight = sw + 'px';
  }

  function unlockScroll() {
    document.documentElement.classList.remove('tl-overlay-open');
    document.documentElement.style.overflow = '';
    document.body.style.paddingRight = '';
  }

  function closePopovers() {
    var portal = lifecycle.portal;
    if (!portal) return;
    var pops = portal.querySelectorAll('.tl-popover, .tl-hour-tooltip');
    for (var i = 0; i < pops.length; i++) pops[i].remove();
  }

  function closeOverlay() {
    var portal = lifecycle.portal;
    if (portal) {
      var nodes = portal.querySelectorAll('.tl-backdrop, .tl-modal, .tl-drawer, .tl-popover');
      for (var i = 0; i < nodes.length; i++) nodes[i].remove();
    }
    unlockScroll();
    appState.activeOverlay = null;
    if (appState.root) {
      var trigger = appState.root.querySelector('.tl-date-trigger');
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
    }
    var restore = appState.lastFocus;
    appState.lastFocus = null;
    if (restore && document.contains(restore) && typeof restore.focus === 'function') {
      try { restore.focus({ preventScroll: true }); } catch (err) {}
    }
  }

  /* -------------------- Rendering Core UI -------------------- */
  function filterAndSortItems(snap) {
    var sourceList = appState.filter === 'dropped' ? snap.dropped : snap.entries;
    var q = String(appState.search || '').trim().toLowerCase();
    var mutedHiddenCount = 0;

    var out = sourceList.filter(function(item) {
      if (item.isMuted && !appState.showMutedTemporarily) {
        mutedHiddenCount += 1;
        return false;
      }
      if (appState.hideAds && item.isAd) return false;
      if (appState.category && (!item.cats || item.cats.indexOf(appState.category) === -1)) return false;

      if (appState.filter === 'changes' && (item.direction === 'same' || item.direction === 'none')) return false;
      if (appState.filter === 'new' && item.direction !== 'new') return false;
      if (appState.filter === 'up' && item.direction !== 'up') return false;
      if (appState.filter === 'down' && item.direction !== 'down') return false;
      if (appState.filter === 'same' && item.direction !== 'same') return false;
      if (appState.filter === 'top10' && item.rank > 10) return false;
      if (appState.filter === 'watch' && !item.isWatchHit) return false;

      if (q && item.title.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });

    if (appState.sort === 'heat') {
      out = out.slice().sort(function(a, b) { return b.heat - a.heat; });
    } else if (appState.sort === 'rise') {
      out = out.slice().sort(function(a, b) {
        var sa = a.direction === 'up' ? (a.delta || 0) : (a.direction === 'new' ? 100 - a.rank : -999);
        var sb = b.direction === 'up' ? (b.delta || 0) : (b.direction === 'new' ? 100 - b.rank : -999);
        return sb - sa || a.rank - b.rank;
      });
    } else if (appState.sort === 'heat-delta') {
      out = out.slice().sort(function(a, b) {
        var da = a.heatDelta != null ? a.heatDelta : -999999999;
        var db = b.heatDelta != null ? b.heatDelta : -999999999;
        return db - da || a.rank - b.rank;
      });
    }

    return { items: out, mutedHiddenCount: mutedHiddenCount };
  }

  function renderRowHtml(e, options) {
    var opts = options || {};
    var isFlash = appState.flashTitle && appState.flashTitle === e.title;
    var rowCls = 'tl-row' + (e.isWatchHit ? ' is-watch-hit' : '') + (isFlash ? ' is-flash-target' : '');
    var labelHtml = e.label
      ? '<span class="tl-wb-tag' + (e.isAd ? ' tl-wb-tag--ad' : '') + '">' + esc(e.label) + '</span>'
      : (e.isAd ? '<span class="tl-wb-tag tl-wb-tag--ad">\u5546</span>' : '');
    var catHtml = e.cats && e.cats.length
      ? e.cats.slice(0, 2).map(function(c) { return '<span class="tl-cat-tag">' + esc(c) + '</span>'; }).join('')
      : '';
    var watchHtml = e.isWatchHit ? '<span class="tl-watch-star" title="\u547d\u4e2d\u5173\u6ce8\u8bcd">\u2605</span>' : '';

    var trendHtml = e.direction !== 'none'
      ? '<span class="tl-trend tl-trend--' + esc(e.direction) + '" title="' + esc(e.longLabel) + '">' + esc(e.shortLabel) + '</span>'
      : '<span class="tl-trend tl-trend--empty" aria-hidden="true"></span>';

    var heatHtml = e.heat
      ? '<span class="tl-heat-cell" title="\u70ed\u5ea6 ' + esc(formatHeat(e.heat)) + '"><span class="tl-heat-val">' + esc(formatHeat(e.heat)) + '</span><span class="tl-heat-bar" style="--p:' + e.heatPct + '%" aria-hidden="true"></span></span>'
      : '<span class="tl-heat-cell tl-heat-cell--empty" aria-hidden="true"></span>';

    var deltaHtml = '<span class="tl-heat-delta tl-heat-delta--empty" aria-hidden="true"></span>';
    if (e.heatDelta && Math.abs(e.heatDelta) >= 10000) {
      var up = e.heatDelta > 0;
      deltaHtml = '<span class="tl-heat-delta tl-heat-delta--' + (up ? 'up' : 'down') + '" title="\u8f83\u4e0a\u4e00\u57fa\u51c6\u65f6\u6bb5\u70ed\u5ea6\u53d8\u5316">' + esc(formatHeatCompact(e.heatDelta)) + '</span>';
    }

    var actionsHtml = opts.compact ? '' : (
      '<span class="tl-row__actions">' +
        '<button type="button" class="tl-micro-btn tl-micro-btn--primary" data-action="open-trajectory" data-title="' + esc(e.title) + '" title="\u67e5\u770b\u4eca\u65e5\u6392\u540d\u4e0e\u70ed\u5ea6\u8f68\u8ff9" aria-label="\u67e5\u770b\u8d8b\u52bf\u8f68\u8ff9">' +
          '<svg viewBox="0 0 24 24"><path d="M3 17.5L9.5 11l4 4L21 6.5M21 6.5h-5m5 0v5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</button>' +
        '<button type="button" class="tl-micro-btn tl-micro-btn--secondary" data-action="copy-title" data-title="' + esc(e.title) + '" title="\u590d\u5236\u8bdd\u9898\u6807\u9898" aria-label="\u590d\u5236\u6807\u9898">' +
          '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>' +
        '</button>' +
        '<button type="button" class="tl-micro-btn tl-micro-btn--secondary" data-action="open-ext-search" data-title="' + esc(e.title) + '" title="\u591a\u5e73\u53f0\u641c\u7d22\u67e5\u8bc1" aria-label="\u591a\u5e73\u53f0\u641c\u7d22">' +
          '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.6 9h16.8M3.6 15h16.8M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>' +
        '</button>' +
      '</span>'
    );

    var compareAttr = opts.colSide ? (' data-compare-col="' + opts.colSide + '" data-topic-key="' + esc(e.title) + '"') : '';
    var rowTitleAttr = opts.compact ? '' : (' data-row-title="' + esc(e.title) + '"');

    return '<li class="' + rowCls + '" data-rank="' + e.rank + '" data-trend="' + esc(e.direction) + '" data-emphasis="' + esc(e.emphasis) + '"' + compareAttr + rowTitleAttr + '>' +
      '<span class="tl-rank" aria-hidden="true">' + e.rank + '</span>' +
      '<div class="tl-row__main">' +
        watchHtml +
        '<a class="tl-row__link" target="_blank" rel="noopener" href="' + esc(e.url) + '">' + esc(e.title) + '</a>' +
        labelHtml + catHtml +
      '</div>' +
      '<div class="tl-row__meta">' + trendHtml + heatHtml + deltaHtml + actionsHtml + '</div>' +
    '</li>';
  }

  function renderHeaderControls(dayData, snap) {
    var root = appState.root;
    if (!root || !dayData) return;

    var days = appState.index ? appState.index.days : [];
    var curIdx = -1;
    for (var i = 0; i < days.length; i++) {
      if (days[i].d === dayData.d) { curIdx = i; break; }
    }

    var prevDayBtn = root.querySelector('[data-action="prev-day"]');
    var nextDayBtn = root.querySelector('[data-action="next-day"]');
    if (prevDayBtn) prevDayBtn.disabled = curIdx < 0 || curIdx >= days.length - 1;
    if (nextDayBtn) nextDayBtn.disabled = curIdx <= 0;

    var dateLabel = root.querySelector('.tl-date-trigger__label');
    var dateMeta = root.querySelector('.tl-date-trigger__meta');
    if (dateLabel) dateLabel.textContent = dayData.d;
    if (dateMeta) dateMeta.textContent = dayData.hours.length + ' \u65f6\u6bb5';

    var dayPills = root.querySelectorAll('.tl-day-pill');
    for (var j = 0; j < dayPills.length; j++) {
      dayPills[j].classList.toggle('is-active', dayPills[j].getAttribute('data-date') === dayData.d);
    }

    var segBtns = root.querySelectorAll('.tl-seg-btn');
    for (var s = 0; s < segBtns.length; s++) {
      var activeView = segBtns[s].getAttribute('data-view') === appState.view;
      segBtns[s].classList.toggle('is-active', activeView);
      segBtns[s].setAttribute('aria-selected', activeView ? 'true' : 'false');
    }

    var cmpBadge = root.querySelector('[data-role="compare-badge"]');
    if (cmpBadge && snap) {
      var shortCmp = !snap.hasBaseline
        ? '\u65e0\u57fa\u51c6'
        : (snap.crossDay ? ('\u5bf9\u6bd4\u6628\u65e5 ' + snap.compareFrom.slice(-5)) : ('\u5bf9\u6bd4 ' + snap.compareFrom));
      cmpBadge.textContent = shortCmp;
      cmpBadge.setAttribute('title', snap.hour + ' \u00b7 ' + snap.compareText);
    }

    // Hour Strip (visible in hourly view)
    var hourWrap = root.querySelector('[data-role="hour-strip-wrap"]');
    var hourStrip = root.querySelector('.tl-hour-strip');
    if (hourWrap && hourStrip) {
      hourWrap.hidden = appState.view !== 'hourly';
      if (appState.view === 'hourly') {
        var htmlParts = [];
        for (var h = 0; h < dayData.hours.length; h++) {
          var hr = dayData.hours[h];
          var isActive = hr.h === appState.currentHour;
          htmlParts.push('<button type="button" class="tl-hour-tab' + (isActive ? ' is-active' : '') + '" role="tab" aria-selected="' + (isActive ? 'true' : 'false') + '" data-action="pick-hour" data-hour="' + esc(hr.h) + '">' + esc(hr.h) + '</button>');
          if (h < dayData.hours.length - 1) {
            var curH = Number(hr.h.slice(0, 2));
            var nxtH = Number(dayData.hours[h + 1].h.slice(0, 2));
            var missed = curH - nxtH - 1;
            if (missed > 0) {
              htmlParts.push('<span class="tl-hour-gap" title="\u7f3a\u5931 ' + missed + ' \u4e2a\u65f6\u6bb5\u6570\u636e">\u00b7\u00b7</span>');
            }
          }
        }
        hourStrip.innerHTML = htmlParts.join('');
      }
    }

    // Filter Controls Bar (visible in hourly & compare)
    var controlsBar = root.querySelector('[data-role="controls-bar"]');
    if (controlsBar) {
      var hideControls = appState.view === 'digest' || appState.view === 'monthly';
      controlsBar.hidden = hideControls;
      if (snap && !hideControls) {
        var pillsWrap = controlsBar.querySelector('.tl-filter-pills');
        var pills = [
          { id: 'all', cls: '', label: '\u5168\u90e8', n: snap.stats.total },
          { id: 'changes', cls: '', label: '\u53ea\u770b\u53d8\u5316', n: null }
        ];
        if (snap.hasBaseline) {
          pills.push({ id: 'new', cls: 'tl-pill--new', label: 'NEW', n: snap.stats.new });
          pills.push({ id: 'up', cls: 'tl-pill--up', label: '\u4e0a\u5347', n: snap.stats.up });
          pills.push({ id: 'down', cls: 'tl-pill--down', label: '\u4e0b\u964d', n: snap.stats.down });
          pills.push({ id: 'same', cls: 'tl-pill--same', label: '\u6301\u5e73', n: snap.stats.same });
          if (appState.view === 'hourly') {
            pills.push({ id: 'dropped', cls: 'tl-pill--dropped', label: '\u843d\u699c', n: snap.stats.dropped });
          }
        }
        pills.push({ id: 'top10', cls: '', label: 'Top10', n: null });
        if (appState.prefs.watchlist.length) {
          pills.push({ id: 'watch', cls: 'tl-pill--watch', label: '\u2605 \u5173\u6ce8', n: snap.stats.watchHits });
        }
        pillsWrap.innerHTML = pills.map(function(p) {
          var act = appState.filter === p.id;
          return '<button type="button" class="tl-pill ' + p.cls + (act ? ' is-active' : '') + '" data-filter="' + p.id + '" aria-pressed="' + (act ? 'true' : 'false') + '">' +
            p.label + (p.n !== null ? ' <span class="tl-pill__n">' + p.n + '</span>' : '') +
          '</button>';
        }).join('');
      }
      var searchInput = controlsBar.querySelector('[data-role="local-search"]');
      if (searchInput && searchInput.value !== appState.search) searchInput.value = appState.search;
      var sortSelect = controlsBar.querySelector('[data-role="sort-select"]');
      if (sortSelect && sortSelect.value !== appState.sort) sortSelect.value = appState.sort;
      var densityBtn = controlsBar.querySelector('[data-action="toggle-density"]');
      if (densityBtn) {
        var isCmp = appState.prefs.density === 'compact';
        densityBtn.classList.toggle('is-active', isCmp);
        densityBtn.setAttribute('aria-pressed', isCmp ? 'true' : 'false');
      }
    }
    updatePlayControls();

    // Floating Sticky Bar sync
    var floatDate = root.querySelector('[data-role="float-date"]');
    var floatHour = root.querySelector('[data-role="float-hour"]');
    var prevHourBtn = root.querySelector('.tl-floating-bar [data-action="prev-hour"]');
    var nextHourBtn = root.querySelector('.tl-floating-bar [data-action="next-hour"]');
    if (floatDate) floatDate.textContent = appState.view === 'monthly' ? (appState.monthlyKey || dayData.d.slice(0, 7)) : dayData.d;
    if (floatHour) floatHour.textContent = appState.view === 'digest' ? '\u5f53\u65e5\u7cbe\u534e' : (appState.view === 'monthly' ? '\u6708\u5ea6\u603b\u89c8' : appState.currentHour);
    if (snap && prevHourBtn && nextHourBtn) {
      prevHourBtn.disabled = snap.hourIndex >= dayData.hours.length - 1;
      nextHourBtn.disabled = snap.hourIndex <= 0;
    }
  }

  function renderHourlyView(dayData, snap) {
    var body = appState.root.querySelector('[data-role="workspace-body"]');
    var filtered = filterAndSortItems(snap);
    var digest = computeDailyDigest(dayData);

    var floatCount = appState.root.querySelector('[data-role="float-count"]');
    if (floatCount) {
      var denom = appState.filter === 'dropped' ? snap.dropped.length : snap.entries.length;
      floatCount.textContent = filtered.items.length + ' / ' + denom;
    }

    // Pinned bar if present
    var pinnedHtml = '';
    if (snap.pinned && snap.pinned.length) {
      pinnedHtml = snap.pinned.map(function(p) {
        return '<div class="tl-pinned-bar"><span class="tl-pinned-tag">\u7f6e\u9876</span><a target="_blank" rel="noopener" href="' + esc(p[1] || buildWeiboUrl(p[0])) + '">' + esc(p[0]) + '</a></div>';
      }).join('');
    }

    // Dynamic Category & Ad filter bar (only if data has categories or ads)
    var catKeys = Object.keys(snap.categories || {});
    var catBarHtml = '';
    if (catKeys.length || snap.stats.adCount > 0) {
      var catBtns = catKeys.sort(function(a, b) { return snap.categories[b] - snap.categories[a]; }).slice(0, 8).map(function(cat) {
        var act = appState.category === cat;
        return '<button type="button" class="tl-pill' + (act ? ' is-active' : '') + '" data-action="pick-cat" data-cat="' + esc(cat) + '">' + esc(cat) + ' <span class="tl-pill__n">' + snap.categories[cat] + '</span></button>';
      }).join('');
      var adBtn = snap.stats.adCount > 0
        ? '<button type="button" class="tl-pill' + (appState.hideAds ? ' is-active' : '') + '" data-action="toggle-ads">' + (appState.hideAds ? '\u5df2\u9690\u85cf\u5e7f\u544a (' + snap.stats.adCount + ')' : '\u8fc7\u6ee4\u5e7f\u544a (' + snap.stats.adCount + ')') + '</button>'
        : '';
      catBarHtml = '<div class="tl-cat-bar">' + catBtns + adBtn + '</div>';
    }

    var muteHtml = '';
    if (filtered.mutedHiddenCount > 0) {
      muteHtml = '<div class="tl-mute-banner"><span>\u5df2\u6309\u5c4f\u853d\u8bcd\u9690\u85cf ' + filtered.mutedHiddenCount + ' \u6761\u70ed\u641c</span><button type="button" class="tl-link-btn" data-action="toggle-muted-temp">\u4e34\u65f6\u663e\u793a</button></div>';
    } else if (appState.showMutedTemporarily && appState.prefs.mutelist.length) {
      muteHtml = '<div class="tl-mute-banner"><span>\u5f53\u524d\u6b63\u5728\u663e\u793a\u5df2\u5c4f\u853d\u8bdd\u9898</span><button type="button" class="tl-link-btn" data-action="toggle-muted-temp">\u6062\u590d\u5c4f\u853d</button></div>';
    }

    var listHtml = filtered.items.length
      ? '<ol class="tl-list">' + filtered.items.map(function(e) { return renderRowHtml(e); }).join('') + '</ol>'
      : '<div class="tl-empty-state">\u5f53\u524d\u7b5b\u9009\u6761\u4ef6\u4e0b\u6682\u65e0\u5339\u914d\u70ed\u641c <button type="button" class="tl-link-btn" data-action="reset-filters">\u91cd\u7f6e\u7b5b\u9009</button></div>';

    // Right Insight Sidebar
    var domItemsHtml = digest && digest.topDominant.length
      ? digest.topDominant.slice(0, 5).map(function(t) {
        return '<li class="tl-side-item" data-action="open-trajectory" data-title="' + esc(t.title) + '"><span class="tl-side-item__title">' + esc(t.title) + '</span><span class="tl-side-item__tag">' + t.hoursCount + 'h \u00b7 #' + t.bestRank + '</span></li>';
      }).join('')
      : '';

    var topDropped = snap.dropped.filter(function(d) { return d.rank <= 15; }).slice(0, 5);
    var dropSideHtml = topDropped.length
      ? '<div class="tl-side-card"><div class="tl-side-card__head"><h3 class="tl-side-card__title">\u521a\u521a\u843d\u699c\uff08\u539f Top15\uff09</h3><button type="button" class="tl-link-btn" data-filter="dropped">\u5168\u90e8 ' + snap.stats.dropped + '</button></div><ul class="tl-side-list">' +
        topDropped.map(function(d) {
          return '<li class="tl-side-item" data-action="open-trajectory" data-title="' + esc(d.title) + '"><span class="tl-side-item__title">' + esc(d.title) + '</span><span class="tl-side-item__tag">\u539f #' + d.rank + '</span></li>';
        }).join('') +
      '</ul></div>'
      : '';

    var watchHits = snap.entries.filter(function(e) { return e.isWatchHit; }).slice(0, 5);
    var watchCardHtml = '<div class="tl-side-card"><div class="tl-side-card__head"><h3 class="tl-side-card__title">\u2605 \u6211\u7684\u5173\u6ce8\u8bcd</h3><button type="button" class="tl-link-btn" data-action="open-prefs">\u8bbe\u7f6e</button></div>' +
      (appState.prefs.watchlist.length
        ? (watchHits.length
          ? '<ul class="tl-side-list">' + watchHits.map(function(w) {
            return '<li class="tl-side-item" data-action="open-trajectory" data-title="' + esc(w.title) + '"><span class="tl-side-item__title">' + esc(w.title) + '</span><span class="tl-side-item__tag">#' + w.rank + '</span></li>';
          }).join('') + '</ul>'
          : '<div class="tl-side-card__sub">\u672c\u65f6\u6bb5\u6682\u65e0\u547d\u4e2d\uff08\u5df2\u5173\u6ce8 ' + appState.prefs.watchlist.length + ' \u4e2a\u8bcd\uff09</div>')
        : '<div class="tl-side-card__sub">\u6dfb\u52a0 AI\u3001Claude\u3001A\u80a1\u7b49\u5173\u952e\u8bcd\uff0c\u4e0a\u699c\u81ea\u52a8\u9ad8\u4eae\u63d0\u9192</div>') +
    '</div>';

    var activeActivityPt = null;
    if (digest && digest.hourlyActivity) {
      for (var ai = 0; ai < digest.hourlyActivity.length; ai++) {
        if (digest.hourlyActivity[ai].hour === snap.hour) {
          activeActivityPt = digest.hourlyActivity[ai];
          break;
        }
      }
    }
    var chartMetaText = activeActivityPt
      ? (snap.hour + ' \u603b\u70ed\u5ea6 ' + formatHeatShort(activeActivityPt.totalHeat) + (snap.hasBaseline ? (' \u00b7 NEW ' + snap.stats.new) : ''))
      : '\u70b9\u51fb\u67f1\u6761\u5207\u6362\u65f6\u6bb5';

    var weeklyTop = (appState.index && Array.isArray(appState.index.weeklyTop)) ? appState.index.weeklyTop.slice(0, 3) : [];
    var weeklySideHtml = weeklyTop.length
      ? '<div class="tl-side-card"><div class="tl-side-card__head"><h3 class="tl-side-card__title">\u8fd1 7 \u65e5\u5e38\u9752 Top 3</h3><button type="button" class="tl-link-btn" data-action="set-view" data-view="monthly">\u6708\u5ea6\u603b\u89c8</button></div><ul class="tl-side-list">' +
        weeklyTop.map(function(w) {
          var wTitle = w[0] || '';
          var wHours = Number(w[1]) || 0;
          var wDays = Number(w[2]) || 1;
          var wDate = w[4] || '';
          var wHour = w[5] || '';
          return '<li class="tl-side-item" data-action="open-weekly-topic" data-title="' + esc(wTitle) + '" data-peak-date="' + esc(wDate) + '" data-peak-hour="' + esc(wHour) + '"><span class="tl-side-item__title">' + esc(wTitle) + '</span><span class="tl-side-item__tag">' + wHours + 'h \u00b7 ' + wDays + '\u5929</span></li>';
        }).join('') +
      '</ul></div>'
      : '';

    var curMd = dayData.d ? dayData.d.slice(5) : '';
    var curYr = dayData.d ? dayData.d.slice(0, 4) : '';
    var sameMdDays = (curMd && appState.index && Array.isArray(appState.index.days))
      ? appState.index.days.filter(function(d) { return d.d && d.d.slice(5) === curMd && d.d.slice(0, 4) !== curYr; })
      : [];
    var historyTodayHtml = sameMdDays.length
      ? '<div class="tl-side-card tl-side-card--history"><div class="tl-side-card__head"><h3 class="tl-side-card__title">\u5386\u53f2\u4e0a\u7684\u4eca\u5929</h3><span class="tl-side-card__sub">' + esc(curMd) + '</span></div><ul class="tl-side-list">' +
        sameMdDays.slice(0, 3).map(function(hd) {
          return '<li class="tl-side-item" data-action="jump-history-day" data-date="' + esc(hd.d) + '"><span class="tl-side-item__title">' + esc(hd.top || hd.d) + '</span><span class="tl-side-item__tag">' + esc(hd.d.slice(0, 4)) + '\u5e74</span></li>';
        }).join('') +
      '</ul></div>'
      : '';

    var sidebarHtml =
      '<div class="tl-side-card">' +
        '<div class="tl-side-card__head"><h3 class="tl-side-card__title">\u5f53\u65e5\u70ed\u5ea6\u6ce2\u52a8</h3><span class="tl-side-card__sub tl-side-card__sub--stat">' + esc(chartMetaText) + '</span></div>' +
        (digest ? renderMiniActivitySvg(digest.hourlyActivity, snap.hour) : '') +
      '</div>' +
      '<div class="tl-side-card">' +
        '<div class="tl-side-card__head"><h3 class="tl-side-card__title">\u5f53\u65e5\u9738\u699c Top 5</h3><button type="button" class="tl-link-btn" data-action="set-view" data-view="digest">\u5b8c\u6574\u7cbe\u534e</button></div>' +
        '<ul class="tl-side-list">' + domItemsHtml + '</ul>' +
      '</div>' +
      weeklySideHtml +
      historyTodayHtml +
      dropSideHtml +
      watchCardHtml;

    body.innerHTML =
      '<div class="tl-hourly-layout">' +
        '<section class="tl-main-pane" data-role="main-pane">' + pinnedHtml + catBarHtml + muteHtml + listHtml + '</section>' +
        '<aside class="tl-insight-sidebar" data-role="insight-sidebar">' + sidebarHtml + '</aside>' +
      '</div>';

    if (appState.flashTitle) {
      var target = body.querySelector('.is-flash-target');
      if (target && typeof target.scrollIntoView === 'function') {
        setTimeout(function() { target.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, 80);
      }
      setTimeout(function() { appState.flashTitle = ''; }, 2400);
    }
  }

  function renderDigestView(dayData) {
    var body = appState.root.querySelector('[data-role="workspace-body"]');
    var digest = computeDailyDigest(dayData);
    if (!digest) {
      body.innerHTML = '<div class="tl-empty-state">\u6682\u65e0\u5f53\u65e5\u6570\u636e</div>';
      return;
    }

    var kpisHtml =
      '<div class="tl-kpi-grid">' +
        '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u6536\u5f55\u65f6\u6bb5</span><strong class="tl-kpi-card__value">' + digest.hourCount + ' \u5c0f\u65f6</strong><span class="tl-kpi-card__note">' + esc(dayData.d) + '</span></div>' +
        '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u5f53\u65e5\u53bb\u91cd\u8bdd\u9898</span><strong class="tl-kpi-card__value">' + digest.uniqueCount + ' \u6761</strong><span class="tl-kpi-card__note">\u7d2f\u8ba1\u4e0a\u699c\u72ec\u7acb\u8bdd\u9898</span></div>' +
        '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u5f53\u65e5\u5cf0\u503c\u70ed\u5ea6</span><strong class="tl-kpi-card__value">' + esc(digest.peakTopic ? formatHeatShort(digest.peakTopic.maxHeat) : '--') + '</strong><span class="tl-kpi-card__note">' + esc(digest.peakTopic ? digest.peakTopic.title : '') + '</span></div>' +
        '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u6700\u6d3b\u8dc3\u65f6\u6bb5</span><strong class="tl-kpi-card__value">' + esc(digest.busiestHour ? digest.busiestHour.hour : '--') + '</strong><span class="tl-kpi-card__note">' + esc(digest.busiestHour ? ('Top1: ' + digest.busiestHour.topTitle) : '') + '</span></div>' +
      '</div>';

    var chartHtml =
      '<div class="tl-chart-card">' +
        '<div class="tl-chart-card__head"><h3 class="tl-chart-card__title">\u5168\u5929\u8206\u60c5\u70ed\u5ea6\u6ce2\u52a8</h3><span class="tl-chart-card__sub">\u70b9\u51fb\u4efb\u610f\u65f6\u6bb5\u67f1\u6761\u5373\u53ef\u8df3\u8f6c\u8be5\u5c0f\u65f6\u699c\u5355</span></div>' +
        renderDigestActivitySvg(digest.hourlyActivity) +
      '</div>';

    var col1 = digest.topDominant.map(function(t, idx) {
      return '<div class="tl-digest-item" data-action="open-trajectory" data-title="' + esc(t.title) + '">' +
        '<span class="tl-digest-rank">' + (idx + 1) + '</span>' +
        '<div class="tl-digest-item__body"><div class="tl-digest-item__title">' + esc(t.title) + '</div><div class="tl-digest-item__sub">\u5728\u699c ' + t.hoursCount + 'h \u00b7 \u6700\u9ad8 #' + t.bestRank + ' \u00b7 \u5747\u4f4d #' + t.avgRank.toFixed(1) + '</div></div>' +
        renderSparklineSvg(t.ranks) +
      '</div>';
    }).join('');

    var col2 = digest.topPeakHeat.map(function(t, idx) {
      return '<div class="tl-digest-item" data-action="open-trajectory" data-title="' + esc(t.title) + '">' +
        '<span class="tl-digest-rank">' + (idx + 1) + '</span>' +
        '<div class="tl-digest-item__body"><div class="tl-digest-item__title">' + esc(t.title) + '</div><div class="tl-digest-item__sub">\u5cf0\u503c ' + esc(t.peakHour) + ' \u00b7 \u6700\u9ad8 #' + t.bestRank + '</div></div>' +
        '<span class="tl-heat">' + esc(formatHeatShort(t.maxHeat)) + '</span>' +
      '</div>';
    }).join('');

    var col3 = digest.topRisers.length
      ? digest.topRisers.map(function(r, idx) {
        var badge = r.type === 'climb'
          ? '<span class="tl-trend tl-trend--up">\u25b2 +' + r.delta + '</span>'
          : '<span class="tl-trend tl-trend--new">\u7a7a\u964d #' + r.rank + '</span>';
        return '<div class="tl-digest-item" data-action="open-trajectory" data-title="' + esc(r.title) + '">' +
          '<span class="tl-digest-rank">' + (idx + 1) + '</span>' +
          '<div class="tl-digest-item__body"><div class="tl-digest-item__title">' + esc(r.title) + '</div><div class="tl-digest-item__sub">' + esc(r.hour) + ' \u51b2\u81f3 #' + r.rank + '</div></div>' +
          badge +
        '</div>';
      }).join('')
      : '<div class="tl-empty-state">\u5f53\u65e5\u6682\u65e0\u660e\u663e\u98d9\u5347\u8bb0\u5f55</div>';

    body.innerHTML =
      '<div class="tl-digest">' +
        kpisHtml +
        chartHtml +
        '<div class="tl-digest-cols">' +
          '<section class="tl-digest-card"><h3 class="tl-digest-card__title">\ud83c\udfc6 \u5f53\u65e5\u9738\u699c\u738b Top 10</h3>' + col1 + '</section>' +
          '<section class="tl-digest-card"><h3 class="tl-digest-card__title">\ud83d\udd25 \u5f53\u65e5\u70ed\u5ea6\u5dc5\u5cf0 Top 10</h3>' + col2 + '</section>' +
          '<section class="tl-digest-card"><h3 class="tl-digest-card__title">\ud83d\ude80 \u5f53\u65e5\u6700\u5927\u9ed1\u9a6c Top 10</h3>' + col3 + '</section>' +
        '</div>' +
      '</div>';
  }

  function ensureCompareTarget(leftDay) {
    var days = appState.index ? appState.index.days : [];
    if (!appState.compareRightDate) {
      var lIdx = 0;
      for (var i = 0; i < leftDay.hours.length; i++) {
        if (leftDay.hours[i].h === appState.currentHour) { lIdx = i; break; }
      }
      if (leftDay.hours[lIdx + 1]) {
        appState.compareRightDate = leftDay.d;
        appState.compareRightHour = leftDay.hours[lIdx + 1].h;
      } else {
        var dIdx = days.findIndex(function(d) { return d.d === leftDay.d; });
        if (dIdx >= 0 && days[dIdx + 1]) {
          appState.compareRightDate = days[dIdx + 1].d;
          appState.compareRightHour = '';
        } else {
          appState.compareRightDate = leftDay.d;
          appState.compareRightHour = leftDay.hours[leftDay.hours.length - 1].h;
        }
      }
    }
  }

  function renderCompareView(leftDay, leftSnap) {
    var body = appState.root.querySelector('[data-role="workspace-body"]');
    ensureCompareTarget(leftDay);

    fetchDay(appState.compareRightDate).then(function(rightDay) {
      if (!rightDay || appState.view !== 'compare') return;
      if (!appState.compareRightHour || !rightDay.hours.some(function(h) { return h.h === appState.compareRightHour; })) {
        appState.compareRightHour = rightDay.hours[0].h;
      }
      var rightSnap = computeHourSnapshot(rightDay, appState.compareRightHour);
      var leftFiltered = filterAndSortItems(leftSnap);
      var rightFiltered = filterAndSortItems(rightSnap);

      var leftMap = {}, rightMap = {};
      leftSnap.entries.forEach(function(e) { leftMap[e.title] = e.rank; });
      rightSnap.entries.forEach(function(e) { rightMap[e.title] = e.rank; });

      var sharedCount = 0;
      Object.keys(leftMap).forEach(function(t) { if (rightMap[t]) sharedCount += 1; });
      var onlyLeft = leftSnap.entries.length - sharedCount;
      var onlyRight = rightSnap.entries.length - sharedCount;

      var recentDays = (appState.index ? appState.index.days : []).slice(0, 30);
      function buildDateOpts(selected) {
        var list = recentDays.slice();
        if (selected && !list.some(function(d) { return d.d === selected; })) {
          list.unshift({ d: selected });
        }
        return list.map(function(d) {
          return '<option value="' + esc(d.d) + '"' + (d.d === selected ? ' selected' : '') + '>' + esc(d.d) + '</option>';
        }).join('');
      }
      function buildHourOpts(dayObj, selected) {
        return dayObj.hours.map(function(h) {
          return '<option value="' + esc(h.h) + '"' + (h.h === selected ? ' selected' : '') + '>' + esc(h.h) + '</option>';
        }).join('');
      }

      var barHtml =
        '<div class="tl-compare-bar">' +
          '<div class="tl-compare-pickers">' +
            '<span class="tl-compare-slot">\u5de6\u680f' +
              '<select data-action="cmp-left-date" aria-label="\u5de6\u680f\u65e5\u671f">' + buildDateOpts(leftDay.d) + '</select>' +
              '<select data-action="cmp-left-hour" aria-label="\u5de6\u680f\u65f6\u6bb5">' + buildHourOpts(leftDay, leftSnap.hour) + '</select>' +
            '</span>' +
            '<span>vs</span>' +
            '<span class="tl-compare-slot">\u53f3\u680f' +
              '<select data-action="cmp-right-date" aria-label="\u53f3\u680f\u65e5\u671f">' + buildDateOpts(rightDay.d) + '</select>' +
              '<select data-action="cmp-right-hour" aria-label="\u53f3\u680f\u65f6\u6bb5">' + buildHourOpts(rightDay, rightSnap.hour) + '</select>' +
            '</span>' +
            '<button type="button" class="tl-float-btn" data-action="cmp-preset-yesterday">\u5bf9\u6bd4\u6628\u65e5\u540c\u65f6\u6bb5</button>' +
            '<button type="button" class="tl-float-btn" data-action="cmp-swap">\u4e92\u6362\u5de6\u53f3</button>' +
          '</div>' +
          '<div class="tl-compare-summary">' +
            '<span>\u5171\u6709 <strong>' + sharedCount + '</strong> \u6761</span>' +
            '<span>\u00b7 \u5de6\u680f\u65b0\u589e <strong>' + onlyLeft + '</strong></span>' +
            '<span>\u00b7 \u53f3\u680f\u5df2\u843d\u699c <strong>' + onlyRight + '</strong></span>' +
          '</div>' +
        '</div>';

      var leftCol =
        '<section class="tl-compare-col">' +
          '<div class="tl-compare-col__head"><span class="tl-compare-col__title">' + esc(leftDay.d + ' ' + leftSnap.hour) + '</span><span class="tl-side-card__sub">' + leftFiltered.items.length + ' / ' + leftSnap.entries.length + '</span></div>' +
          '<ol class="tl-list">' + leftFiltered.items.map(function(e) { return renderRowHtml(e, { compact: true, colSide: 'left' }); }).join('') + '</ol>' +
        '</section>';

      var rightCol =
        '<section class="tl-compare-col">' +
          '<div class="tl-compare-col__head"><span class="tl-compare-col__title">' + esc(rightDay.d + ' ' + rightSnap.hour) + '</span><span class="tl-side-card__sub">' + rightFiltered.items.length + ' / ' + rightSnap.entries.length + '</span></div>' +
          '<ol class="tl-list">' + rightFiltered.items.map(function(e) { return renderRowHtml(e, { compact: true, colSide: 'right' }); }).join('') + '</ol>' +
        '</section>';

      body.innerHTML = barHtml + '<div class="tl-compare-grid">' + leftCol + rightCol + '</div>';
      bindCompareCrossHover(body, leftMap, rightMap);
    });
  }

  function bindCompareCrossHover(container, leftMap, rightMap) {
    var activeTopic = '';
    function clearHighlight() {
      var prev = container.querySelectorAll('.is-cross-match');
      for (var i = 0; i < prev.length; i++) prev[i].classList.remove('is-cross-match');
      var badges = container.querySelectorAll('.tl-compare-match-badge');
      for (var j = 0; j < badges.length; j++) badges[j].remove();
      activeTopic = '';
    }
    container.addEventListener('mouseover', function(e) {
      var row = e.target && e.target.closest ? e.target.closest('.tl-row[data-topic-key]') : null;
      if (!row) return;
      var key = row.getAttribute('data-topic-key');
      if (key === activeTopic) return;
      clearHighlight();
      activeTopic = key;
      var lRank = leftMap[key];
      var rRank = rightMap[key];
      if (!lRank || !rRank) return;
      var allRows = container.querySelectorAll('.tl-row[data-topic-key]');
      var diff = rRank - lRank;
      var diffStr = diff > 0 ? ('\u25b2 +' + diff) : (diff < 0 ? ('\u25bc ' + diff) : '\u6301\u5e73');
      for (var k = 0; k < allRows.length; k++) {
        if (allRows[k].getAttribute('data-topic-key') === key) {
          allRows[k].classList.add('is-cross-match');
          var badge = document.createElement('span');
          badge.className = 'tl-compare-match-badge';
          badge.textContent = '\u53f3#' + rRank + ' \u2192 \u5de6#' + lRank + ' (' + diffStr + ')';
          var main = allRows[k].querySelector('.tl-row__main');
          if (main) main.appendChild(badge);
        }
      }
    });
    container.addEventListener('mouseleave', clearHighlight);
  }

  function syncUrlState() {
    if (!window.history || typeof window.history.replaceState !== 'function') return;
    var params = new URLSearchParams();
    var latestDate = appState.index && appState.index.days[0] ? appState.index.days[0].d : '';
    if (appState.currentDate && appState.currentDate !== latestDate) params.set('date', appState.currentDate);
    if (appState.currentHour) params.set('hour', appState.currentHour.slice(0, 2));
    if (appState.view !== 'hourly') params.set('view', appState.view);
    if (appState.filter !== 'all') params.set('filter', appState.filter);
    if (appState.sort !== 'rank') params.set('sort', appState.sort);
    if (appState.search) params.set('q', appState.search);
    var qs = params.toString();
    var newUrl = window.location.pathname + (qs ? '?' + qs : '');
    window.history.replaceState(null, '', newUrl);
  }

  function renderMonthlyActivitySvg(monthDays) {
    if (!monthDays || !monthDays.length) return '';
    var w = 860, h = 164, padL = 16, padR = 16, padT = 18, padB = 26;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;
    var maxVal = 1;
    for (var i = 0; i < monthDays.length; i++) {
      if ((monthDays[i].m || 0) > maxVal) maxVal = monthDays[i].m;
    }
    var step = plotW / monthDays.length;
    var barW = Math.max(8, Math.min(26, step - 5));
    var linePts = [];
    var bars = monthDays.map(function(d, idx) {
      var ratio = (d.m || 0) > 0 ? Math.pow((d.m || 0) / maxVal, 0.72) : 0;
      var bh = Math.max(6, Math.round(ratio * plotH));
      var cx = padL + idx * step + step / 2;
      var x = cx - barW / 2;
      var y = padT + plotH - bh;
      linePts.push(cx.toFixed(1) + ',' + y.toFixed(1));
      var showLbl = monthDays.length <= 16 || idx === 0 || idx === monthDays.length - 1 || idx % 3 === 0;
      var lbl = showLbl
        ? '<text x="' + cx.toFixed(1) + '" y="' + (h - 6) + '" text-anchor="middle" font-size="11" fill="var(--tl-text-sec)">' + esc(d.d.slice(8)) + '\u65e5</text>'
        : '';
      return '<rect class="tl-mini-bar" data-action="jump-day-from-monthly" data-mday-date="' + esc(d.d) + '" data-mday-heat="' + esc(formatHeatShort(d.m || 0)) + '" data-mday-hours="' + (d.c || 0) + '" data-mday-top="' + esc(d.top || '') + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh + '" rx="4"/>' + lbl;
    }).join('');
    var poly = linePts.length > 1
      ? '<polyline fill="none" stroke="var(--tl-new-fg)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="' + linePts.join(' ') + '" pointer-events="none"/>'
      : '';
    return '<svg class="tl-svg-chart" viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="\u672c\u6708\u6bcf\u65e5\u5cf0\u503c\u70ed\u5ea6\u8d70\u52bf">' + bars + poly + '</svg>';
  }

  function renderMonthlyView() {
    var body = appState.root && appState.root.querySelector('[data-role="workspace-body"]');
    if (!body || !appState.index || !appState.index.months || !appState.index.months.length) return;
    var months = appState.index.months;
    var curMonth = appState.monthlyKey || (appState.currentDate ? appState.currentDate.slice(0, 7) : months[0]);
    if (months.indexOf(curMonth) < 0) curMonth = months[0];
    appState.monthlyKey = curMonth;

    var mIdx = months.indexOf(curMonth);
    var monthDays = (appState.index.days || []).filter(function(d) {
      return d.d && d.d.slice(0, 7) === curMonth;
    }).slice().reverse();

    var totalHoursInMonth = 0;
    var hottestDay = null;
    for (var i = 0; i < monthDays.length; i++) {
      totalHoursInMonth += (monthDays[i].c || 0);
      if (!hottestDay || (monthDays[i].m || 0) > (hottestDay.m || 0)) {
        hottestDay = monthDays[i];
      }
    }

    var monthOpts = months.map(function(m) {
      var p = m.split('-');
      return '<option value="' + esc(m) + '"' + (m === curMonth ? ' selected' : '') + '>' + p[0] + ' \u5e74 ' + Number(p[1]) + ' \u6708</option>';
    }).join('');

    var sparseHint = (monthDays.length <= 2 && months[mIdx + 1])
      ? '<button type="button" class="tl-float-btn tl-float-btn--primary" data-action="monthly-set" data-month="' + esc(months[mIdx + 1]) + '">\u67e5\u770b\u4e0a\u6708\u5b8c\u6574\u6708\u62a5 (' + esc(months[mIdx + 1]) + ')</button>'
      : '';

    var barHtml =
      '<div class="tl-monthly-bar">' +
        '<div class="tl-monthly-nav">' +
          '<button type="button" class="tl-icon-btn" data-action="monthly-step" data-delta="1"' + (mIdx >= months.length - 1 ? ' disabled' : '') + ' aria-label="\u4e0a\u4e00\u6708">&lsaquo;</button>' +
          '<select class="tl-monthly-select" data-action="monthly-pick" aria-label="\u9009\u62e9\u6708\u4efd">' + monthOpts + '</select>' +
          '<button type="button" class="tl-icon-btn" data-action="monthly-step" data-delta="-1"' + (mIdx <= 0 ? ' disabled' : '') + ' aria-label="\u4e0b\u4e00\u6708">&rsaquo;</button>' +
          sparseHint +
        '</div>' +
        '<span class="tl-side-card__sub">\u57fa\u4e8e\u6708\u5ea6\u5f52\u6863\u7d22\u5f15\u5b9e\u65f6\u805a\u5408 \u00b7 \u70b9\u51fb\u4efb\u610f\u8bdd\u9898\u6216\u65e5\u671f\u67f1\u6761\u76f4\u8fbe\u73b0\u573a</span>' +
      '</div>';

    var seq = ++appState.monthlySeq;
    if (!appState.searchCache[curMonth]) {
      body.innerHTML = '<div class="tl-digest">' + barHtml + '<div class="tl-empty-state">\u6b63\u5728\u805a\u5408 ' + esc(curMonth) + ' \u6708\u5ea6\u6570\u636e...</div></div>';
    }

    var MONTHLY_CAT_PALETTE = ['#3b82f6', '#f97316', '#10b981', '#8b5cf6', '#ec4899', '#06b6d4', '#eab308', '#ef4444'];

    fetchSearchMonth(curMonth).then(function(mData) {
      if (seq !== appState.monthlySeq || appState.view !== 'monthly') return;
      var catsDict = (mData && Array.isArray(mData.cats)) ? mData.cats : [];
      var catCounts = (mData && Array.isArray(mData.catCounts)) ? mData.catCounts : [];
      var records = (mData && Array.isArray(mData.t) ? mData.t : []).map(function(r) {
        var fd = Number(r[4]) || 1;
        var ld = Number(r[5]) || fd;
        var spanDays = Math.max(1, ld - fd + 1);
        var catName = (typeof r[8] === 'number' && catsDict[r[8]]) ? catsDict[r[8]] : '';
        return {
          title: r[0] || '',
          bestRank: Number(r[1]) || 50,
          maxHeat: Number(r[2]) || 0,
          hoursCount: Number(r[3]) || 1,
          firstDay: curMonth + '-' + (r[4] || '01'),
          lastDay: curMonth + '-' + (r[5] || '01'),
          spanDays: spanDays,
          peakDay: curMonth + '-' + (r[6] || '01'),
          peakHour: r[7] ? (r[7] + ':00') : '',
          cat: catName
        };
      });

      if (appState.monthlyCategory && catsDict.indexOf(appState.monthlyCategory) === -1) {
        appState.monthlyCategory = '';
      }

      var activeCat = appState.monthlyCategory || '';
      var activeRecords = activeCat
        ? records.filter(function(r) { return r.cat === activeCat; })
        : records;

      var topDominant = activeRecords.slice().sort(function(a, b) {
        return b.hoursCount - a.hoursCount || a.bestRank - b.bestRank || b.maxHeat - a.maxHeat;
      }).slice(0, 10);

      var topPeak = activeRecords.slice().sort(function(a, b) {
        return b.maxHeat - a.maxHeat || a.bestRank - b.bestRank;
      }).slice(0, 10);

      var multiDayPool = activeRecords.filter(function(r) { return r.spanDays >= 2; });
      var col3IsMultiDay = multiDayPool.length >= 3;
      var topCol3 = (col3IsMultiDay ? multiDayPool : activeRecords).slice().sort(function(a, b) {
        if (col3IsMultiDay && b.spanDays !== a.spanDays) return b.spanDays - a.spanDays;
        return a.bestRank - b.bestRank || b.hoursCount - a.hoursCount || b.maxHeat - a.maxHeat;
      }).slice(0, 10);

      var peakRec = topPeak[0] || null;

      var kpisHtml =
        '<div class="tl-kpi-grid">' +
          '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u672c\u6708\u6536\u5f55</span><strong class="tl-kpi-card__value">' + monthDays.length + ' \u5929</strong><span class="tl-kpi-card__note">\u5171 ' + totalHoursInMonth + ' \u4e2a\u5c0f\u65f6\u5feb\u7167</span></div>' +
          '<div class="tl-kpi-card"><span class="tl-kpi-card__label">' + (activeCat ? ('\u9886\u57df\u8bdd\u9898 \u00b7 ' + esc(activeCat)) : '\u672c\u6708\u72ec\u7acb\u8bdd\u9898') + '</span><strong class="tl-kpi-card__value">' + formatHeat(activeRecords.length) + ' \u6761</strong><span class="tl-kpi-card__note">' + (activeCat ? ('\u5360\u5168\u6708 ' + (records.length ? (activeRecords.length / records.length * 100).toFixed(1) : '0') + '%') : '\u53bb\u91cd\u7d2f\u8ba1\u4e0a\u699c\u8bdd\u9898') + '</span></div>' +
          '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u672c\u6708\u5cf0\u503c\u70ed\u5ea6</span><strong class="tl-kpi-card__value">' + esc(peakRec ? formatHeatShort(peakRec.maxHeat) : '--') + '</strong><span class="tl-kpi-card__note">' + esc(peakRec ? peakRec.title : '') + '</span></div>' +
          '<div class="tl-kpi-card"><span class="tl-kpi-card__label">\u6700\u70ed\u65e5\u671f</span><strong class="tl-kpi-card__value">' + esc(hottestDay ? hottestDay.d.slice(5) : '--') + '</strong><span class="tl-kpi-card__note">' + esc(hottestDay ? (formatHeatShort(hottestDay.m) + ' \u00b7 ' + (hottestDay.top || '')) : '') + '</span></div>' +
        '</div>';

      var catDistHtml = '';
      if (catsDict.length && catCounts.length) {
        var totalClassified = 0;
        for (var ci = 0; ci < catCounts.length; ci++) totalClassified += (Number(catCounts[ci]) || 0);
        if (totalClassified > 0) {
          var topSlice = Math.min(8, catsDict.length);
          var shownSum = 0;
          var segs = [];
          for (var si = 0; si < topSlice; si++) {
            var cnt = Number(catCounts[si]) || 0;
            shownSum += cnt;
            var pct = (cnt / totalClassified * 100);
            var col = MONTHLY_CAT_PALETTE[si % MONTHLY_CAT_PALETTE.length];
            var isSel = activeCat === catsDict[si];
            segs.push('<button type="button" class="tl-cat-seg' + (isSel ? ' is-active' : '') + '" style="width:' + pct.toFixed(2) + '%;--seg-col:' + col + '" data-action="monthly-pick-cat" data-mcat="' + esc(catsDict[si]) + '" title="' + esc(catsDict[si]) + ' \u00b7 ' + formatHeat(cnt) + ' \u6761 (' + pct.toFixed(1) + '%)" aria-label="' + esc(catsDict[si]) + ' ' + pct.toFixed(1) + '%"></button>');
          }
          if (totalClassified > shownSum) {
            var restPct = ((totalClassified - shownSum) / totalClassified * 100);
            segs.push('<span class="tl-cat-seg tl-cat-seg--other" style="width:' + restPct.toFixed(2) + '%" title="\u5176\u4ed6\u9886\u57df \u00b7 ' + formatHeat(totalClassified - shownSum) + ' \u6761 (' + restPct.toFixed(1) + '%)"></span>');
          }

          var legendBtns = ['<button type="button" class="tl-pill' + (!activeCat ? ' is-active' : '') + '" data-action="monthly-pick-cat" data-mcat="">\u5168\u90e8 <span class="tl-pill__n">' + formatHeat(records.length) + '</span></button>'];
          var pillLimit = Math.min(10, catsDict.length);
          for (var pi = 0; pi < pillLimit; pi++) {
            var pCat = catsDict[pi];
            var pCnt = Number(catCounts[pi]) || 0;
            var pPct = Math.round(pCnt / totalClassified * 100);
            var dotCol = pi < 8 ? MONTHLY_CAT_PALETTE[pi % MONTHLY_CAT_PALETTE.length] : '#94a3b8';
            var pAct = activeCat === pCat;
            legendBtns.push('<button type="button" class="tl-pill' + (pAct ? ' is-active' : '') + '" data-action="monthly-pick-cat" data-mcat="' + esc(pCat) + '"><span class="tl-cat-dot" style="background:' + dotCol + '" aria-hidden="true"></span>' + esc(pCat) + ' <span class="tl-pill__n">' + pPct + '%</span></button>');
          }

          catDistHtml =
            '<div class="tl-chart-card tl-cat-dist-card">' +
              '<div class="tl-chart-card__head"><h3 class="tl-chart-card__title">\u672c\u6708\u9886\u57df\u5206\u5e03</h3><span class="tl-chart-card__sub">' + (activeCat ? ('\u5df2\u7b5b\u9009\uff1a' + esc(activeCat) + ' \u00b7 \u518d\u6b21\u70b9\u51fb\u53d6\u6d88') : ('\u5df2\u5f52\u7c7b ' + formatHeat(totalClassified) + ' / ' + formatHeat(records.length) + ' \u6761 \u00b7 \u70b9\u51fb\u9886\u57df\u7b5b\u9009\u4e0b\u65b9\u699c\u5355')) + '</span></div>' +
              '<div class="tl-cat-stack" role="group" aria-label="\u672c\u6708\u9886\u57df\u5360\u6bd4\u6761">' + segs.join('') + '</div>' +
              '<div class="tl-cat-legend">' + legendBtns.join('') + '</div>' +
            '</div>';
        }
      }

      var chartHtml = monthDays.length >= 3
        ? '<div class="tl-chart-card">' +
            '<div class="tl-chart-card__head"><h3 class="tl-chart-card__title">' + esc(curMonth) + ' \u6bcf\u65e5\u5cf0\u503c\u70ed\u5ea6\u8d70\u52bf</h3><span class="tl-chart-card__sub">\u70b9\u51fb\u4efb\u610f\u65e5\u671f\u67f1\u6761\u8df3\u8f6c\u8be5\u65e5\u699c\u5355</span></div>' +
            renderMonthlyActivitySvg(monthDays) +
          '</div>'
        : '';

      function buildMonthlyItem(item, idx, rightHtml, subText) {
        var catChip = (!activeCat && item.cat) ? ' <span class="tl-cat-tag">' + esc(item.cat) + '</span>' : '';
        return '<div class="tl-digest-item" data-action="jump-topic-from-monthly" data-month-jump-date="' + esc(item.peakDay) + '" data-month-jump-hour="' + esc(item.peakHour) + '" data-title="' + esc(item.title) + '">' +
          '<span class="tl-digest-rank">' + (idx + 1) + '</span>' +
          '<div class="tl-digest-item__body"><div class="tl-digest-item__title">' + esc(item.title) + catChip + '</div><div class="tl-digest-item__sub">' + esc(subText) + '</div></div>' +
          rightHtml +
        '</div>';
      }

      var catSuffix = activeCat ? (' \u00b7 ' + esc(activeCat)) : '';
      var col1Html = topDominant.map(function(t, idx) {
        var spanTxt = t.spanDays > 1 ? (' \u00b7 ' + t.firstDay.slice(5) + '~' + t.lastDay.slice(5)) : (' \u00b7 ' + t.peakDay.slice(5));
        return buildMonthlyItem(t, idx, '<span class="tl-trend tl-trend--new">' + t.hoursCount + 'h</span>', '\u6700\u9ad8 #' + t.bestRank + spanTxt);
      }).join('');

      var col2Html = topPeak.map(function(t, idx) {
        return buildMonthlyItem(t, idx, '<span class="tl-heat">' + esc(formatHeatShort(t.maxHeat)) + '</span>', t.peakDay.slice(5) + ' ' + t.peakHour + ' \u00b7 \u6700\u9ad8 #' + t.bestRank);
      }).join('');

      var col3Title = (col3IsMultiDay ? '\ud83d\udcc5 \u672c\u6708\u8de8\u65e5\u957f\u5c3e Top 10' : '\u2b50 \u672c\u6708\u9ad8\u6392\u540d\u7cbe\u9009 Top 10') + catSuffix;
      var col3Html = topCol3.map(function(t, idx) {
        var badge = col3IsMultiDay
          ? '<span class="tl-trend tl-trend--up">\u8de8 ' + t.spanDays + ' \u5929</span>'
          : '<span class="tl-trend tl-trend--up">#' + t.bestRank + '</span>';
        var sub = col3IsMultiDay
          ? (t.firstDay.slice(5) + ' ~ ' + t.lastDay.slice(5) + ' \u00b7 \u5171 ' + t.hoursCount + 'h \u00b7 #' + t.bestRank)
          : ('\u5728\u699c ' + t.hoursCount + 'h \u00b7 \u5cf0\u503c ' + formatHeatShort(t.maxHeat));
        return buildMonthlyItem(t, idx, badge, sub);
      }).join('');

      body.innerHTML =
        '<div class="tl-digest">' +
          barHtml +
          kpisHtml +
          catDistHtml +
          chartHtml +
          '<div class="tl-digest-cols">' +
            '<section class="tl-digest-card"><h3 class="tl-digest-card__title">\ud83c\udfc6 \u672c\u6708\u9738\u699c\u738b Top 10' + catSuffix + '</h3>' + col1Html + '</section>' +
            '<section class="tl-digest-card"><h3 class="tl-digest-card__title">\ud83d\udd25 \u672c\u6708\u7206\u70b9\u5dc5\u5cf0 Top 10' + catSuffix + '</h3>' + col2Html + '</section>' +
            '<section class="tl-digest-card"><h3 class="tl-digest-card__title">' + col3Title + '</h3>' + col3Html + '</section>' +
          '</div>' +
        '</div>';
    }).catch(function() {
      if (seq !== appState.monthlySeq) return;
      body.innerHTML = '<div class="tl-digest">' + barHtml + '<div class="tl-empty-state">\u52a0\u8f7d ' + esc(curMonth) + ' \u6708\u5ea6\u7d22\u5f15\u5931\u8d25</div></div>';
    });
  }

  function renderCurrent() {
    var dayData = appState.dayCache[appState.currentDate];
    if (!dayData) return;
    if (!appState.currentHour || !dayData.hours.some(function(h) { return h.h === appState.currentHour; })) {
      appState.currentHour = dayData.hours[0].h;
    }
    var snap = computeHourSnapshot(dayData, appState.currentHour);
    renderHeaderControls(dayData, snap);

    if (appState.view === 'digest') {
      renderDigestView(dayData);
    } else if (appState.view === 'monthly') {
      renderMonthlyView();
    } else if (appState.view === 'compare' && isDesktop()) {
      renderCompareView(dayData, snap);
    } else {
      appState.view = 'hourly';
      renderHourlyView(dayData, snap);
    }
    syncUrlState();
  }

  function clearLoadingTimer() {
    if (appState.loadingTimer) {
      clearTimeout(appState.loadingTimer);
      appState.loadingTimer = null;
    }
  }

  function setLoadingState(loading) {
    if (!appState.root) return;
    if (!loading) clearLoadingTimer();
    var bar = appState.root.querySelector('[data-role="loading-bar"]');
    var body = appState.root.querySelector('[data-role="workspace-body"]');
    if (bar) bar.classList.toggle('is-active', !!loading);
    if (body) body.classList.toggle('is-loading', !!loading);
  }

  function getAdjacentDate(delta) {
    var days = appState.index ? appState.index.days : [];
    var idx = days.findIndex(function(d) { return d.d === appState.currentDate; });
    var next = idx + delta;
    return (idx >= 0 && next >= 0 && next < days.length) ? days[next].d : '';
  }

  function selectDate(dateStr, preferredHour) {
    if (!dateStr) return Promise.resolve();
    stopPlayback();
    var seq = ++appState.requestSeq;
    clearLoadingTimer();

    // Immediate visual highlight for zero-lag tactile feedback
    if (appState.root) {
      var pills = appState.root.querySelectorAll('.tl-day-pill');
      for (var i = 0; i < pills.length; i++) {
        pills[i].classList.toggle('is-active', pills[i].getAttribute('data-date') === dateStr);
      }
      var dateLbl = appState.root.querySelector('.tl-date-trigger__label');
      if (dateLbl) dateLbl.textContent = dateStr;
    }

    var isHotHit = !!appState.dayCache[dateStr];
    if (isHotHit) {
      setLoadingState(false);
    } else {
      // Delay dimming/bar by 60ms so fast Cache Storage hits (~2-5ms) never flicker
      appState.loadingTimer = setTimeout(function() {
        if (seq === appState.requestSeq) setLoadingState(true);
      }, 60);
    }

    return fetchDay(dateStr).then(function(dayData) {
      if (seq !== appState.requestSeq) return;
      setLoadingState(false);
      if (!dayData) {
        var body = appState.root && appState.root.querySelector('[data-role="workspace-body"]');
        if (body) body.innerHTML = '<div class="tl-empty-state">\u52a0\u8f7d ' + esc(dateStr) + ' \u5931\u8d25 <button type="button" class="tl-link-btn" data-action="pick-day" data-date="' + esc(dateStr) + '">\u91cd\u8bd5</button></div>';
        return;
      }
      appState.currentDate = dateStr;
      appState.currentHour = preferredHour && dayData.hours.some(function(h) { return h.h === preferredHour; })
        ? preferredHour
        : dayData.hours[0].h;
      appState.compareRightDate = '';
      appState.compareRightHour = '';
      var hs = appState.root && appState.root.querySelector('.tl-hour-strip');
      if (hs && hs.scrollLeft) hs.scrollLeft = 0;
      renderCurrent();

      // Silently warm the next adjacent day (prev day in history) for effortless sequential browsing
      var nextPrev = getAdjacentDate(1);
      if (nextPrev) prefetchDay(nextPrev);
    }).catch(function() {
      if (seq !== appState.requestSeq) return;
      setLoadingState(false);
      var body = appState.root && appState.root.querySelector('[data-role="workspace-body"]');
      if (body) body.innerHTML = '<div class="tl-empty-state">\u52a0\u8f7d ' + esc(dateStr) + ' \u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u7f51\u7edc <button type="button" class="tl-link-btn" data-action="pick-day" data-date="' + esc(dateStr) + '">\u91cd\u8bd5</button></div>';
    });
  }

  /* -------------------- Overlays: Calendar, Drawer, Global Search, Prefs, Export -------------------- */
  function openCalendarModal() {
    closeOverlay();
    var days = appState.index ? appState.index.days : [];
    if (!days.length) return;

    var dayByDate = {};
    var monthsSet = {};
    var maxHeatAll = 1;
    for (var i = 0; i < days.length; i++) {
      dayByDate[days[i].d] = days[i];
      monthsSet[days[i].d.slice(0, 7)] = true;
      if ((days[i].m || 0) > maxHeatAll) maxHeatAll = days[i].m;
    }
    var months = Object.keys(monthsSet).sort(function(a, b) { return b.localeCompare(a); });
    var latestDate = days[0].d;
    var activeMonth = appState.currentDate ? appState.currentDate.slice(0, 7) : months[0];
    if (months.indexOf(activeMonth) < 0) activeMonth = months[0];

    appState.lastFocus = document.activeElement;
    appState.activeOverlay = 'calendar';
    var trigger = appState.root.querySelector('.tl-date-trigger');
    if (trigger) trigger.setAttribute('aria-expanded', 'true');

    var portal = ensurePortal();
    lockScroll();

    var backdrop = document.createElement('div');
    backdrop.className = 'tl-backdrop';
    backdrop.addEventListener('click', closeOverlay);

    var modal = document.createElement('div');
    modal.className = 'tl-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '\u5386\u53f2\u65e5\u671f\u9009\u62e9');

    function renderCalContent(monthKey) {
      var mIdx = months.indexOf(monthKey);
      var parts = monthKey.split('-');
      var year = Number(parts[0]);
      var monthNum = Number(parts[1]);
      var firstDayOffset = (new Date(year, monthNum - 1, 1).getDay() + 6) % 7;
      var daysInMonth = new Date(year, monthNum, 0).getDate();

      var monthOpts = months.map(function(m) {
        var mp = m.split('-');
        return '<option value="' + esc(m) + '"' + (m === monthKey ? ' selected' : '') + '>' + mp[0] + ' \u5e74 ' + Number(mp[1]) + ' \u6708</option>';
      }).join('');

      var cells = [];
      for (var b = 0; b < firstDayOffset; b++) {
        cells.push('<span class="tl-cal-cell" aria-hidden="true"></span>');
      }
      for (var d = 1; d <= daysInMonth; d++) {
        var dd = d < 10 ? '0' + d : String(d);
        var fullDate = monthKey + '-' + dd;
        var info = dayByDate[fullDate];
        if (!info) {
          cells.push('<span class="tl-cal-cell tl-cal-cell--empty">' + d + '</span>');
        } else {
          var ratio = (info.m || 0) / maxHeatAll;
          var lvl = ratio >= 0.65 ? 4 : (ratio >= 0.38 ? 3 : (ratio >= 0.2 ? 2 : 1));
          var isSel = fullDate === appState.currentDate;
          var isLat = fullDate === latestDate;
          cells.push(
            '<button type="button" class="tl-cal-cell tl-cal-cell--avail tl-cal-cell--lvl-' + lvl + (isSel ? ' tl-cal-cell--selected' : '') + '" data-cal-pick="' + esc(fullDate) + '" title="' + esc(fullDate + ' · ' + info.c + ' \u65f6\u6bb5 · Top1: ' + (info.top || '')) + '">' +
              '<span>' + d + '</span>' +
              (isLat ? '<span class="tl-badge-latest">\u6700\u65b0</span>' : '') +
            '</button>'
          );
        }
      }

      var curInfo = dayByDate[appState.currentDate];
      var previewInit = curInfo ? (curInfo.d + ' \u00b7 ' + curInfo.c + ' \u65f6\u6bb5 \u00b7 \u5f53\u65e5\u70ed\u70b9\uff1a' + (curInfo.top || '--')) : '';

      modal.innerHTML =
        '<div class="tl-modal__head">' +
          '<div><h3 class="tl-modal__title">\u5386\u53f2\u65e5\u671f</h3><p class="tl-modal__sub">\u5df2\u6536\u5f55 ' + days.length + ' \u5929\uff08\u989c\u8272\u6df1\u6d45\u4ee3\u8868\u5f53\u65e5\u70ed\u5ea6\u5cf0\u503c\uff09</p></div>' +
          '<button type="button" class="tl-modal__close" data-cal-close aria-label="\u5173\u95ed">&times;</button>' +
        '</div>' +
        '<div class="tl-modal__body">' +
          '<div class="tl-cal-nav">' +
            '<button type="button" class="tl-icon-btn" data-cal-step="1"' + (mIdx >= months.length - 1 ? ' disabled' : '') + ' aria-label="\u4e0a\u4e00\u6708">&lsaquo;</button>' +
            '<div class="tl-cal-selects"><select class="tl-cal-select" data-cal-month aria-label="\u9009\u62e9\u5e74\u6708">' + monthOpts + '</select><button type="button" class="tl-float-btn" data-cal-pick="' + esc(latestDate) + '">\u56de\u5230\u6700\u65b0</button></div>' +
            '<button type="button" class="tl-icon-btn" data-cal-step="-1"' + (mIdx <= 0 ? ' disabled' : '') + ' aria-label="\u4e0b\u4e00\u6708">&rsaquo;</button>' +
          '</div>' +
          '<div class="tl-cal-weekdays"><span>\u4e00</span><span>\u4e8c</span><span>\u4e09</span><span>\u56db</span><span>\u4e94</span><span>\u516d</span><span>\u65e5</span></div>' +
          '<div class="tl-cal-grid">' + cells.join('') + '</div>' +
          '<div class="tl-cal-preview" data-cal-preview>' + esc(previewInit) + '</div>' +
          '<div class="tl-cal-footer">' +
            '<span class="tl-cal-legend">\u70ed\u5ea6\uff1a\u4f4e <span class="tl-cal-swatch" style="background:var(--tl-cal-1)"></span><span class="tl-cal-swatch" style="background:var(--tl-cal-2)"></span><span class="tl-cal-swatch" style="background:var(--tl-cal-3)"></span><span class="tl-cal-swatch" style="background:var(--tl-cal-4)"></span> \u9ad8</span>' +
            '<span>' + (isDesktop() ? '\u70b9\u51fb\u7a7a\u767d\u533a\u57df\u6216\u6309 Esc \u5173\u95ed' : '\u70b9\u51fb\u7a7a\u767d\u533a\u57df\u5173\u95ed') + '</span>' +
          '</div>' +
        '</div>';
    }

    renderCalContent(activeMonth);

    modal.addEventListener('click', function(e) {
      if (e.target.closest('[data-cal-close]')) { closeOverlay(); return; }
      var stepBtn = e.target.closest('[data-cal-step]');
      if (stepBtn && !stepBtn.disabled) {
        var idx = months.indexOf(activeMonth) + Number(stepBtn.getAttribute('data-cal-step'));
        if (months[idx]) { activeMonth = months[idx]; renderCalContent(activeMonth); }
        return;
      }
      var pickBtn = e.target.closest('[data-cal-pick]');
      if (pickBtn) {
        var picked = pickBtn.getAttribute('data-cal-pick');
        closeOverlay();
        if (appState.view === 'monthly') appState.view = 'hourly';
        selectDate(picked);
      }
    });

    modal.addEventListener('change', function(e) {
      if (e.target && e.target.matches('[data-cal-month]')) {
        activeMonth = e.target.value;
        renderCalContent(activeMonth);
      }
    });

    var calPrefetchTimer = null;
    modal.addEventListener('mouseover', function(e) {
      var cell = e.target.closest('[data-cal-pick]');
      if (!cell) return;
      var targetDate = cell.getAttribute('data-cal-pick');
      var info = dayByDate[targetDate];
      var preview = modal.querySelector('[data-cal-preview]');
      if (info && preview) {
        preview.textContent = info.d + ' \u00b7 ' + info.c + ' \u65f6\u6bb5 \u00b7 \u5f53\u65e5\u70ed\u70b9\uff1a' + (info.top || '--');
      }
      clearTimeout(calPrefetchTimer);
      calPrefetchTimer = setTimeout(function() { prefetchDay(targetDate); }, 80);
    });
    modal.addEventListener('pointerdown', function(e) {
      var cell = e.target.closest('[data-cal-pick]');
      if (cell) prefetchDay(cell.getAttribute('data-cal-pick'));
    });

    portal.appendChild(backdrop);
    portal.appendChild(modal);
    var closeBtn = modal.querySelector('[data-cal-close]');
    if (closeBtn) closeBtn.focus();
  }

  function openTrajectoryDrawer(title) {
    var dayData = appState.dayCache[appState.currentDate];
    if (!dayData || !title) return;
    var traj = computeTopicTrajectory(dayData, title);
    if (!traj) return;

    stopPlayback();
    closeOverlay();
    appState.lastFocus = document.activeElement;
    appState.activeOverlay = 'drawer';
    var portal = ensurePortal();
    lockScroll();

    var backdrop = document.createElement('div');
    backdrop.className = 'tl-backdrop';
    backdrop.addEventListener('click', closeOverlay);

    var drawer = document.createElement('aside');
    drawer.className = 'tl-drawer';
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-label', '\u8bdd\u9898\u751f\u547d\u5468\u671f\u8f68\u8ff9');

    var isWatched = appState.prefs.watchlist.indexOf(title) !== -1;
    var encQ = encodeURIComponent(title);
    var rowsHtml = traj.presentPoints.map(function(pt) {
      return '<tr><td><strong>' + esc(pt.hour) + '</strong></td><td>#' + pt.rank + '</td><td>' + esc(formatHeat(pt.heat) || '--') + '</td><td><button type="button" class="tl-link-btn" data-drawer-jump="' + esc(pt.hour) + '">\u67e5\u770b\u8be5\u65f6\u6bb5</button></td></tr>';
    }).join('');

    var cachedCross = collectCachedCrossDayPresence(title, dayData.d);
    var related = computeRelatedTopics(dayData, title);
    var relatedHtml = related.length
      ? '<div class="tl-svg-box"><h4 class="tl-svg-box__title">\u5f53\u65e5\u5173\u8054\u8bdd\u9898\uff08\u70b9\u51fb\u5207\u6362\u8f68\u8ff9\uff09</h4><div class="tl-related-list">' +
          related.map(function(rt) {
            return '<button type="button" class="tl-related-chip" data-drawer-related="' + esc(rt.title) + '">' +
              '<span class="tl-related-chip__title">' + esc(rt.title) + '</span>' +
              '<span class="tl-related-chip__meta">#' + rt.bestRank + ' \u00b7 ' + rt.hoursCount + 'h</span>' +
            '</button>';
          }).join('') +
        '</div></div>'
      : '';

    drawer.innerHTML =
      '<div class="tl-modal__head">' +
        '<div><h3 class="tl-modal__title">' + esc(title) + '</h3><p class="tl-modal__sub">' + esc(traj.date) + ' \u5f53\u65e5\u5728\u699c\u751f\u547d\u5468\u671f</p></div>' +
        '<button type="button" class="tl-modal__close" data-drawer-close aria-label="\u5173\u95ed">&times;</button>' +
      '</div>' +
      '<div class="tl-drawer__body">' +
        '<div class="tl-drawer-kpis">' +
          '<div class="tl-drawer-kpi"><span>\u5728\u699c\u65f6\u957f</span><strong>' + traj.hoursCount + ' \u5c0f\u65f6</strong></div>' +
          '<div class="tl-drawer-kpi"><span>\u6700\u9ad8\u6392\u540d</span><strong>' + (traj.bestRank ? '#' + traj.bestRank : '--') + '</strong></div>' +
          '<div class="tl-drawer-kpi"><span>\u5cf0\u503c\u70ed\u5ea6</span><strong>' + esc(formatHeatShort(traj.maxHeat)) + '</strong></div>' +
          '<div class="tl-drawer-kpi"><span>\u9996\u6b21\u4e0a\u699c</span><strong>' + esc(traj.firstHour) + '</strong></div>' +
        '</div>' +
        '<div class="tl-ext-links">' +
          '<a class="tl-ext-link" target="_blank" rel="noopener" href="' + esc(traj.url) + '">\u5fae\u535a\u76f4\u8fbe</a>' +
          '<a class="tl-ext-link" target="_blank" rel="noopener" href="https://www.zhihu.com/search?type=content&q=' + encQ + '">\u77e5\u4e4e\u641c</a>' +
          '<a class="tl-ext-link" target="_blank" rel="noopener" href="https://search.bilibili.com/all?keyword=' + encQ + '">B\u7ad9\u641c</a>' +
          '<a class="tl-ext-link" target="_blank" rel="noopener" href="https://www.baidu.com/s?wd=' + encQ + '">\u767e\u5ea6\u641c</a>' +
          '<button type="button" class="tl-ext-link" data-drawer-watch>' + (isWatched ? '\u2605 \u5df2\u5173\u6ce8' : '\u2606 \u52a0\u5165\u5173\u6ce8\u8bcd') + '</button>' +
          '<button type="button" class="tl-ext-link" data-drawer-copy>\u590d\u5236\u6807\u9898</button>' +
        '</div>' +
        '<div class="tl-svg-box tl-crossday-card">' +
          '<h4 class="tl-svg-box__title">\u8de8\u65e5\u751f\u547d\u5468\u671f</h4>' +
          '<div data-drawer-crossday>' + renderCrossDayHtml(cachedCross, [], true) + '</div>' +
        '</div>' +
        renderTrajectoryCharts(traj) +
        relatedHtml +
        '<div class="tl-svg-box">' +
          '<h4 class="tl-svg-box__title">\u9010\u5c0f\u65f6\u4e0a\u699c\u660e\u7ec6</h4>' +
          '<table class="tl-timeline-table"><thead><tr><th>\u65f6\u6bb5</th><th>\u6392\u540d</th><th>\u70ed\u5ea6</th><th>\u64cd\u4f5c</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
        '</div>' +
      '</div>';

    // Asynchronously enrich cross-day lifecycle from current + adjacent month search index
    var allMonths = (appState.index && appState.index.months) ? appState.index.months : [];
    var curMonth = dayData.d.slice(0, 7);
    var mIdx = allMonths.indexOf(curMonth);
    var targetMonths = [];
    if (mIdx >= 0) {
      targetMonths.push(allMonths[mIdx]);
      if (allMonths[mIdx + 1]) targetMonths.push(allMonths[mIdx + 1]);
    }
    if (targetMonths.length) {
      Promise.all(targetMonths.map(function(mk) {
        return fetchSearchMonth(mk).catch(function() { return null; });
      })).then(function(list) {
        if (!document.body.contains(drawer)) return;
        var extra = [];
        for (var i = 0; i < list.length; i++) {
          var md = list[i];
          if (!md || !md.t) continue;
          for (var j = 0; j < md.t.length; j++) {
            var r = md.t[j]; // [title, bestRank, maxHeat, hoursCount, firstDay, lastDay, peakDay, peakHour]
            if (r[0] === title) {
              var fullPeakDay = (r[6] && String(r[6]).length === 2 && md.m) ? (md.m + '-' + r[6]) : String(r[6] || '');
              var fullPeakHour = (r[7] && String(r[7]).length === 2) ? (r[7] + ':00') : String(r[7] || '');
              if (fullPeakDay) {
                extra.push({
                  bestRank: r[1],
                  maxHeat: r[2],
                  hoursCount: r[3],
                  firstDay: (r[4] && String(r[4]).length === 2 && md.m) ? (md.m + '-' + r[4]) : String(r[4] || ''),
                  lastDay: (r[5] && String(r[5]).length === 2 && md.m) ? (md.m + '-' + r[5]) : String(r[5] || ''),
                  peakDay: fullPeakDay,
                  peakHour: fullPeakHour
                });
              }
            }
          }
        }
        var box = drawer.querySelector('[data-drawer-crossday]');
        if (box) box.innerHTML = renderCrossDayHtml(collectCachedCrossDayPresence(title, dayData.d), extra, false);
      });
    } else {
      var boxNow = drawer.querySelector('[data-drawer-crossday]');
      if (boxNow) boxNow.innerHTML = renderCrossDayHtml(cachedCross, [], false);
    }

    drawer.addEventListener('click', function(e) {
      if (e.target.closest('[data-drawer-close]')) { closeOverlay(); return; }
      if (e.target.closest('[data-drawer-copy]')) { copyText(title, '\u5df2\u590d\u5236\u8bdd\u9898\u6807\u9898'); return; }
      var relBtn = e.target.closest('[data-drawer-related]');
      if (relBtn) {
        var relTitle = relBtn.getAttribute('data-drawer-related');
        if (relTitle) openTrajectoryDrawer(relTitle);
        return;
      }
      var jumpDateBtn = e.target.closest('[data-drawer-jump-date]');
      if (jumpDateBtn) {
        var jd = jumpDateBtn.getAttribute('data-drawer-jump-date');
        var jh = jumpDateBtn.getAttribute('data-drawer-jump-hour') || '';
        closeOverlay();
        appState.view = 'hourly';
        appState.flashTitle = title;
        selectDate(jd, jh);
        return;
      }
      var watchBtn = e.target.closest('[data-drawer-watch]');
      if (watchBtn) {
        var idx = appState.prefs.watchlist.indexOf(title);
        if (idx >= 0) {
          appState.prefs.watchlist.splice(idx, 1);
          watchBtn.textContent = '\u2606 \u52a0\u5165\u5173\u6ce8\u8bcd';
          showToast('\u5df2\u79fb\u51fa\u5173\u6ce8\u8bcd');
        } else {
          appState.prefs.watchlist.push(title);
          watchBtn.textContent = '\u2605 \u5df2\u5173\u6ce8';
          showToast('\u5df2\u52a0\u5165\u5173\u6ce8\u8bcd');
        }
        savePrefs();
        renderCurrent();
        return;
      }
      var jumpBtn = e.target.closest('[data-drawer-jump]');
      if (jumpBtn) {
        var hr = jumpBtn.getAttribute('data-drawer-jump');
        closeOverlay();
        appState.view = 'hourly';
        appState.currentHour = hr;
        appState.flashTitle = title;
        renderCurrent();
      }
    });

    portal.appendChild(backdrop);
    portal.appendChild(drawer);
    var closeBtn = drawer.querySelector('[data-drawer-close]');
    if (closeBtn) closeBtn.focus();
  }

  function openArchiveSearchModal() {
    closeOverlay();
    var months = (appState.index && appState.index.months) ? appState.index.months : [];
    appState.lastFocus = document.activeElement;
    appState.activeOverlay = 'archive';
    var portal = ensurePortal();
    lockScroll();

    var backdrop = document.createElement('div');
    backdrop.className = 'tl-backdrop';
    backdrop.addEventListener('click', closeOverlay);

    var modal = document.createElement('div');
    modal.className = 'tl-modal tl-modal--wide';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '\u5168\u7ad9\u5386\u53f2\u70ed\u641c\u68c0\u7d22');

    modal.innerHTML =
      '<div class="tl-modal__head">' +
        '<div><h3 class="tl-modal__title">\u5168\u7ad9\u5386\u53f2\u70ed\u641c\u68c0\u7d22</h3><p class="tl-modal__sub">\u6a2a\u8de8 ' + (appState.index ? appState.index.totalDays : 0) + ' \u5929 / ' + months.length + ' \u4e2a\u6708\u7684\u5386\u53f2\u5f52\u6863\u7d22\u5f15</p></div>' +
        '<button type="button" class="tl-modal__close" data-arch-close aria-label="\u5173\u95ed">&times;</button>' +
      '</div>' +
      '<div class="tl-modal__body">' +
        '<div class="tl-archive-input-wrap">' +
          '<svg class="tl-ico" viewBox="0 0 24 24"><path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm0-1.5a8 8 0 1 0 4.95 14.28l4.13 4.14a.75.75 0 1 0 1.06-1.06l-4.14-4.13A8 8 0 0 0 10.5 2.5Z" fill="currentColor"/></svg>' +
          '<input type="search" class="tl-archive-input" data-arch-input placeholder="\u8f93\u5165\u5173\u952e\u8bcd\uff08\u5982\uff1aAI\u3001Claude\u3001iPhone\u3001A\u80a1\uff09\u6216\u76f4\u63a5\u70b9\u9009\u4e0b\u65b9\u9886\u57df..." autocomplete="off" spellcheck="false">' +
        '</div>' +
        '<div class="tl-arch-cats" data-arch-cats></div>' +
        '<div class="tl-archive-status">' +
          '<span data-arch-status>\u6b63\u5728\u52a0\u8f7d\u6700\u8fd1\u6708\u4efd\u7d22\u5f15...</span>' +
          '<button type="button" class="tl-link-btn" data-arch-load-all>\u52a0\u8f7d\u5168\u90e8 ' + months.length + ' \u4e2a\u6708\u5386\u53f2</button>' +
        '</div>' +
        '<div class="tl-archive-results" data-arch-results></div>' +
      '</div>';

    var inputEl = modal.querySelector('[data-arch-input]');
    var catsEl = modal.querySelector('[data-arch-cats]');
    var statusEl = modal.querySelector('[data-arch-status]');
    var loadAllBtn = modal.querySelector('[data-arch-load-all]');
    var resultsEl = modal.querySelector('[data-arch-results]');
    var loadingAll = false;
    var selectedCat = '';

    function loadedMonthCount() {
      return months.filter(function(m) { return !!appState.searchCache[m]; }).length;
    }

    function renderArchiveCats() {
      if (!catsEl) return;
      var totals = {};
      for (var i = 0; i < months.length; i++) {
        var mData = appState.searchCache[months[i]];
        if (!mData || !Array.isArray(mData.cats) || !Array.isArray(mData.catCounts)) continue;
        for (var j = 0; j < mData.cats.length; j++) {
          var cname = mData.cats[j];
          totals[cname] = (totals[cname] || 0) + (Number(mData.catCounts[j]) || 0);
        }
      }
      var list = Object.keys(totals).sort(function(a, b) { return totals[b] - totals[a]; }).slice(0, 12);
      if (!list.length) {
        catsEl.innerHTML = '';
        return;
      }
      var html = '<button type="button" class="tl-pill' + (!selectedCat ? ' is-active' : '') + '" data-arch-cat="">\u5168\u90e8\u9886\u57df</button>' +
        list.map(function(c) {
          return '<button type="button" class="tl-pill' + (selectedCat === c ? ' is-active' : '') + '" data-arch-cat="' + esc(c) + '">' + esc(c) + '</button>';
        }).join('');
      catsEl.innerHTML = html;
    }

    function updateStatusAndSearch() {
      var loaded = loadedMonthCount();
      if (loadAllBtn) loadAllBtn.hidden = loaded >= months.length;
      renderArchiveCats();
      var q = String(inputEl.value || '').trim().toLowerCase();
      if (!q && !selectedCat) {
        statusEl.textContent = '\u5df2\u52a0\u8f7d ' + loaded + ' / ' + months.length + ' \u4e2a\u6708\u7d22\u5f15\uff0c\u8f93\u5165\u5173\u952e\u8bcd\u6216\u70b9\u9009\u9886\u57df\u5f00\u59cb\u68c0\u7d22';
        resultsEl.innerHTML = '<div class="tl-empty-state">\u652f\u6301\u6309\u5173\u952e\u8bcd\u6216\u9886\u57df\u68c0\u7d22\u5386\u53f2\u8bdd\u9898\uff0c\u70b9\u51fb\u7ed3\u679c\u53ef\u76f4\u8fbe\u5f53\u65f6\u7684\u699c\u5355\u73b0\u573a</div>';
        return;
      }

      var hits = [];
      for (var i = 0; i < months.length; i++) {
        var mKey = months[i];
        var mData = appState.searchCache[mKey];
        if (!mData || !mData.t) continue;
        var mCats = Array.isArray(mData.cats) ? mData.cats : [];
        for (var j = 0; j < mData.t.length; j++) {
          var row = mData.t[j]; // [title, bestRank, maxHeat, hoursCount, firstDay, lastDay, peakDay, peakHour, catIdx?]
          var rowCat = (typeof row[8] === 'number' && mCats[row[8]]) ? mCats[row[8]] : '';
          if (selectedCat && rowCat !== selectedCat) continue;
          if (q && row[0].toLowerCase().indexOf(q) === -1) continue;
          hits.push({
            month: mKey,
            title: row[0],
            bestRank: row[1],
            maxHeat: row[2],
            hoursCount: row[3],
            firstDate: mKey + '-' + row[4],
            lastDate: mKey + '-' + row[5],
            peakDate: mKey + '-' + row[6],
            peakHour: row[7] + ':00',
            cat: rowCat
          });
        }
      }

      hits.sort(function(a, b) {
        if (!q && selectedCat) {
          if (b.maxHeat !== a.maxHeat) return b.maxHeat - a.maxHeat;
          return b.peakDate.localeCompare(a.peakDate);
        }
        if (b.peakDate !== a.peakDate) return b.peakDate.localeCompare(a.peakDate);
        return b.maxHeat - a.maxHeat;
      });

      var scopeNote = selectedCat ? ('\uff08' + selectedCat + '\uff09') : '';
      statusEl.textContent = '\u5df2\u5728 ' + loaded + ' / ' + months.length + ' \u4e2a\u6708\u4e2d\u627e\u5230 ' + formatHeat(hits.length) + ' \u6761\u8bb0\u5f55' + scopeNote + (hits.length > 60 ? (!q ? '\uff08\u6309\u5cf0\u503c\u70ed\u5ea6\u5c55\u793a Top 60\uff09' : '\uff08\u5c55\u793a\u6700\u65b0 60 \u6761\uff09') : '');

      if (!hits.length) {
        resultsEl.innerHTML = '<div class="tl-empty-state">\u5df2\u52a0\u8f7d\u6708\u4efd\u4e2d\u672a\u627e\u5230\u5339\u914d\u8bb0\u5f55' + (loaded < months.length ? '\uff0c\u53ef\u70b9\u51fb\u53f3\u4e0a\u89d2\u52a0\u8f7d\u5168\u90e8\u5386\u53f2\u6708\u4efd' : '') + '</div>';
        return;
      }

      var safeQRe = q ? new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'ig') : null;
      resultsEl.innerHTML = hits.slice(0, 60).map(function(h) {
        var highlighted = safeQRe ? esc(h.title).replace(safeQRe, '<mark>$1</mark>') : esc(h.title);
        var catChip = h.cat ? ' <span class="tl-cat-tag">' + esc(h.cat) + '</span>' : '';
        var range = h.firstDate === h.lastDate ? h.firstDate : (h.firstDate + ' ~ ' + h.lastDate.slice(5));
        return '<button type="button" class="tl-archive-hit" data-arch-jump-date="' + esc(h.peakDate) + '" data-arch-jump-hour="' + esc(h.peakHour) + '" data-arch-jump-title="' + esc(h.title) + '">' +
          '<div class="tl-archive-hit__title">' + highlighted + catChip + '</div>' +
          '<div class="tl-archive-hit__meta">' +
            '<span>\u65e5\u671f\uff1a' + esc(range) + '</span>' +
            '<span>\u6700\u9ad8 #' + h.bestRank + '</span>' +
            '<span>\u5cf0\u503c ' + esc(formatHeatShort(h.maxHeat)) + '</span>' +
            '<span>\u7d2f\u8ba1 ' + h.hoursCount + 'h</span>' +
          '</div>' +
        '</button>';
      }).join('');
    }

    function loadMonthsBatch(list) {
      return Promise.all(list.map(function(m) {
        return fetchSearchMonth(m).catch(function() { return null; });
      })).then(updateStatusAndSearch);
    }

    modal.addEventListener('click', function(e) {
      if (e.target.closest('[data-arch-close]')) { closeOverlay(); return; }
      var catBtn = e.target.closest('[data-arch-cat]');
      if (catBtn) {
        var nextCat = catBtn.getAttribute('data-arch-cat') || '';
        selectedCat = selectedCat === nextCat ? '' : nextCat;
        updateStatusAndSearch();
        return;
      }
      if (e.target.closest('[data-arch-load-all]') && !loadingAll) {
        loadingAll = true;
        statusEl.textContent = '\u6b63\u5728\u52a0\u8f7d\u5168\u90e8 ' + months.length + ' \u4e2a\u6708\u7d22\u5f15...';
        loadMonthsBatch(months).then(function() { loadingAll = false; });
        return;
      }
      var hitBtn = e.target.closest('[data-arch-jump-date]');
      if (hitBtn) {
        var dt = hitBtn.getAttribute('data-arch-jump-date');
        var hr = hitBtn.getAttribute('data-arch-jump-hour');
        var ttl = hitBtn.getAttribute('data-arch-jump-title');
        closeOverlay();
        appState.view = 'hourly';
        appState.filter = 'all';
        appState.search = '';
        appState.flashTitle = ttl;
        selectDate(dt, hr);
      }
    });

    var archPrefetchTimer = null;
    modal.addEventListener('mouseover', function(e) {
      var hitBtn = e.target.closest('[data-arch-jump-date]');
      if (!hitBtn) return;
      var dt = hitBtn.getAttribute('data-arch-jump-date');
      clearTimeout(archPrefetchTimer);
      archPrefetchTimer = setTimeout(function() { prefetchDay(dt); }, 80);
    });
    modal.addEventListener('pointerdown', function(e) {
      var hitBtn = e.target.closest('[data-arch-jump-date]');
      if (hitBtn) prefetchDay(hitBtn.getAttribute('data-arch-jump-date'));
    });

    var timer = null;
    inputEl.addEventListener('input', function() {
      clearTimeout(timer);
      timer = setTimeout(updateStatusAndSearch, 120);
    });

    portal.appendChild(backdrop);
    portal.appendChild(modal);
    inputEl.focus();

    // Preload recent 3 months immediately
    loadMonthsBatch(months.slice(0, 3));
  }

  function openPrefsModal() {
    closeOverlay();
    appState.lastFocus = document.activeElement;
    appState.activeOverlay = 'prefs';
    var portal = ensurePortal();
    lockScroll();

    var backdrop = document.createElement('div');
    backdrop.className = 'tl-backdrop';
    backdrop.addEventListener('click', closeOverlay);

    var modal = document.createElement('div');
    modal.className = 'tl-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', '\u5173\u6ce8\u8bcd\u4e0e\u5c4f\u853d\u8bcd\u8bbe\u7f6e');

    function renderPrefsBody() {
      var watchTags = appState.prefs.watchlist.length
        ? appState.prefs.watchlist.map(function(w) {
          return '<span class="tl-tag-chip">\u2605 ' + esc(w) + ' <button type="button" data-del-watch="' + esc(w) + '" aria-label="\u5220\u9664">&times;</button></span>';
        }).join('')
        : '<span class="tl-side-card__sub">\u6682\u65e0\u5173\u6ce8\u8bcd</span>';

      var muteTags = appState.prefs.mutelist.length
        ? appState.prefs.mutelist.map(function(m) {
          return '<span class="tl-tag-chip">' + esc(m) + ' <button type="button" data-del-mute="' + esc(m) + '" aria-label="\u5220\u9664">&times;</button></span>';
        }).join('')
        : '<span class="tl-side-card__sub">\u6682\u65e0\u5c4f\u853d\u8bcd</span>';

      modal.innerHTML =
        '<div class="tl-modal__head">' +
          '<div><h3 class="tl-modal__title">\u5173\u6ce8\u8bcd\u4e0e\u5c4f\u853d\u8bcd</h3><p class="tl-modal__sub">\u4ec5\u4fdd\u5b58\u5728\u672c\u5730\u6d4f\u89c8\u5668 localStorage</p></div>' +
          '<button type="button" class="tl-modal__close" data-prefs-close aria-label="\u5173\u95ed">&times;</button>' +
        '</div>' +
        '<div class="tl-modal__body">' +
          '<div class="tl-tag-editor">' +
            '<strong>\u2605 \u5173\u6ce8\u5173\u952e\u8bcd\uff08\u81ea\u52a8\u9ad8\u4eae + \u53ef\u4e00\u952e\u7b5b\u9009\uff09</strong>' +
            '<form class="tl-tag-form" data-form-watch><input type="text" placeholder="\u5982\uff1aAI\u3001Claude\u3001iPhone\u3001A\u80a1" maxlength="30"><button type="submit" class="tl-float-btn tl-float-btn--primary">\u6dfb\u52a0</button></form>' +
            '<div class="tl-tag-list">' + watchTags + '</div>' +
          '</div>' +
          '<div class="tl-tag-editor">' +
            '<strong>\ud83d\udeab \u5c4f\u853d\u5173\u952e\u8bcd\uff08\u81ea\u52a8\u9690\u85cf\u547d\u4e2d\u8bdd\u9898\uff09</strong>' +
            '<form class="tl-tag-form" data-form-mute><input type="text" placeholder="\u8f93\u5165\u4e0d\u60f3\u770b\u5230\u7684\u5173\u952e\u8bcd" maxlength="30"><button type="submit" class="tl-float-btn">\u6dfb\u52a0</button></form>' +
            '<div class="tl-tag-list">' + muteTags + '</div>' +
          '</div>' +
        '</div>';
    }

    renderPrefsBody();

    modal.addEventListener('submit', function(e) {
      e.preventDefault();
      var input = e.target.querySelector('input');
      var val = String(input ? input.value : '').trim();
      if (!val) return;
      if (e.target.matches('[data-form-watch]')) {
        if (appState.prefs.watchlist.indexOf(val) === -1) appState.prefs.watchlist.push(val);
      } else if (e.target.matches('[data-form-mute]')) {
        if (appState.prefs.mutelist.indexOf(val) === -1) appState.prefs.mutelist.push(val);
      }
      savePrefs();
      renderPrefsBody();
      renderCurrent();
    });

    modal.addEventListener('click', function(e) {
      if (e.target.closest('[data-prefs-close]')) { closeOverlay(); return; }
      var dw = e.target.closest('[data-del-watch]');
      if (dw) {
        var wv = dw.getAttribute('data-del-watch');
        appState.prefs.watchlist = appState.prefs.watchlist.filter(function(x) { return x !== wv; });
        savePrefs();
        renderPrefsBody();
        renderCurrent();
        return;
      }
      var dm = e.target.closest('[data-del-mute]');
      if (dm) {
        var mv = dm.getAttribute('data-del-mute');
        appState.prefs.mutelist = appState.prefs.mutelist.filter(function(x) { return x !== mv; });
        savePrefs();
        renderPrefsBody();
        renderCurrent();
      }
    });

    portal.appendChild(backdrop);
    portal.appendChild(modal);
    var firstInp = modal.querySelector('input');
    if (firstInp) firstInp.focus();
  }

  function openShortcutsModal() {
    closeOverlay();
    appState.lastFocus = document.activeElement;
    appState.activeOverlay = 'shortcuts';
    var portal = ensurePortal();
    lockScroll();

    var backdrop = document.createElement('div');
    backdrop.className = 'tl-backdrop';
    backdrop.addEventListener('click', closeOverlay);

    var modal = document.createElement('div');
    modal.className = 'tl-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML =
      '<div class="tl-modal__head"><h3 class="tl-modal__title">\u952e\u76d8\u5feb\u6377\u952e</h3><button type="button" class="tl-modal__close" data-sc-close aria-label="\u5173\u95ed">&times;</button></div>' +
      '<div class="tl-modal__body"><div class="tl-shortcuts-grid">' +
        '<div class="tl-shortcut-row"><span>\u5207\u6362\u4e0a\u4e00\u5c0f\u65f6 / \u4e0b\u4e00\u5c0f\u65f6</span><span><kbd class="tl-kbd">\u2190</kbd> / <kbd class="tl-kbd">\u2192</kbd></span></div>' +
        '<div class="tl-shortcut-row"><span>\u64ad\u653e / \u6682\u505c\u5f53\u65e5\u65f6\u95f4\u8f74\u56de\u653e</span><kbd class="tl-kbd">Space</kbd></div>' +
        '<div class="tl-shortcut-row"><span>\u5207\u6362\u524d\u4e00\u5929 / \u540e\u4e00\u5929</span><span><kbd class="tl-kbd">[</kbd> / <kbd class="tl-kbd">]</kbd></span></div>' +
        '<div class="tl-shortcut-row"><span>\u5207\u6362\u7d27\u51d1 / \u8212\u9002\u884c\u8ddd</span><kbd class="tl-kbd">D</kbd></div>' +
        '<div class="tl-shortcut-row"><span>\u805a\u7126\u5f53\u524d\u699c\u5355\u7b5b\u9009</span><kbd class="tl-kbd">/</kbd></div>' +
        '<div class="tl-shortcut-row"><span>\u5168\u7ad9\u5386\u53f2\u70ed\u641c\u68c0\u7d22</span><kbd class="tl-kbd">Ctrl+K / \u2318K</kbd></div>' +
        '<div class="tl-shortcut-row"><span>\u5207\u6362 \u6309\u5c0f\u65f6 / \u5f53\u65e5\u7cbe\u534e / \u53cc\u680f\u5bf9\u6bd4 / \u6708\u5ea6\u603b\u89c8</span><span><kbd class="tl-kbd">1</kbd> <kbd class="tl-kbd">2</kbd> <kbd class="tl-kbd">3</kbd> <kbd class="tl-kbd">4</kbd></span></div>' +
        '<div class="tl-shortcut-row"><span>\u5173\u95ed\u5f39\u7a97\u6216\u62bd\u5c49</span><kbd class="tl-kbd">Esc</kbd></div>' +
      '</div></div>';

    modal.addEventListener('click', function(e) {
      if (e.target.closest('[data-sc-close]')) closeOverlay();
    });

    portal.appendChild(backdrop);
    portal.appendChild(modal);
  }

  function canvasRoundRect(ctx, x, y, w, h, r) {
    var rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function truncateCanvasText(ctx, text, maxWidth) {
    var s = String(text || '');
    if (ctx.measureText(s).width <= maxWidth) return s;
    var ell = '\u2026';
    while (s.length > 1 && ctx.measureText(s + ell).width > maxWidth) {
      s = s.slice(0, -1);
    }
    return s + ell;
  }

  function drawSharePosterCanvas(canvas, payload, themeMode) {
    var isDark = themeMode === 'dark';
    var rows = payload.rows.slice(0, 10);
    var W = 900;
    var headH = 210;
    var rowH = 82;
    var gap = 12;
    var padX = 42;
    var footH = 86;
    var H = headH + 28 + rows.length * (rowH + gap) + footH;
    var scale = 2;

    canvas.width = W * scale;
    canvas.height = H * scale;
    var ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    var fontBase = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif';

    // Page backdrop
    ctx.fillStyle = isDark ? '#0f172a' : '#f1f5f9';
    ctx.fillRect(0, 0, W, H);

    // Header banner gradient
    var hg = ctx.createLinearGradient(0, 0, W, headH);
    hg.addColorStop(0, '#0f172a');
    hg.addColorStop(0.55, '#1e293b');
    hg.addColorStop(1, '#1e3a8a');
    ctx.fillStyle = hg;
    ctx.fillRect(0, 0, W, headH);

    // Subtle decorative glow + wave line
    var g1 = ctx.createRadialGradient(180, 50, 10, 180, 50, 260);
    g1.addColorStop(0, 'rgba(59,130,246,0.34)');
    g1.addColorStop(1, 'rgba(59,130,246,0)');
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, W, headH);

    var g2 = ctx.createRadialGradient(W - 140, headH - 30, 10, W - 140, headH - 30, 240);
    g2.addColorStop(0, 'rgba(249,115,22,0.25)');
    g2.addColorStop(1, 'rgba(249,115,22,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, W, headH);

    ctx.strokeStyle = 'rgba(147,197,253,0.24)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, headH - 34);
    ctx.bezierCurveTo(220, headH - 78, 480, headH - 12, W, headH - 58);
    ctx.stroke();

    // Header eyebrow pill
    ctx.font = '700 18px ' + fontBase;
    var pillTxt = payload.badgeText;
    var pillW = ctx.measureText(pillTxt).width + 32;
    canvasRoundRect(ctx, padX, 34, pillW, 34, 17);
    ctx.fillStyle = 'rgba(96,165,250,0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(147,197,253,0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#e0f2fe';
    ctx.textBaseline = 'middle';
    ctx.fillText(pillTxt, padX + 16, 51);

    // Main title
    ctx.font = '800 38px ' + fontBase;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(payload.title, padX, 110);

    // Subtitle stats
    ctx.font = '500 20px ' + fontBase;
    ctx.fillStyle = 'rgba(226,232,240,0.88)';
    ctx.fillText(payload.subtitle, padX, 162);

    // Top 10 rows
    var y = headH + 26;
    var cardW = W - padX * 2;
    var maxHeat = 1;
    for (var m = 0; m < rows.length; m++) {
      if ((rows[m].heat || 0) > maxHeat) maxHeat = rows[m].heat;
    }

    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      canvasRoundRect(ctx, padX, y, cardW, rowH, 16);
      ctx.fillStyle = isDark ? '#1e293b' : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.2)' : 'rgba(148,163,184,0.24)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Left trend bar
      var barColor = isDark ? 'rgba(148,163,184,0.35)' : 'rgba(148,163,184,0.4)';
      if (r.direction === 'new') barColor = isDark ? '#818cf8' : '#4f46e5';
      else if (r.direction === 'up') barColor = isDark ? '#34d399' : '#059669';
      else if (r.direction === 'down') barColor = isDark ? '#fb7185' : '#e11d48';
      canvasRoundRect(ctx, padX + 1, y + 10, 5, rowH - 20, 3);
      ctx.fillStyle = barColor;
      ctx.fill();

      // Rank badge
      var rkBg = isDark ? 'rgba(148,163,184,0.16)' : '#f1f5f9';
      var rkFg = isDark ? '#cbd5e1' : '#475569';
      if (r.rank === 1) { rkBg = 'rgba(245,158,11,0.28)'; rkFg = isDark ? '#fde68a' : '#92400e'; }
      else if (r.rank === 2) { rkBg = 'rgba(148,163,184,0.3)'; rkFg = isDark ? '#e2e8f0' : '#334155'; }
      else if (r.rank === 3) { rkBg = 'rgba(234,88,12,0.24)'; rkFg = isDark ? '#fdba74' : '#9a3412'; }
      canvasRoundRect(ctx, padX + 20, y + 22, 42, 38, 10);
      ctx.fillStyle = rkBg;
      ctx.fill();
      ctx.font = '800 20px ' + fontBase;
      ctx.fillStyle = rkFg;
      ctx.textAlign = 'center';
      ctx.fillText(String(r.rank), padX + 41, y + 42);
      ctx.textAlign = 'left';

      // Topic title
      ctx.font = '600 22px ' + fontBase;
      ctx.fillStyle = isDark ? '#f1f5f9' : '#0f172a';
      var titleMaxW = cardW - 368;
      ctx.fillText(truncateCanvasText(ctx, r.title, titleMaxW), padX + 78, y + 42);

      // Trend pill
      if (r.shortLabel) {
        var tBg = isDark ? 'rgba(148,163,184,0.16)' : 'rgba(100,116,139,0.1)';
        var tFg = isDark ? '#cbd5e1' : '#475569';
        if (r.direction === 'new') { tBg = isDark ? 'rgba(99,102,241,0.24)' : 'rgba(79,70,229,0.1)'; tFg = isDark ? '#a5b4fc' : '#4f46e5'; }
        else if (r.direction === 'up') { tBg = isDark ? 'rgba(16,185,129,0.22)' : 'rgba(16,185,129,0.12)'; tFg = isDark ? '#34d399' : '#047857'; }
        else if (r.direction === 'down') { tBg = isDark ? 'rgba(244,63,94,0.22)' : 'rgba(244,63,94,0.11)'; tFg = isDark ? '#fda4af' : '#be123c'; }
        var pillW2 = 96;
        var pillX = padX + cardW - 264;
        canvasRoundRect(ctx, pillX, y + 25, pillW2, 32, 16);
        ctx.fillStyle = tBg;
        ctx.fill();
        ctx.font = '700 14.5px ' + fontBase;
        ctx.fillStyle = tFg;
        ctx.textAlign = 'center';
        ctx.fillText(r.shortLabel, pillX + pillW2 / 2, y + 41);
        ctx.textAlign = 'left';
      }

      // Heat number + inline progress bar
      var heatRight = padX + cardW - 24;
      var heatBarW = 128;
      var heatBarX = heatRight - heatBarW;
      ctx.font = '700 19px ' + fontBase;
      ctx.fillStyle = isDark ? '#fcd34d' : '#b45309';
      ctx.textAlign = 'right';
      ctx.fillText(r.heat ? formatHeat(r.heat) : '--', heatRight, y + 34);
      ctx.textAlign = 'left';

      var pct = r.heat > 0 ? Math.min(1, Math.max(0.06, Math.pow(r.heat / maxHeat, 0.72))) : 0;
      canvasRoundRect(ctx, heatBarX, y + 52, heatBarW, 6, 3);
      ctx.fillStyle = isDark ? 'rgba(148,163,184,0.2)' : 'rgba(148,163,184,0.18)';
      ctx.fill();
      if (pct > 0) {
        var barGrad = ctx.createLinearGradient(heatBarX, 0, heatBarX + heatBarW, 0);
        barGrad.addColorStop(0, isDark ? '#fbbf24' : '#d97706');
        barGrad.addColorStop(1, '#f97316');
        canvasRoundRect(ctx, heatBarX, y + 52, Math.max(8, heatBarW * pct), 6, 3);
        ctx.fillStyle = barGrad;
        ctx.fill();
      }

      y += rowH + gap;
    }

    // Footer branding
    var fy = H - footH + 14;
    ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.18)' : 'rgba(148,163,184,0.26)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, fy);
    ctx.lineTo(W - padX, fy);
    ctx.stroke();

    ctx.font = '700 18px ' + fontBase;
    ctx.fillStyle = isDark ? '#e2e8f0' : '#334155';
    ctx.fillText("Clearlight's BLOG \u00b7 \u5fae\u535a\u70ed\u641c\u699c\u5f52\u6863", padX, fy + 38);

    ctx.font = '500 17px ' + fontBase;
    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
    ctx.textAlign = 'right';
    ctx.fillText('clearlight.com.cn/toplist/', W - padX, fy + 38);
    ctx.textAlign = 'left';
  }

  function resolvePosterPayload() {
    var dayData = appState.dayCache[appState.currentDate];
    if (appState.view === 'monthly' && appState.monthlyKey) {
      var mk = appState.monthlyKey;
      var mCat = appState.monthlyCategory || '';
      return fetchSearchMonth(mk).then(function(mData) {
        var catsDict = (mData && Array.isArray(mData.cats)) ? mData.cats : [];
        var catCounts = (mData && Array.isArray(mData.catCounts)) ? mData.catCounts : [];
        var allRecs = (mData && Array.isArray(mData.t) ? mData.t : []);
        var recs = (mCat ? allRecs.filter(function(r) {
          return typeof r[8] === 'number' && catsDict[r[8]] === mCat;
        }) : allRecs).slice().sort(function(a, b) {
          return (Number(b[2]) || 0) - (Number(a[2]) || 0) || (Number(a[1]) || 50) - (Number(b[1]) || 50);
        });
        var top10 = recs.slice(0, 10).map(function(r, idx) {
          return {
            rank: idx + 1,
            title: r[0] || '',
            heat: Number(r[2]) || 0,
            direction: 'up',
            shortLabel: (mk.slice(5) + '-' + (r[6] || '01')) + ' #' + (Number(r[1]) || 1)
          };
        });
        if (!top10.length) return null;
        var topShareText = '';
        if (!mCat && catsDict.length && catCounts.length) {
          var clsTotal = 0;
          for (var cti = 0; cti < catCounts.length; cti++) clsTotal += (Number(catCounts[cti]) || 0);
          if (clsTotal > 0) {
            var shareParts = [];
            for (var si = 0; si < Math.min(3, catsDict.length); si++) {
              shareParts.push(catsDict[si] + ' ' + Math.round((Number(catCounts[si]) || 0) / clsTotal * 100) + '%');
            }
            topShareText = ' \u00b7 ' + shareParts.join(' / ');
          }
        }
        return {
          filename: 'weibo_toplist_monthly_' + mk + (mCat ? ('_' + mCat) : '') + '.png',
          title: '\u5fae\u535a\u70ed\u641c \u00b7 \u6708\u5ea6\u7206\u70b9 TOP10' + (mCat ? (' \u00b7 ' + mCat) : ''),
          badgeText: mk + (mCat ? (' \u00b7 ' + mCat) : ' \u6708\u5ea6\u603b\u89c8'),
          subtitle: '\u672c\u6708\u72ec\u7acb\u8bdd\u9898 ' + formatHeat(recs.length) + ' \u6761' + topShareText,
          rows: top10
        };
      });
    }

    if (appState.view === 'digest' && dayData) {
      var digest = computeDailyDigest(dayData);
      if (!digest || !digest.topDominant.length) return Promise.resolve(null);
      var dRows = digest.topDominant.slice(0, 10).map(function(t, idx) {
        return {
          rank: idx + 1,
          title: t.title,
          heat: t.maxHeat,
          direction: 'new',
          shortLabel: t.hoursCount + 'h \u00b7 #' + t.bestRank
        };
      });
      return Promise.resolve({
        filename: 'weibo_toplist_digest_' + dayData.d + '.png',
        title: '\u5fae\u535a\u70ed\u641c \u00b7 \u5f53\u65e5\u7cbe\u534e TOP10',
        badgeText: dayData.d + ' \u5168\u65e5\u9738\u699c',
        subtitle: '\u6536\u5f55 ' + digest.hourCount + ' \u65f6\u6bb5 \u00b7 \u72ec\u7acb\u8bdd\u9898 ' + digest.uniqueCount + ' \u6761 \u00b7 \u5cf0\u503c ' + (digest.peakTopic ? formatHeatShort(digest.peakTopic.maxHeat) : '--'),
        rows: dRows
      });
    }

    if (!dayData) return Promise.resolve(null);
    var snap = computeHourSnapshot(dayData, appState.currentHour);
    if (!snap) return Promise.resolve(null);
    var rows = filterAndSortItems(snap).items.slice(0, 10);
    if (!rows.length) return Promise.resolve(null);
    var stamp = dayData.d + '_' + snap.hour.replace(':', '');
    return Promise.resolve({
      filename: 'weibo_toplist_top10_' + stamp + '.png',
      title: '\u5fae\u535a\u70ed\u641c\u699c TOP10',
      badgeText: dayData.d + '  ' + snap.hour,
      subtitle: (snap.hasBaseline ? (snap.compareText + ' \u00b7 NEW ' + snap.stats.new + ' \u00b7 \u4e0a\u5347 ' + snap.stats.up) : '\u5b9e\u65f6\u70ed\u641c\u5feb\u7167'),
      rows: rows
    });
  }

  function openSharePosterModal() {
    resolvePosterPayload().then(function(payload) {
      if (!payload || !payload.rows || !payload.rows.length) {
        showToast('\u5f53\u524d\u89c6\u56fe\u6682\u65e0\u53ef\u751f\u6210\u7684\u6570\u636e');
        return;
      }

      stopPlayback();
      closeOverlay();
      appState.lastFocus = document.activeElement;
      appState.activeOverlay = 'poster';
      var portal = ensurePortal();
      lockScroll();

      var isSiteDark = document.documentElement.getAttribute('data-user-color-scheme') === 'dark';
      var posterTheme = isSiteDark ? 'dark' : 'light';

      var backdrop = document.createElement('div');
      backdrop.className = 'tl-backdrop';
      backdrop.addEventListener('click', closeOverlay);

      var modal = document.createElement('div');
      modal.className = 'tl-modal tl-modal--poster';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', '\u751f\u6210 Top10 \u5206\u4eab\u6d77\u62a5');

      modal.innerHTML =
        '<div class="tl-modal__head">' +
          '<div><h3 class="tl-modal__title">\u5206\u4eab\u6d77\u62a5\u9884\u89c8</h3><p class="tl-modal__sub">' + esc(payload.title) + ' \u00b7 2x \u9ad8\u6e05 PNG</p></div>' +
          '<button type="button" class="tl-modal__close" data-poster-close aria-label="\u5173\u95ed">&times;</button>' +
        '</div>' +
        '<div class="tl-modal__body">' +
          '<div class="tl-poster-toolbar">' +
            '<div class="tl-segmented">' +
              '<button type="button" class="tl-seg-btn' + (posterTheme === 'light' ? ' is-active' : '') + '" data-poster-theme="light">\u6e05\u65b0\u767d\u663c</button>' +
              '<button type="button" class="tl-seg-btn' + (posterTheme === 'dark' ? ' is-active' : '') + '" data-poster-theme="dark">\u6df1\u9083\u591c\u8272</button>' +
            '</div>' +
            '<div class="tl-poster-actions">' +
              '<button type="button" class="tl-float-btn" data-poster-copy>\ud83d\udccb \u590d\u5236\u56fe\u7247</button>' +
              '<button type="button" class="tl-float-btn tl-float-btn--primary" data-poster-download>\u2b07 \u4e0b\u8f7d PNG</button>' +
            '</div>' +
          '</div>' +
          '<div class="tl-poster-preview-wrap"><img class="tl-poster-img" data-poster-img alt="\u5fae\u535a\u70ed\u641c\u5206\u4eab\u6d77\u62a5\u9884\u89c8"/></div>' +
        '</div>';

      var offscreen = document.createElement('canvas');
      var imgEl = modal.querySelector('[data-poster-img]');

      function updatePoster() {
        drawSharePosterCanvas(offscreen, payload, posterTheme);
        imgEl.src = offscreen.toDataURL('image/png');
        var themeBtns = modal.querySelectorAll('[data-poster-theme]');
        for (var t = 0; t < themeBtns.length; t++) {
          themeBtns[t].classList.toggle('is-active', themeBtns[t].getAttribute('data-poster-theme') === posterTheme);
        }
      }

      updatePoster();

      modal.addEventListener('click', function(e) {
        if (e.target.closest('[data-poster-close]')) { closeOverlay(); return; }
        var thBtn = e.target.closest('[data-poster-theme]');
        if (thBtn) {
          posterTheme = thBtn.getAttribute('data-poster-theme');
          updatePoster();
          return;
        }
        if (e.target.closest('[data-poster-download]')) {
          var a = document.createElement('a');
          a.href = offscreen.toDataURL('image/png');
          a.download = payload.filename;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          showToast('\u5df2\u5f00\u59cb\u4e0b\u8f7d PNG \u6d77\u62a5');
          return;
        }
        if (e.target.closest('[data-poster-copy]')) {
          if (navigator.clipboard && typeof navigator.clipboard.write === 'function' && typeof window.ClipboardItem === 'function') {
            offscreen.toBlob(function(blob) {
              if (!blob) { showToast('\u590d\u5236\u5931\u8d25\uff0c\u8bf7\u70b9\u51fb\u4e0b\u8f7d PNG'); return; }
              navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]).then(function() {
                showToast('\u6d77\u62a5\u5df2\u590d\u5236\u5230\u526a\u8d34\u677f');
              }).catch(function() {
                showToast('\u6d4f\u89c8\u5668\u4e0d\u5141\u8bb8\u590d\u5236\u56fe\u7247\uff0c\u8bf7\u70b9\u51fb\u4e0b\u8f7d PNG');
              });
            }, 'image/png');
          } else {
            showToast('\u5f53\u524d\u6d4f\u89c8\u5668\u4e0d\u652f\u6301\u590d\u5236\u56fe\u7247\uff0c\u8bf7\u70b9\u51fb\u4e0b\u8f7d PNG');
          }
        }
      });

      portal.appendChild(backdrop);
      portal.appendChild(modal);
      var closeBtn = modal.querySelector('[data-poster-close]');
      if (closeBtn) closeBtn.focus();
    }).catch(function() {
      showToast('\u751f\u6210\u6d77\u62a5\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5');
    });
  }

  function openExportPopover(anchor) {
    closePopovers();
    var rect = anchor.getBoundingClientRect();
    var portal = ensurePortal();
    var pop = document.createElement('div');
    pop.className = 'tl-popover';
    pop.style.top = Math.min(window.innerHeight - 230, rect.bottom + 6) + 'px';
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 228, rect.right - 216)) + 'px';
    var posterLabel = appState.view === 'digest'
      ? '\ud83d\uddbc\ufe0f \u751f\u6210\u5f53\u65e5\u7cbe\u534e\u6d77\u62a5'
      : (appState.view === 'monthly' ? '\ud83d\uddbc\ufe0f \u751f\u6210\u6708\u5ea6\u7206\u70b9\u6d77\u62a5' : '\ud83d\uddbc\ufe0f \u751f\u6210 Top10 \u5206\u4eab\u6d77\u62a5');
    pop.innerHTML =
      '<button type="button" class="tl-popover-item" data-exp="poster">' + posterLabel + '</button>' +
      '<button type="button" class="tl-popover-item" data-exp="link">\ud83d\udd17 \u590d\u5236\u5f53\u524d\u89c6\u56fe\u94fe\u63a5</button>' +
      '<div class="tl-popover-divider" aria-hidden="true"></div>' +
      '<button type="button" class="tl-popover-item" data-exp="md">\ud83d\udccb \u590d\u5236 Markdown \u7b80\u62a5</button>' +
      '<button type="button" class="tl-popover-item" data-exp="csv">\ud83d\udcca \u4e0b\u8f7d CSV \u8868\u683c</button>' +
      '<button type="button" class="tl-popover-item" data-exp="json">\ud83d\udcc4 \u4e0b\u8f7d JSON \u6570\u636e</button>';

    pop.addEventListener('click', function(e) {
      var btn = e.target.closest('[data-exp]');
      if (!btn) return;
      var type = btn.getAttribute('data-exp');
      closePopovers();
      if (type === 'link') {
        syncUrlState();
        copyText(window.location.href, '\u5df2\u590d\u5236\u5f53\u524d\u89c6\u56fe\u94fe\u63a5');
        return;
      }
      if (type === 'poster') {
        openSharePosterModal();
        return;
      }
      var dayData = appState.dayCache[appState.currentDate];
      if (!dayData) return;
      var snap = computeHourSnapshot(dayData, appState.currentHour);
      var rows = filterAndSortItems(snap).items;
      var stamp = dayData.d + '_' + snap.hour.replace(':', '');

      if (type === 'md') {
        var md = ['# \u5fae\u535a\u70ed\u641c\u699c ' + dayData.d + ' ' + snap.hour, '', '> ' + snap.compareText + ' \u00b7 \u5171 ' + rows.length + ' \u6761', ''];
        rows.forEach(function(r) {
          var t = r.shortLabel ? ' `' + r.shortLabel + '`' : '';
          var h = r.heat ? ' (' + formatHeat(r.heat) + ')' : '';
          md.push(r.rank + '. [' + r.title + '](' + r.url + ')' + t + h);
        });
        copyText(md.join('\n'), '\u5df2\u590d\u5236 Markdown \u7b80\u62a5\uff08' + rows.length + ' \u6761\uff09');
      } else if (type === 'csv') {
        var csv = ['\u6392\u540d,\u8bdd\u9898,\u8d8b\u52bf,\u70ed\u5ea6,\u70ed\u5ea6\u53d8\u5316,\u94fe\u63a5'];
        rows.forEach(function(r) {
          csv.push([r.rank, '"' + r.title.replace(/"/g, '""') + '"', '"' + (r.shortLabel || '') + '"', r.heat, r.heatDelta == null ? '' : r.heatDelta, r.url].join(','));
        });
        downloadFile('weibo_toplist_' + stamp + '.csv', '\uFEFF' + csv.join('\r\n'), 'text/csv;charset=utf-8');
        showToast('\u5df2\u5f00\u59cb\u4e0b\u8f7d CSV');
      } else if (type === 'json') {
        downloadFile('weibo_toplist_' + stamp + '.json', JSON.stringify({ date: dayData.d, hour: snap.hour, compare: snap.compareText, entries: rows }, null, 2), 'application/json;charset=utf-8');
        showToast('\u5df2\u5f00\u59cb\u4e0b\u8f7d JSON');
      }
    });

    portal.appendChild(pop);
  }

  function openExtSearchPopover(anchor, title) {
    closePopovers();
    var rect = anchor.getBoundingClientRect();
    var portal = ensurePortal();
    var enc = encodeURIComponent(title);
    var pop = document.createElement('div');
    pop.className = 'tl-popover';
    pop.style.top = Math.min(window.innerHeight - 180, rect.bottom + 6) + 'px';
    pop.style.left = Math.max(12, Math.min(window.innerWidth - 190, rect.right - 175)) + 'px';
    pop.innerHTML =
      '<a class="tl-popover-item" target="_blank" rel="noopener" href="' + esc(buildWeiboUrl(title)) + '">\ud83d\udd25 \u5fae\u535a\u8bdd\u9898\u9875</a>' +
      '<a class="tl-popover-item" target="_blank" rel="noopener" href="https://www.zhihu.com/search?type=content&q=' + enc + '">\ud83d\udcd8 \u5728\u77e5\u4e4e\u641c\u7d22</a>' +
      '<a class="tl-popover-item" target="_blank" rel="noopener" href="https://search.bilibili.com/all?keyword=' + enc + '">\ud83d\udcfa \u5728 B\u7ad9 \u641c\u7d22</a>' +
      '<a class="tl-popover-item" target="_blank" rel="noopener" href="https://www.baidu.com/s?wd=' + enc + '">\ud83d\udd0d \u5728\u767e\u5ea6\u641c\u7d22</a>';
    pop.addEventListener('click', closePopovers);
    portal.appendChild(pop);
  }

  function showHourHoverTooltip(btn, hourLabel) {
    if (!isDesktop()) return;
    var dayData = appState.dayCache[appState.currentDate];
    if (!dayData) return;
    var snap = computeHourSnapshot(dayData, hourLabel);
    if (!snap || !snap.entries.length) return;
    closePopovers();
    var rect = btn.getBoundingClientRect();
    var portal = ensurePortal();
    var tip = document.createElement('div');
    tip.className = 'tl-hour-tooltip';
    tip.innerHTML =
      '<div class="tl-hour-tooltip__top">#' + 1 + ' ' + esc(snap.entries[0].title) + '</div>' +
      '<div class="tl-hour-tooltip__sub">' + esc(hourLabel) + ' \u00b7 \u70ed\u5ea6 ' + esc(formatHeatShort(snap.entries[0].heat)) + (snap.hasBaseline ? (' \u00b7 NEW ' + snap.stats.new + ' / \u25b2' + snap.stats.up) : '') + '</div>';
    tip.style.top = (rect.bottom + 6) + 'px';
    tip.style.left = Math.max(12, Math.min(window.innerWidth - 280, rect.left)) + 'px';
    portal.appendChild(tip);
  }

  function showMiniBarTooltip(barEl) {
    if (!isDesktop() || !barEl) return;
    var hr = barEl.getAttribute('data-hour') || '';
    var heat = barEl.getAttribute('data-bar-heat') || '';
    var nCnt = barEl.getAttribute('data-bar-new') || '0';
    var topT = barEl.getAttribute('data-bar-top') || '';
    if (!hr) return;
    closePopovers();
    var rect = barEl.getBoundingClientRect();
    var portal = ensurePortal();
    var tip = document.createElement('div');
    tip.className = 'tl-hour-tooltip';
    tip.innerHTML =
      '<div class="tl-hour-tooltip__top">' + esc(hr) + ' \u00b7 \u603b\u70ed\u5ea6 ' + esc(heat) + ' \u00b7 NEW ' + esc(nCnt) + '</div>' +
      (topT ? '<div class="tl-hour-tooltip__sub">#1 ' + esc(topT) + '</div>' : '');
    tip.style.top = Math.max(12, rect.top - 54) + 'px';
    tip.style.left = Math.max(12, Math.min(window.innerWidth - 284, rect.left - 90)) + 'px';
    portal.appendChild(tip);
  }

  /* -------------------- Playback & Density Helpers -------------------- */
  function updatePlayControls() {
    if (!appState.root) return;
    var playBtn = appState.root.querySelector('[data-action="toggle-play"]');
    var speedBtn = appState.root.querySelector('[data-action="cycle-play-speed"]');
    var dayData = appState.dayCache[appState.currentDate];
    var total = dayData && dayData.hours ? dayData.hours.length : 0;
    if (playBtn) {
      playBtn.disabled = total < 2;
      playBtn.classList.toggle('is-playing', appState.isPlaying);
      playBtn.setAttribute('aria-pressed', appState.isPlaying ? 'true' : 'false');
      var ico = playBtn.querySelector('.tl-play-btn__ico');
      var lbl = playBtn.querySelector('.tl-play-btn__label');
      if (ico) ico.textContent = appState.isPlaying ? '\u23f8' : '\u25b6';
      if (lbl) {
        if (appState.isPlaying && dayData && total > 0) {
          var idx = dayData.hours.findIndex(function(h) { return h.h === appState.currentHour; });
          var stepNo = idx >= 0 ? (total - idx) : 1;
          lbl.textContent = (stepNo < 10 ? '0' + stepNo : stepNo) + '/' + (total < 10 ? '0' + total : total);
        } else {
          lbl.textContent = '\u56de\u653e';
        }
      }
    }
    if (speedBtn) {
      speedBtn.hidden = !appState.isPlaying;
      speedBtn.textContent = appState.playSpeed + 'x';
    }
  }

  function stopPlayback() {
    if (appState.playTimer) {
      clearInterval(appState.playTimer);
      appState.playTimer = null;
    }
    if (appState.isPlaying) {
      appState.isPlaying = false;
      updatePlayControls();
    }
  }

  function schedulePlayTick() {
    if (appState.playTimer) clearInterval(appState.playTimer);
    var intervalMs = appState.playSpeed === 2 ? 650 : 1250;
    appState.playTimer = setInterval(function() {
      var dayData = appState.dayCache[appState.currentDate];
      if (!appState.root || !dayData || !dayData.hours.length || appState.view !== 'hourly') {
        stopPlayback();
        return;
      }
      var idx = dayData.hours.findIndex(function(h) { return h.h === appState.currentHour; });
      if (idx <= 0) {
        stopPlayback();
        showToast('\u5f53\u65e5\u6f14\u53d8\u56de\u653e\u5b8c\u6210');
        return;
      }
      appState.currentHour = dayData.hours[idx - 1].h;
      renderCurrent();
      var activeBtn = appState.root.querySelector('.tl-hour-tab.is-active');
      if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
        try { activeBtn.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' }); } catch (err) {}
      }
    }, intervalMs);
  }

  function startPlayback() {
    var dayData = appState.dayCache[appState.currentDate];
    if (!dayData || !dayData.hours || dayData.hours.length < 2) return;
    appState.view = 'hourly';
    appState.isPlaying = true;
    var curIdx = dayData.hours.findIndex(function(h) { return h.h === appState.currentHour; });
    if (curIdx <= 0) {
      // Start chronologically from the earliest hour of the day
      appState.currentHour = dayData.hours[dayData.hours.length - 1].h;
    }
    renderCurrent();
    var activeBtn = appState.root && appState.root.querySelector('.tl-hour-tab.is-active');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      try { activeBtn.scrollIntoView({ behavior: 'auto', block: 'nearest', inline: 'nearest' }); } catch (err) {}
    }
    schedulePlayTick();
  }

  function togglePlayback() {
    if (appState.isPlaying) {
      stopPlayback();
    } else {
      startPlayback();
    }
  }

  function cyclePlaySpeed() {
    appState.playSpeed = appState.playSpeed === 1 ? 2 : 1;
    updatePlayControls();
    if (appState.isPlaying) schedulePlayTick();
  }

  function applyDensity() {
    if (!appState.root) return;
    appState.root.classList.toggle('is-compact', appState.prefs.density === 'compact');
  }

  /* -------------------- Step Navigation Helpers -------------------- */
  function stepDay(delta) {
    var days = appState.index ? appState.index.days : [];
    var idx = days.findIndex(function(d) { return d.d === appState.currentDate; });
    var next = idx + delta;
    if (idx < 0 || next < 0 || next >= days.length) return;
    if (appState.view === 'monthly') appState.view = 'hourly';
    selectDate(days[next].d);
  }

  function stepHour(delta, withToast) {
    stopPlayback();
    var dayData = appState.dayCache[appState.currentDate];
    if (!dayData || !dayData.hours.length) return;
    var idx = dayData.hours.findIndex(function(h) { return h.h === appState.currentHour; });
    var next = idx + delta;
    if (idx < 0 || next < 0 || next >= dayData.hours.length) return;
    appState.currentHour = dayData.hours[next].h;
    renderCurrent();
    if (withToast) {
      showToast('\u5df2\u5207\u6362\u81f3 ' + appState.currentHour);
    }
    var activeBtn = appState.root.querySelector('.tl-hour-tab.is-active');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      try { activeBtn.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' }); } catch (err) {}
    }
  }

  /* -------------------- Initialization & Lifecycle -------------------- */
  function parseInitialRoute(boot) {
    var params = new URLSearchParams(window.location.search || '');
    var qDate = params.get('date');
    var qHour = params.get('hour');
    var qView = params.get('view');
    var qFilter = params.get('filter');
    var qSort = params.get('sort');
    var qSearch = params.get('q');

    // Legacy hash backward compatibility (#toplist-day-2026-12-31-h18-0)
    if (!qDate && window.location.hash) {
      var hm = window.location.hash.match(/toplist-day-(\d{4}-\d{2}-\d{2})(?:-h(\d{2}))?/);
      if (hm) {
        qDate = hm[1];
        if (hm[2]) qHour = hm[2];
      }
    }

    var latestDate = boot.initialDay ? boot.initialDay.d : (boot.index && boot.index.days[0] ? boot.index.days[0].d : '');
    var targetDate = qDate && boot.index && boot.index.days.some(function(d) { return d.d === qDate; }) ? qDate : latestDate;
    var targetHour = qHour ? (qHour.length === 2 ? qHour + ':00' : qHour) : '';

    if (qView === 'digest' || qView === 'monthly' || (qView === 'compare' && isDesktop()) || qView === 'hourly') {
      appState.view = qView;
    } else {
      appState.view = 'hourly';
    }
    appState.filter = qFilter || 'all';
    appState.sort = qSort || appState.prefs.sort || 'rank';
    appState.search = qSearch || '';
    appState.category = '';
    appState.hideAds = !!appState.prefs.hideAds;

    return { targetDate: targetDate, targetHour: targetHour };
  }

  function cleanup() {
    stopPlayback();
    clearLoadingTimer();
    document.body.classList.remove('toplist-page-active');
    closeOverlay();
    closePopovers();
    if (lifecycle.observer) {
      lifecycle.observer.disconnect();
      lifecycle.observer = null;
    }
    if (lifecycle.abortController) {
      lifecycle.abortController.abort();
      lifecycle.abortController = null;
    }
    if (lifecycle.portal && lifecycle.portal.parentNode) {
      lifecycle.portal.parentNode.removeChild(lifecycle.portal);
      lifecycle.portal = null;
    }
    appState.root = null;
  }

  function bindEvents(root) {
    // Hour Strip horizontal drag + wheel scroll + hover tooltip
    var hourStrip = root.querySelector('.tl-hour-strip');
    if (hourStrip) {
      var drag = { down: false, moved: false, startX: 0, startLeft: 0 };
      on(hourStrip, 'mousedown', function(e) {
        if (!isDesktop() || e.button !== 0) return;
        drag.down = true;
        drag.moved = false;
        drag.startX = e.clientX;
        drag.startLeft = hourStrip.scrollLeft;
        hourStrip.classList.add('is-dragging');
      });
      on(window, 'mousemove', function(e) {
        if (!drag.down) return;
        var dx = e.clientX - drag.startX;
        if (Math.abs(dx) > 4) drag.moved = true;
        hourStrip.scrollLeft = drag.startLeft - dx;
      });
      on(window, 'mouseup', function() {
        if (!drag.down) return;
        drag.down = false;
        hourStrip.classList.remove('is-dragging');
        if (drag.moved) {
          hourStrip.setAttribute('data-dragged', '1');
          setTimeout(function() { hourStrip.removeAttribute('data-dragged'); }, 100);
        }
      });
      on(hourStrip, 'wheel', function(e) {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && hourStrip.scrollWidth > hourStrip.clientWidth) {
          e.preventDefault();
          hourStrip.scrollLeft += e.deltaY;
        }
      }, { passive: false });

      var hoverTimer = null;
      on(hourStrip, 'mouseover', function(e) {
        var btn = e.target.closest('.tl-hour-tab');
        if (!btn) return;
        clearTimeout(hoverTimer);
        hoverTimer = setTimeout(function() {
          showHourHoverTooltip(btn, btn.getAttribute('data-hour'));
        }, 260);
      });
      on(hourStrip, 'mouseout', function(e) {
        if (e.target.closest('.tl-hour-tab')) {
          clearTimeout(hoverTimer);
          closePopovers();
        }
      });
    }

    // Floating sticky bar visibility via IntersectionObserver
    var headerEl = root.querySelector('.tl-workspace-header');
    var floatingBar = root.querySelector('[data-role="floating-bar"]');
    if (headerEl && floatingBar && typeof IntersectionObserver === 'function') {
      lifecycle.observer = new IntersectionObserver(function(entries) {
        var visible = entries[0] && entries[0].isIntersecting;
        floatingBar.classList.toggle('is-visible', !visible);
        floatingBar.setAttribute('aria-hidden', visible ? 'true' : 'false');
      }, { rootMargin: '-64px 0px 0px 0px', threshold: 0 });
      lifecycle.observer.observe(headerEl);
    }

    // Hover & pointerdown intent prefetch on quick day pills and prev/next day arrows
    var dayHoverTimer = null;
    function resolvePrefetchTarget(el) {
      if (!el) return '';
      var pill = el.closest ? el.closest('.tl-day-pill[data-date]') : null;
      if (pill) return pill.getAttribute('data-date') || '';
      var navBtn = el.closest ? el.closest('[data-action="prev-day"], [data-action="next-day"]') : null;
      if (navBtn && !navBtn.disabled) {
        return getAdjacentDate(navBtn.getAttribute('data-action') === 'prev-day' ? 1 : -1);
      }
      return '';
    }
    on(root, 'mouseover', function(e) {
      var miniBar = e.target && e.target.closest ? e.target.closest('.tl-mini-bar[data-bar-heat]') : null;
      if (miniBar) {
        showMiniBarTooltip(miniBar);
        return;
      }
      var mDayBar = e.target && e.target.closest ? e.target.closest('.tl-mini-bar[data-mday-date]') : null;
      if (mDayBar) {
        var mdDate = mDayBar.getAttribute('data-mday-date');
        var mdHeat = mDayBar.getAttribute('data-mday-heat') || '';
        var mdHrs = mDayBar.getAttribute('data-mday-hours') || '0';
        var mdTop = mDayBar.getAttribute('data-mday-top') || '';
        if (isDesktop() && mdDate) {
          closePopovers();
          var rRect = mDayBar.getBoundingClientRect();
          var pr = ensurePortal();
          var tipEl = document.createElement('div');
          tipEl.className = 'tl-hour-tooltip';
          tipEl.innerHTML =
            '<div class="tl-hour-tooltip__top">' + esc(mdDate) + ' \u00b7 \u5cf0\u503c ' + esc(mdHeat) + ' \u00b7 ' + esc(mdHrs) + ' \u65f6\u6bb5</div>' +
            (mdTop ? '<div class="tl-hour-tooltip__sub">#1 ' + esc(mdTop) + '</div>' : '');
          tipEl.style.top = Math.max(12, rRect.top - 54) + 'px';
          tipEl.style.left = Math.max(12, Math.min(window.innerWidth - 284, rRect.left - 80)) + 'px';
          pr.appendChild(tipEl);
          clearTimeout(dayHoverTimer);
          dayHoverTimer = setTimeout(function() { prefetchDay(mdDate); }, 80);
        }
        return;
      }
      var mTopic = e.target && e.target.closest ? e.target.closest('[data-month-jump-date]') : null;
      if (mTopic) {
        var mtDate = mTopic.getAttribute('data-month-jump-date');
        if (mtDate) {
          clearTimeout(dayHoverTimer);
          dayHoverTimer = setTimeout(function() { prefetchDay(mtDate); }, 80);
        }
        return;
      }
      var targetDate = resolvePrefetchTarget(e.target);
      if (!targetDate) return;
      clearTimeout(dayHoverTimer);
      dayHoverTimer = setTimeout(function() { prefetchDay(targetDate); }, 80);
    });
    on(root, 'mouseout', function(e) {
      if (e.target && e.target.closest && e.target.closest('.tl-mini-bar[data-bar-heat], .tl-mini-bar[data-mday-date]')) {
        closePopovers();
      }
      if (resolvePrefetchTarget(e.target)) clearTimeout(dayHoverTimer);
    });
    on(root, 'pointerdown', function(e) {
      var targetDate = resolvePrefetchTarget(e.target);
      if (targetDate) prefetchDay(targetDate);
    });

    // Delegated click handler inside workspace
    on(root, 'click', function(e) {
      closePopovers();

      var filterBtn = e.target.closest('[data-filter]');
      if (filterBtn && root.contains(filterBtn)) {
        var f = filterBtn.getAttribute('data-filter');
        appState.filter = (appState.filter === f && f !== 'all') ? 'all' : f;
        renderCurrent();
        return;
      }

      var actionEl = e.target.closest('[data-action]');
      if (!actionEl || !root.contains(actionEl)) {
        // Clicking anywhere on a row's non-link area directly opens the Topic Trajectory Drawer
        if (!e.target.closest('a, button, input, select, .tl-row__actions')) {
          var rowEl = e.target.closest('.tl-row[data-row-title]');
          if (rowEl && root.contains(rowEl)) {
            openTrajectoryDrawer(rowEl.getAttribute('data-row-title'));
          }
        }
        return;
      }
      var action = actionEl.getAttribute('data-action');

      if (action === 'pick-day') {
        if (appState.view === 'monthly') appState.view = 'hourly';
        selectDate(actionEl.getAttribute('data-date'));
      } else if (action === 'prev-day') {
        stepDay(1);
      } else if (action === 'next-day') {
        stepDay(-1);
      } else if (action === 'toggle-play') {
        togglePlayback();
      } else if (action === 'cycle-play-speed') {
        cyclePlaySpeed();
      } else if (action === 'pick-hour') {
        if (hourStrip && hourStrip.getAttribute('data-dragged') === '1') return;
        stopPlayback();
        appState.currentHour = actionEl.getAttribute('data-hour');
        renderCurrent();
        if (typeof actionEl.scrollIntoView === 'function') {
          try { actionEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' }); } catch (err) {}
        }
      } else if (action === 'jump-hour-from-digest') {
        stopPlayback();
        appState.view = 'hourly';
        appState.currentHour = actionEl.getAttribute('data-hour');
        renderCurrent();
      } else if (action === 'monthly-step') {
        var monthsList = (appState.index && appState.index.months) ? appState.index.months : [];
        var curMIdx = monthsList.indexOf(appState.monthlyKey);
        var nextMIdx = curMIdx + Number(actionEl.getAttribute('data-delta') || 0);
        if (monthsList[nextMIdx]) {
          appState.monthlyKey = monthsList[nextMIdx];
          appState.monthlyCategory = '';
          renderCurrent();
        }
      } else if (action === 'monthly-set') {
        var setM = actionEl.getAttribute('data-month');
        if (setM) {
          appState.monthlyKey = setM;
          appState.monthlyCategory = '';
          renderCurrent();
        }
      } else if (action === 'monthly-pick-cat') {
        var mCat = actionEl.getAttribute('data-mcat') || '';
        appState.monthlyCategory = appState.monthlyCategory === mCat ? '' : mCat;
        renderCurrent();
      } else if (action === 'open-weekly-topic') {
        var wTitle = actionEl.getAttribute('data-title') || '';
        var wDate = actionEl.getAttribute('data-peak-date') || '';
        var wHour = actionEl.getAttribute('data-peak-hour') || '';
        var curDayObj = appState.dayCache[appState.currentDate];
        var inCurrentDay = false;
        if (curDayObj && curDayObj.hours) {
          for (var wi = 0; wi < curDayObj.hours.length; wi++) {
            if (curDayObj.hours[wi].e.some(function(row) { return row[0] === wTitle; })) {
              inCurrentDay = true;
              break;
            }
          }
        }
        if (inCurrentDay) {
          openTrajectoryDrawer(wTitle);
        } else if (wDate) {
          appState.view = 'hourly';
          appState.flashTitle = wTitle;
          selectDate(wDate, wHour);
        }
      } else if (action === 'jump-history-day') {
        var hDate = actionEl.getAttribute('data-date') || '';
        if (hDate) {
          appState.view = 'hourly';
          selectDate(hDate);
        }
      } else if (action === 'jump-day-from-monthly') {
        var jDay = actionEl.getAttribute('data-mday-date');
        if (jDay) {
          appState.view = 'hourly';
          selectDate(jDay);
        }
      } else if (action === 'jump-topic-from-monthly') {
        var mDate = actionEl.getAttribute('data-month-jump-date');
        var mHour = actionEl.getAttribute('data-month-jump-hour') || '';
        var mTitle = actionEl.getAttribute('data-title') || '';
        if (mDate) {
          appState.view = 'hourly';
          appState.flashTitle = mTitle;
          selectDate(mDate, mHour);
        }
      } else if (action === 'prev-hour') {
        stepHour(1);
      } else if (action === 'next-hour') {
        stepHour(-1);
      } else if (action === 'scroll-hours-left' && hourStrip) {
        hourStrip.scrollBy({ left: -260, behavior: 'smooth' });
      } else if (action === 'scroll-hours-right' && hourStrip) {
        hourStrip.scrollBy({ left: 260, behavior: 'smooth' });
      } else if (action === 'set-view') {
        var v = actionEl.getAttribute('data-view');
        if (v === 'compare' && !isDesktop()) return;
        stopPlayback();
        appState.view = v;
        renderCurrent();
      } else if (action === 'open-calendar') {
        stopPlayback();
        openCalendarModal();
      } else if (action === 'open-archive-search') {
        stopPlayback();
        openArchiveSearchModal();
      } else if (action === 'open-prefs') {
        openPrefsModal();
      } else if (action === 'open-shortcuts') {
        openShortcutsModal();
      } else if (action === 'toggle-export') {
        e.stopPropagation();
        openExportPopover(actionEl);
      } else if (action === 'open-trajectory') {
        openTrajectoryDrawer(actionEl.getAttribute('data-title'));
      } else if (action === 'copy-title') {
        copyText(actionEl.getAttribute('data-title'), '\u5df2\u590d\u5236\u8bdd\u9898\u6807\u9898');
      } else if (action === 'open-ext-search') {
        e.stopPropagation();
        openExtSearchPopover(actionEl, actionEl.getAttribute('data-title'));
      } else if (action === 'pick-cat') {
        var c = actionEl.getAttribute('data-cat');
        appState.category = appState.category === c ? '' : c;
        renderCurrent();
      } else if (action === 'toggle-ads') {
        appState.hideAds = !appState.hideAds;
        appState.prefs.hideAds = appState.hideAds;
        savePrefs();
        renderCurrent();
      } else if (action === 'toggle-density') {
        appState.prefs.density = appState.prefs.density === 'compact' ? 'comfortable' : 'compact';
        savePrefs();
        applyDensity();
        renderHeaderControls(appState.dayCache[appState.currentDate], computeHourSnapshot(appState.dayCache[appState.currentDate], appState.currentHour));
        showToast(appState.prefs.density === 'compact' ? '\u5df2\u5207\u6362\u4e3a\u7d27\u51d1\u884c\u8ddd' : '\u5df2\u5207\u6362\u4e3a\u8212\u9002\u884c\u8ddd');
      } else if (action === 'toggle-muted-temp') {
        appState.showMutedTemporarily = !appState.showMutedTemporarily;
        renderCurrent();
      } else if (action === 'reset-filters') {
        appState.filter = 'all';
        appState.category = '';
        appState.search = '';
        appState.hideAds = false;
        renderCurrent();
      } else if (action === 'focus-search') {
        var inp = root.querySelector('[data-role="local-search"]');
        if (inp) {
          window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
          setTimeout(function() { inp.focus(); inp.select(); }, 220);
        }
      } else if (action === 'jump-latest') {
        var latest = appState.index && appState.index.days[0] ? appState.index.days[0].d : '';
        if (latest) {
          appState.view = 'hourly';
          selectDate(latest).then(function() {
            window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
          });
        }
      } else if (action === 'cmp-preset-yesterday') {
        var days = appState.index ? appState.index.days : [];
        var idx = days.findIndex(function(d) { return d.d === appState.currentDate; });
        if (idx >= 0 && days[idx + 1]) {
          appState.compareRightDate = days[idx + 1].d;
          appState.compareRightHour = appState.currentHour;
          renderCurrent();
        }
      } else if (action === 'cmp-swap') {
        var tmpD = appState.currentDate, tmpH = appState.currentHour;
        var nextD = appState.compareRightDate, nextH = appState.compareRightHour;
        appState.compareRightDate = tmpD;
        appState.compareRightHour = tmpH;
        selectDate(nextD, nextH);
      }
    });

    // Local search input & sort & compare selectors
    on(root, 'input', function(e) {
      if (e.target && e.target.matches('[data-role="local-search"]')) {
        appState.search = e.target.value || '';
        renderCurrent();
      }
    });

    on(root, 'change', function(e) {
      var t = e.target;
      if (!t) return;
      if (t.matches('[data-role="sort-select"]')) {
        appState.sort = t.value;
        appState.prefs.sort = t.value;
        savePrefs();
        renderCurrent();
      } else if (t.matches('[data-action="cmp-left-date"]')) {
        selectDate(t.value);
      } else if (t.matches('[data-action="cmp-left-hour"]')) {
        appState.currentHour = t.value;
        renderCurrent();
      } else if (t.matches('[data-action="cmp-right-date"]')) {
        appState.compareRightDate = t.value;
        appState.compareRightHour = '';
        renderCurrent();
      } else if (t.matches('[data-action="monthly-pick"]')) {
        appState.monthlyKey = t.value;
        appState.monthlyCategory = '';
        renderCurrent();
      } else if (t.matches('[data-action="cmp-right-hour"]')) {
        appState.compareRightHour = t.value;
        renderCurrent();
      }
    });

    // Mobile horizontal swipe on workspace body to step between hours
    var bodyEl = root.querySelector('[data-role="workspace-body"]');
    if (bodyEl) {
      var swipe = null;
      on(bodyEl, 'touchstart', function(e) {
        if (isDesktop() || appState.view !== 'hourly' || appState.activeOverlay) return;
        if (!e.touches || e.touches.length !== 1) return;
        if (e.target && e.target.closest && e.target.closest('.tl-hour-strip, .tl-quick-days, input, select')) return;
        swipe = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
      }, { passive: true });
      on(bodyEl, 'touchend', function(e) {
        if (!swipe || !e.changedTouches || !e.changedTouches.length) return;
        var dx = e.changedTouches[0].clientX - swipe.x;
        var dy = e.changedTouches[0].clientY - swipe.y;
        var dt = Date.now() - swipe.t;
        swipe = null;
        if (dt < 600 && Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          stepHour(dx < 0 ? 1 : -1, true);
        }
      }, { passive: true });
    }

    // Global click outside closes popovers
    on(document, 'click', function(e) {
      if (!e.target.closest('.tl-popover')) closePopovers();
    });

    // Keyboard shortcuts
    on(document, 'keydown', function(e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        openArchiveSearchModal();
        return;
      }
      if (e.key === 'Escape') {
        if (appState.activeOverlay) {
          closeOverlay();
          return;
        }
        closePopovers();
        return;
      }
      if (appState.activeOverlay) return;
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.key === '/') {
        e.preventDefault();
        var sInp = root.querySelector('[data-role="local-search"]');
        if (sInp) { sInp.focus(); sInp.select(); }
      } else if (e.key === ' ' && tag !== 'BUTTON' && tag !== 'A' && appState.view === 'hourly') {
        e.preventDefault();
        togglePlayback();
      } else if (e.key === 'd' || e.key === 'D') {
        appState.prefs.density = appState.prefs.density === 'compact' ? 'comfortable' : 'compact';
        savePrefs();
        applyDensity();
        renderHeaderControls(appState.dayCache[appState.currentDate], computeHourSnapshot(appState.dayCache[appState.currentDate], appState.currentHour));
        showToast(appState.prefs.density === 'compact' ? '\u5df2\u5207\u6362\u4e3a\u7d27\u51d1\u884c\u8ddd' : '\u5df2\u5207\u6362\u4e3a\u8212\u9002\u884c\u8ddd');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepHour(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepHour(1);
      } else if (e.key === '[') {
        stepDay(1);
      } else if (e.key === ']') {
        stepDay(-1);
      } else if (e.key === '1') {
        appState.view = 'hourly';
        renderCurrent();
      } else if (e.key === '2') {
        appState.view = 'digest';
        renderCurrent();
      } else if (e.key === '3' && isDesktop()) {
        appState.view = 'compare';
        renderCurrent();
      } else if (e.key === '4') {
        appState.view = 'monthly';
        renderCurrent();
      } else if (e.key === '?') {
        openShortcutsModal();
      }
    });
  }

  function init() {
    var root = document.querySelector('.toplist-app');
    if (!root) {
      cleanup();
      return;
    }
    if (root.getAttribute('data-tl-init') === '1') return;

    cleanup();
    root.setAttribute('data-tl-init', '1');
    appState.root = root;
    appState.prefs = loadPrefs();
    lifecycle.abortController = typeof AbortController === 'function' ? new AbortController() : null;
    document.body.classList.add('toplist-page-active');

    var bootScript = document.getElementById('toplist-boot-data');
    var boot = null;
    if (bootScript) {
      try { boot = JSON.parse(bootScript.textContent || '{}'); } catch (err) { boot = null; }
    }

    if (!boot || !boot.index) {
      return;
    }

    appState.dayDataBase = boot.dayDataBase || root.getAttribute('data-day-base') || '/toplist/day-data/';
    appState.searchBase = boot.searchBase || root.getAttribute('data-search-base') || '/toplist/search/';
    appState.indexUrl = boot.indexUrl || root.getAttribute('data-index-url') || '/toplist/index.json';
    appState.recentBundleUrl = boot.recentBundleUrl || '/toplist/recent-7d.json';
    appState.recentBundleLoaded = false;
    appState.index = boot.index;
    appState.indexByDate = {};
    if (boot.index && Array.isArray(boot.index.days)) {
      for (var dIdx = 0; dIdx < boot.index.days.length; dIdx++) {
        appState.indexByDate[boot.index.days[dIdx].d] = boot.index.days[dIdx];
      }
    }

    if (boot.initialDay && boot.initialDay.d) {
      appState.dayCache[boot.initialDay.d] = normalizeDayPayload(boot.initialDay);
    }

    applyDensity();
    bindEvents(root);

    var route = parseInitialRoute(boot);
    if (appState.dayCache[route.targetDate]) {
      appState.currentDate = route.targetDate;
      var dayObj = appState.dayCache[route.targetDate];
      appState.currentHour = route.targetHour && dayObj.hours.some(function(h) { return h.h === route.targetHour; })
        ? route.targetHour
        : dayObj.hours[0].h;
      renderCurrent();
      scheduleIdlePrefetch();
    } else {
      selectDate(route.targetDate, route.targetHour).then(scheduleIdlePrefetch);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  if (!lifecycle.pageLoadedBound) {
    lifecycle.pageLoadedBound = true;
    document.addEventListener('site:page-loaded', init);
  }
})();
