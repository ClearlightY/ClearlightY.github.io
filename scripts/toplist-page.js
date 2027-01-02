const fs = require('fs');
const path = require('path');
const { classifyTopicCategory } = require('../tools/toplist-category-classifier');

const DEFAULT_SOURCE_DIR = path.join('source', 'toplist', 'data');
const DEFAULT_DESCRIPTION = '\u6309\u65e5\u671f\u4e0e\u5c0f\u65f6\u5f52\u6863\u7684\u5fae\u535a\u70ed\u641c\u699c TOP50\uff0c\u652f\u6301\u8de8\u65e5\u8d8b\u52bf\u5bf9\u6bd4\u3001\u8bdd\u9898\u751f\u547d\u5468\u671f\u66f2\u7ebf\u3001\u5f53\u65e5\u7cbe\u534e\u603b\u89c8\u4e0e\u5168\u7ad9\u5386\u53f2\u70ed\u641c\u68c0\u7d22\u3002';
const DAY_DATA_DIR = 'toplist/day-data';
const SEARCH_INDEX_DIR = 'toplist/search';
const INDEX_ROUTE = 'toplist/index.json';
const RECENT_BUNDLE_ROUTE = 'toplist/recent-7d.json';
const MANIFEST_ROUTE = 'toplist/manifest.webmanifest';
const SW_ROUTE = 'toplist/sw.js';
const RECENT_BUNDLE_DAYS = 7;
const MAX_BASELINE_GAP_HOURS = 4;

let cachedToplistBuild = null;

function resolveSourceDir(hexo, sourceDir) {
  const dir = String(sourceDir || '').trim();
  if (!dir) {
    const primary = path.join(hexo.base_dir, DEFAULT_SOURCE_DIR);
    if (fs.existsSync(primary)) return primary;
    const alt = path.join(hexo.base_dir, 'data', 'toplist');
    if (fs.existsSync(alt)) return alt;
    return primary;
  }
  if (path.isAbsolute(dir)) return dir;
  return path.join(hexo.base_dir, dir);
}

function normalizeSlash(p) {
  return String(p || '').replace(/\\/g, '/');
}

function extractDateHourFromFilename(filePath) {
  const base = path.basename(filePath);
  const m = base.match(/(\d{4})(\d{2})(\d{2})_(\d{2})/);
  if (!m) return { date: null, hour: null };
  return { date: `${m[1]}-${m[2]}-${m[3]}`, hour: m[4] };
}

function toUtcHourIndex(dateStr, hourStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m || !/^\d{2}$/.test(String(hourStr || ''))) return null;
  const hour = Number(hourStr);
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour) / 3600000);
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function toIdPart(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildStandardWeiboUrl(title) {
  return `https://s.weibo.com/weibo?q=%23${encodeURIComponent(String(title || '').trim())}%23`;
}

function parseHeatNumber(raw) {
  const cleaned = String(raw || '').replace(/,/g, '').trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function formatHeat(heat) {
  const n = Number(heat);
  if (!Number.isFinite(n) || n <= 0) return '';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function parseHotMd(mdText) {
  const reUpdated = /(updated|\u66f4\u65b0\u65f6\u95f4)/i;
  const lines = String(mdText || '').split(/\r?\n/);
  const titleLine = lines.find(line => /^#\s+/.test(line)) || '';
  const title = titleLine.replace(/^#\s+/, '').trim() || '\u70ed\u641c';
  const updatedLine = lines.find(line => /\*\*.*\*\*:\s*/.test(line) && reUpdated.test(line)) || '';
  const updatedAt = updatedLine.replace(/.*\*\*.*\*\*:\s*/, '').trim();

  const idx = lines.indexOf(titleLine);
  const bodyLines = idx >= 0 ? lines.slice(idx + 1) : lines.slice();
  const pinned = [];
  const entries = [];

  for (const rawLine of bodyLines) {
    const pinnedMatch = rawLine.match(/^\s*>\s*(?:\u7f6e\u9876|PINNED)\s*[:\uff1a]\s*\[(.+?)\]\((.+?)\)/i);
    if (pinnedMatch) {
      pinned.push({
        title: pinnedMatch[1].trim(),
        url: pinnedMatch[2].trim()
      });
      continue;
    }

    const match = rawLine.match(/^\s*(\d+)\.\s+\[(.+?)\]\((.+?)\)\s*(?:\(([\d,.]+)\))?(?:\s*<!--\s*(\{.+?\})\s*-->)?\s*$/);
    if (!match) continue;

    let meta = null;
    if (match[5]) {
      try {
        meta = JSON.parse(match[5]);
      } catch (err) {
        meta = null;
      }
    }

    const entryTitle = match[2].trim();
    const isAd = !!(meta && meta.a);
    const officialCat = meta && meta.c ? String(meta.c).trim() : '';
    const cat = officialCat || (isAd ? '' : classifyTopicCategory(entryTitle));

    entries.push({
      rank: Number(match[1]),
      title: entryTitle,
      url: match[3].trim(),
      heat: parseHeatNumber(match[4]),
      label: meta && meta.l ? String(meta.l).trim() : '',
      cat,
      isAd
    });
  }

  return {
    title,
    updatedAt,
    pinned,
    entries
  };
}

function compactEntryTuple(entry) {
  const title = entry.title || '';
  const heat = entry.heat || 0;
  const label = entry.label || '';
  const cat = entry.cat || '';
  const isAd = entry.isAd ? 1 : 0;
  const stdUrl = buildStandardWeiboUrl(title);
  const customUrl = entry.url && entry.url !== stdUrl ? entry.url : '';

  const tuple = [title, heat];
  if (label || cat || isAd || customUrl) tuple.push(label);
  if (cat || isAd || customUrl) tuple.push(cat);
  if (isAd || customUrl) tuple.push(isAd);
  if (customUrl) tuple.push(customUrl);
  return tuple;
}

function loadHotFiles(sourceDir) {
  if (!sourceDir || !fs.existsSync(sourceDir)) return [];

  const files = [];
  const pendingDirs = [sourceDir];
  const isHotFile = name =>
    /^WB_Top_\d{8}_\d{2}\.md$/i.test(name) ||
    /^Top_\d{8}\.md$/i.test(name) ||
    /^WB_Hot_\d{8}_\d{2}\.md$/i.test(name) ||
    /^Hot_\d{8}\.md$/i.test(name);

  while (pendingDirs.length) {
    const currentDir = pendingDirs.pop();
    for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
      const entryPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        pendingDirs.push(entryPath);
      } else if (entry.isFile() && isHotFile(entry.name)) {
        files.push(entryPath);
      }
    }
  }

  return files
    .map(filePath => {
      const { date, hour } = extractDateHourFromFilename(filePath);
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = parseHotMd(raw);
      return {
        date: date || '',
        hour: hour || '',
        path: filePath,
        title: parsed.title,
        updatedAt: parsed.updatedAt,
        pinned: parsed.pinned,
        entries: parsed.entries
      };
    })
    .filter(item => item.date && item.entries.length)
    .sort((a, b) => {
      const dateDiff = (b.date || '').localeCompare(a.date || '');
      if (dateDiff !== 0) return dateDiff;
      return (b.hour || '').localeCompare(a.hour || '');
    });
}

function groupByDate(items) {
  const groups = {};
  for (const item of items) {
    const key = item.date;
    (groups[key] = groups[key] || []).push(item);
  }
  return Object.keys(groups)
    .sort((a, b) => b.localeCompare(a))
    .map(dateKey => ({
      dateKey,
      dayItems: groups[dateKey].sort((a, b) => (b.hour || '').localeCompare(a.hour || ''))
    }));
}

function buildCompactDayPayload(dateKey, dayItems, prevDayLastItem) {
  let prev = null;
  if (prevDayLastItem && dayItems.length) {
    const earliestToday = dayItems[dayItems.length - 1];
    const currIdx = toUtcHourIndex(earliestToday.date, earliestToday.hour);
    const prevIdx = toUtcHourIndex(prevDayLastItem.date, prevDayLastItem.hour);
    const gap = currIdx !== null && prevIdx !== null ? currIdx - prevIdx : null;
    if (gap !== null && gap > 0 && gap <= MAX_BASELINE_GAP_HOURS) {
      prev = {
        d: prevDayLastItem.date,
        h: prevDayLastItem.hour ? `${prevDayLastItem.hour}:00` : '--',
        e: prevDayLastItem.entries.map(compactEntryTuple)
      };
    }
  }

  const hours = dayItems.map(item => {
    const obj = {
      h: item.hour ? `${item.hour}:00` : '--',
      t: item.updatedAt || '',
      e: item.entries.map(compactEntryTuple)
    };
    if (item.pinned && item.pinned.length) {
      obj.g = item.pinned.map(p => [p.title, p.url]);
    }
    return obj;
  });

  return {
    v: 2,
    d: dateKey,
    u: dayItems[0] && dayItems[0].updatedAt ? dayItems[0].updatedAt : '',
    prev,
    hours
  };
}

function buildMonthlySearchIndices(items) {
  const monthMaps = new Map();

  for (const item of items) {
    const monthKey = item.date.slice(0, 7);
    const dayNum = item.date.slice(8, 10);
    const hourStr = item.hour || '00';
    let topicMap = monthMaps.get(monthKey);
    if (!topicMap) {
      topicMap = new Map();
      monthMaps.set(monthKey, topicMap);
    }

    for (let i = 0; i < item.entries.length; i++) {
      const e = item.entries[i];
      const rank = e.rank || (i + 1);
      const heat = e.heat || 0;
      const key = e.title;
      const primaryCat = e.cat ? String(e.cat).split(/[,，、\/]+/)[0].trim() : '';
      let rec = topicMap.get(key);
      if (!rec) {
        rec = {
          title: e.title,
          bestRank: rank,
          maxHeat: heat,
          hoursCount: 1,
          firstDay: dayNum,
          lastDay: dayNum,
          peakDay: dayNum,
          peakHour: hourStr,
          cat: primaryCat
        };
        topicMap.set(key, rec);
      } else {
        rec.hoursCount += 1;
        if (!rec.cat && primaryCat) rec.cat = primaryCat;
        if (dayNum < rec.firstDay) rec.firstDay = dayNum;
        if (dayNum > rec.lastDay) rec.lastDay = dayNum;
        if (rank < rec.bestRank || (rank === rec.bestRank && heat > rec.maxHeat)) {
          rec.bestRank = rank;
          rec.peakDay = dayNum;
          rec.peakHour = hourStr;
        }
        if (heat > rec.maxHeat) {
          rec.maxHeat = heat;
        }
      }
    }
  }

  const months = Array.from(monthMaps.keys()).sort((a, b) => b.localeCompare(a));
  return months.map(monthKey => {
    const rawValues = Array.from(monthMaps.get(monthKey).values());
    const catCountMap = new Map();
    for (const r of rawValues) {
      if (r.cat) catCountMap.set(r.cat, (catCountMap.get(r.cat) || 0) + 1);
    }
    const sortedCats = Array.from(catCountMap.entries()).sort((a, b) => b[1] - a[1]);
    const cats = sortedCats.map(pair => pair[0]);
    const catCounts = sortedCats.map(pair => pair[1]);
    const catIdxMap = new Map();
    cats.forEach((c, idx) => catIdxMap.set(c, idx));

    const records = rawValues
      .sort((a, b) => {
        if (b.maxHeat !== a.maxHeat) return b.maxHeat - a.maxHeat;
        if (a.bestRank !== b.bestRank) return a.bestRank - b.bestRank;
        return b.hoursCount - a.hoursCount;
      })
      .map(r => {
        const tuple = [
          r.title,
          r.bestRank,
          r.maxHeat,
          r.hoursCount,
          r.firstDay,
          r.lastDay,
          r.peakDay,
          r.peakHour
        ];
        if (r.cat && catIdxMap.has(r.cat)) {
          tuple.push(catIdxMap.get(r.cat));
        }
        return tuple;
      });

    return {
      monthKey,
      routePath: `${SEARCH_INDEX_DIR}/${monthKey}.json`,
      payload: {
        v: 3,
        m: monthKey,
        cats,
        catCounts,
        t: records
      }
    };
  });
}

function dayDataRoute(dayId) {
  return `${DAY_DATA_DIR}/${dayId}.json`;
}

function buildToplistData(hexo) {
  if (cachedToplistBuild) {
    return cachedToplistBuild;
  }
  const cfg = (hexo.config && hexo.config.toplist_page) || {};
  const sourceDir = resolveSourceDir(hexo, cfg.source_dir);
  const items = loadHotFiles(sourceDir);
  const grouped = groupByDate(items);

  const days = grouped.map(({ dateKey, dayItems }, index) => {
    const dayId = `toplist-day-${toIdPart(dateKey) || `d${index}`}`;
    const prevDayGroup = grouped[index + 1];
    const prevDayLastItem = prevDayGroup && prevDayGroup.dayItems.length
      ? prevDayGroup.dayItems[0]
      : null;

    const compactPayload = buildCompactDayPayload(dateKey, dayItems, prevDayLastItem);

    let maxHeat = 0;
    let topTitle = '';
    for (const hourItem of dayItems) {
      if (hourItem.entries.length) {
        const first = hourItem.entries[0];
        if (!topTitle) topTitle = first.title;
        for (const e of hourItem.entries) {
          if (e.heat > maxHeat) {
            maxHeat = e.heat;
            topTitle = e.title;
          }
        }
      }
    }

    const latestUpdatedAt = dayItems[0] && dayItems[0].updatedAt ? dayItems[0].updatedAt : '';
    const latestHour = dayItems[0] && dayItems[0].hour ? `${dayItems[0].hour}:00` : '--';

    return {
      dateKey,
      dayId,
      latestUpdatedAt,
      latestHour,
      hourCount: dayItems.length,
      maxHeat,
      topTitle,
      routePath: dayDataRoute(dayId),
      compactPayload,
      rawDayItems: dayItems
    };
  });

  const monthlySearch = buildMonthlySearchIndices(items);

  // Aggregate recent 7 days' longest-staying topics for instant sidebar insight
  const weeklyMap = new Map();
  for (const day of days.slice(0, 7)) {
    for (const hourItem of day.rawDayItems) {
      const hr = hourItem.hour ? `${hourItem.hour}:00` : '';
      for (let idx = 0; idx < hourItem.entries.length; idx++) {
        const e = hourItem.entries[idx];
        const rank = e.rank || (idx + 1);
        const heat = e.heat || 0;
        const pCat = e.cat ? String(e.cat).split(/[,，、\/]+/)[0].trim() : '';
        let rec = weeklyMap.get(e.title);
        if (!rec) {
          rec = {
            title: e.title,
            hoursCount: 1,
            daysSet: new Set([day.dateKey]),
            bestRank: rank,
            maxHeat: heat,
            peakDate: day.dateKey,
            peakHour: hr,
            cat: pCat
          };
          weeklyMap.set(e.title, rec);
        } else {
          rec.hoursCount += 1;
          rec.daysSet.add(day.dateKey);
          if (!rec.cat && pCat) rec.cat = pCat;
          if (rank < rec.bestRank || (rank === rec.bestRank && heat > rec.maxHeat)) {
            rec.bestRank = rank;
            rec.peakDate = day.dateKey;
            rec.peakHour = hr;
          }
          if (heat > rec.maxHeat) rec.maxHeat = heat;
        }
      }
    }
  }
  const weeklyTop = Array.from(weeklyMap.values())
    .sort((a, b) =>
      b.hoursCount - a.hoursCount ||
      b.daysSet.size - a.daysSet.size ||
      a.bestRank - b.bestRank ||
      b.maxHeat - a.maxHeat
    )
    .slice(0, 5)
    .map(r => [r.title, r.hoursCount, r.daysSet.size, r.bestRank, r.peakDate, r.peakHour, r.cat || '']);

  const indexPayload = {
    v: 3,
    generatedAt: items[0] && items[0].updatedAt ? items[0].updatedAt : '',
    totalDays: days.length,
    totalHours: items.length,
    months: monthlySearch.map(m => m.monthKey),
    weeklyTop,
    days: days.map(d => ({
      d: d.dateKey,
      c: d.hourCount,
      u: d.latestHour,
      m: d.maxHeat,
      top: d.topTitle
    }))
  };

  cachedToplistBuild = { cfg, items, days, monthlySearch, indexPayload, sourceDir };
  return cachedToplistBuild;
}

function rootPath(hexo, routePath) {
  const root = (hexo.config && hexo.config.root) || '/';
  return `${String(root).replace(/\/?$/, '/')}${String(routePath || '').replace(/^\/+/, '')}`;
}

function computeSsrLatestHour(dayCompact) {
  if (!dayCompact || !dayCompact.hours || !dayCompact.hours.length) return null;
  const curr = dayCompact.hours[0];
  let prev = dayCompact.hours[1] || null;
  let prevDate = dayCompact.d;
  if (!prev && dayCompact.prev) {
    prev = dayCompact.prev;
    prevDate = dayCompact.prev.d;
  }

  let hasBaseline = false;
  let gapHours = null;
  let compareFrom = '';
  let crossDay = false;
  const prevRankMap = new Map();
  const prevHeatMap = new Map();

  if (prev) {
    const cIdx = toUtcHourIndex(dayCompact.d, curr.h.slice(0, 2));
    const pIdx = toUtcHourIndex(prevDate, prev.h.slice(0, 2));
    gapHours = cIdx !== null && pIdx !== null ? cIdx - pIdx : null;
    if (gapHours !== null && gapHours > 0 && gapHours <= MAX_BASELINE_GAP_HOURS) {
      hasBaseline = true;
      crossDay = prevDate !== dayCompact.d;
      compareFrom = crossDay ? `${prevDate.slice(5)} ${prev.h}` : prev.h;
      for (let i = 0; i < prev.e.length; i++) {
        const title = prev.e[i][0];
        if (!prevRankMap.has(title)) {
          prevRankMap.set(title, i + 1);
          prevHeatMap.set(title, prev.e[i][1] || 0);
        }
      }
    }
  }

  let maxHeat = 1;
  for (const row of curr.e) {
    if ((row[1] || 0) > maxHeat) maxHeat = row[1];
  }

  const stats = { new: 0, up: 0, down: 0, same: 0, dropped: 0, adCount: 0 };
  const categories = {};
  const currentTitles = new Set();
  const entries = curr.e.map((row, idx) => {
    const rank = idx + 1;
    const title = row[0];
    const heat = row[1] || 0;
    const label = row[2] || '';
    const cat = row[3] || '';
    const cats = cat ? String(cat).split(/[,，、\/]+/).map(s => s.trim()).filter(Boolean) : [];
    const isAd = !!row[4];
    const url = row[5] || buildStandardWeiboUrl(title);
    currentTitles.add(title);
    if (isAd) stats.adCount += 1;
    for (const c of cats) {
      categories[c] = (categories[c] || 0) + 1;
    }

    let direction = 'none';
    let shortLabel = '';
    let emphasis = 'default';
    if (hasBaseline) {
      const prevRank = prevRankMap.get(title);
      if (!prevRank) {
        direction = 'new';
        shortLabel = 'NEW';
        emphasis = 'new';
        stats.new += 1;
      } else {
        const delta = prevRank - rank;
        if (delta > 0) {
          direction = 'up';
          shortLabel = `\u25b2 +${delta}`;
          emphasis = delta >= 5 ? 'rise' : 'default';
          stats.up += 1;
        } else if (delta < 0) {
          direction = 'down';
          shortLabel = `\u25bc ${delta}`;
          stats.down += 1;
        } else {
          direction = 'same';
          shortLabel = '\u2014';
          stats.same += 1;
        }
      }
    }

    const ratio = heat > 0 ? Math.min(100, Math.max(4, Math.round(Math.pow(heat / maxHeat, 0.72) * 100))) : 0;
    return { rank, title, heat, label, cat, cats, isAd, url, direction, shortLabel, emphasis, ratio };
  });

  if (hasBaseline && prev) {
    for (const row of prev.e) {
      if (!currentTitles.has(row[0])) stats.dropped += 1;
    }
  }

  return { curr, hasBaseline, gapHours, compareFrom, crossDay, stats, categories, pinned: curr.p || [], entries };
}

function renderSsrList(ssr) {
  if (!ssr || !ssr.entries.length) return '';

  const pinnedHtml = ssr.pinned && ssr.pinned.length
    ? ssr.pinned.map(p => `<div class="tl-pinned-bar"><span class="tl-pinned-tag">\u7f6e\u9876</span><a target="_blank" rel="noopener" href="${escapeHtml(p[1] || buildStandardWeiboUrl(p[0]))}">${escapeHtml(p[0])}</a></div>`).join('')
    : '';

  const catKeys = Object.keys(ssr.categories || {});
  let catBarHtml = '';
  if (catKeys.length || (ssr.stats && ssr.stats.adCount > 0)) {
    const catBtns = catKeys.sort((a, b) => ssr.categories[b] - ssr.categories[a]).slice(0, 8).map(cat =>
      `<button type="button" class="tl-pill" data-action="pick-cat" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)} <span class="tl-pill__n">${ssr.categories[cat]}</span></button>`
    ).join('');
    const adBtn = ssr.stats && ssr.stats.adCount > 0
      ? `<button type="button" class="tl-pill" data-action="toggle-ads">\u8fc7\u6ee4\u5e7f\u544a (${ssr.stats.adCount})</button>`
      : '';
    catBarHtml = `<div class="tl-cat-bar">${catBtns}${adBtn}</div>`;
  }

  const itemsHtml = ssr.entries.map(e => {
    const trendHtml = e.direction !== 'none'
      ? `<span class="tl-trend tl-trend--${e.direction}">${escapeHtml(e.shortLabel)}</span>`
      : '<span class="tl-trend tl-trend--empty" aria-hidden="true"></span>';
    const heatHtml = e.heat
      ? `<span class="tl-heat-cell" title="\u70ed\u5ea6 ${escapeHtml(formatHeat(e.heat))}"><span class="tl-heat-val">${escapeHtml(formatHeat(e.heat))}</span><span class="tl-heat-bar" style="--p:${e.ratio}%" aria-hidden="true"></span></span>`
      : '<span class="tl-heat-cell tl-heat-cell--empty" aria-hidden="true"></span>';
    const deltaHtml = '<span class="tl-heat-delta tl-heat-delta--empty" aria-hidden="true"></span>';
    const labelHtml = e.label
      ? `<span class="tl-wb-tag${e.isAd ? ' tl-wb-tag--ad' : ''}">${escapeHtml(e.label)}</span>`
      : (e.isAd ? '<span class="tl-wb-tag tl-wb-tag--ad">\u5546</span>' : '');
    const catHtml = e.cats && e.cats.length
      ? e.cats.slice(0, 2).map(c => `<span class="tl-cat-tag">${escapeHtml(c)}</span>`).join('')
      : '';
    return `<li class="tl-row" data-rank="${e.rank}" data-trend="${e.direction}" data-emphasis="${e.emphasis}" data-row-title="${escapeHtml(e.title)}"><span class="tl-rank" aria-hidden="true">${e.rank}</span><div class="tl-row__main"><a class="tl-row__link" target="_blank" rel="noopener" href="${escapeHtml(e.url)}">${escapeHtml(e.title)}</a>${labelHtml}${catHtml}</div><div class="tl-row__meta">${trendHtml}${heatHtml}${deltaHtml}</div></li>`;
  }).join('\n');

  return `${pinnedHtml}${catBarHtml}<ol class="tl-list" data-ssr="1">\n${itemsHtml}\n</ol>`;
}

function renderTopListPage(hexo) {
  const { items, days, indexPayload, sourceDir } = buildToplistData(hexo);
  const enhancementsScriptSrc = rootPath(hexo, 'js/toplist-enhancements.js');
  const dayDataBase = rootPath(hexo, DAY_DATA_DIR);
  const searchBase = rootPath(hexo, SEARCH_INDEX_DIR);
  const indexUrl = rootPath(hexo, INDEX_ROUTE);
  const recentBundleUrl = rootPath(hexo, RECENT_BUNDLE_ROUTE);

  if (items.length === 0 || days.length === 0) {
    return `
<div class="toplist-app" data-toplist-render="v6">
  <div class="tl-empty-state">
    <h2>\u5fae\u535a\u70ed\u641c\u699c TOP50</h2>
    <p>\u76ee\u524d\u5c1a\u672a\u8bfb\u53d6\u5230\u4efb\u4f55\u70ed\u641c\u6570\u636e\u6e90\uff08${escapeHtml(sourceDir)}\uff09\u3002</p>
  </div>
</div>
    `.trim();
  }

  const latestDay = days[0];
  const ssr = computeSsrLatestHour(latestDay.compactPayload);
  const bootPayload = {
    dayDataBase,
    searchBase,
    indexUrl,
    recentBundleUrl,
    index: indexPayload,
    initialDay: latestDay.compactPayload
  };

  const quickDays = days.slice(0, 6);
  const quickDaysHtml = quickDays.map((day, idx) =>
    `<button type="button" class="tl-day-pill${idx === 0 ? ' is-active' : ''}" data-action="pick-day" data-date="${escapeHtml(day.dateKey)}" title="${escapeHtml(day.dateKey)}">${idx === 0 ? '<span class="tl-live-dot" aria-hidden="true"></span>\u4eca\u65e5' : escapeHtml(day.dateKey.slice(5))}</button>`
  ).join('');

  const hourTabsHtml = latestDay.compactPayload.hours.map((h, idx) =>
    `<button type="button" class="tl-hour-tab${idx === 0 ? ' is-active' : ''}" role="tab" aria-selected="${idx === 0 ? 'true' : 'false'}" data-action="pick-hour" data-hour="${escapeHtml(h.h)}">${escapeHtml(h.h)}</button>`
  ).join('');

  const shortCompare = ssr && ssr.hasBaseline
    ? (ssr.crossDay ? `\u5bf9\u6bd4\u6628\u65e5 ${ssr.compareFrom.slice(-5)}` : `\u5bf9\u6bd4 ${ssr.compareFrom}`)
    : '\u65e0\u57fa\u51c6\u65f6\u6bb5';
  const fullCompare = ssr && ssr.hasBaseline
    ? (ssr.gapHours === 1 && !ssr.crossDay
      ? `\u5bf9\u6bd4 ${ssr.compareFrom}\uff08\u4e0a\u4e00\u5c0f\u65f6\uff09`
      : (ssr.gapHours === 1 && ssr.crossDay
        ? `\u5bf9\u6bd4\u6628\u65e5 ${ssr.compareFrom}`
        : `\u5bf9\u6bd4 ${ssr.compareFrom}\uff08\u95f4\u9694 ${ssr.gapHours} \u5c0f\u65f6\uff09`))
    : '\u6682\u65e0\u66f4\u8fd1\u57fa\u51c6\u65f6\u6bb5\u53ef\u5bf9\u6bd4';

  return `
<div class="toplist-app" data-toplist-render="v6" data-latest-date="${escapeHtml(latestDay.dateKey)}" data-day-base="${escapeHtml(dayDataBase)}" data-search-base="${escapeHtml(searchBase)}" data-index-url="${escapeHtml(indexUrl)}">
  <header class="tl-workspace-header">
    <div class="tl-loading-bar" data-role="loading-bar" aria-hidden="true"></div>
    <div class="tl-top-row">
      <div class="tl-date-nav">
        <button type="button" class="tl-icon-btn" data-action="prev-day" aria-label="\u524d\u4e00\u5929" title="\u524d\u4e00\u5929 ( [ )">&lsaquo;</button>
        <button type="button" class="tl-date-trigger" data-action="open-calendar" aria-haspopup="dialog" aria-expanded="false">
          <svg class="tl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2.75a.75.75 0 0 1 .75.75v1h8.5v-1a.75.75 0 0 1 1.5 0v1h.75A2.5 2.5 0 0 1 21 7v11.5A2.5 2.5 0 0 1 18.5 21h-13A2.5 2.5 0 0 1 3 18.5V7a2.5 2.5 0 0 1 2.5-2.5h.75v-1A.75.75 0 0 1 7 2.75ZM4.5 9.5v9a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-9h-15Zm1-3.5a1 1 0 0 0-1 1V8h15V7a1 1 0 0 0-1-1h-.75v.75a.75.75 0 0 1-1.5 0V6h-8.5v.75a.75.75 0 0 1-1.5 0V6H5.5Z" fill="currentColor"/></svg>
          <span class="tl-date-trigger__label">${escapeHtml(latestDay.dateKey)}</span>
          <span class="tl-date-trigger__meta">${latestDay.hourCount} \u65f6\u6bb5</span>
        </button>
        <button type="button" class="tl-icon-btn" data-action="next-day" aria-label="\u540e\u4e00\u5929" title="\u540e\u4e00\u5929 ( ] )" disabled>&rsaquo;</button>
        <div class="tl-quick-days" aria-label="\u6700\u8fd1\u65e5\u671f">${quickDaysHtml}</div>
      </div>
      <div class="tl-view-tools">
        <div class="tl-segmented" role="tablist" aria-label="\u89c6\u56fe\u6a21\u5f0f">
          <button type="button" class="tl-seg-btn is-active" role="tab" aria-selected="true" data-action="set-view" data-view="hourly">\u6309\u5c0f\u65f6</button>
          <button type="button" class="tl-seg-btn" role="tab" aria-selected="false" data-action="set-view" data-view="digest">\u5f53\u65e5\u7cbe\u534e</button>
          <button type="button" class="tl-seg-btn" role="tab" aria-selected="false" data-action="set-view" data-view="monthly">\u6708\u5ea6\u603b\u89c8</button>
          <button type="button" class="tl-seg-btn tl-seg-btn--desktop" role="tab" aria-selected="false" data-action="set-view" data-view="compare">\u53cc\u680f\u5bf9\u6bd4</button>
        </div>
        <div class="tl-util-btns">
          <button type="button" class="tl-util-btn" data-action="open-archive-search" title="\u5168\u7ad9\u5386\u53f2\u68c0\u7d22 (Ctrl+K / \u2318K)">
            <svg class="tl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm0-1.5a8 8 0 1 0 4.95 14.28l4.13 4.14a.75.75 0 1 0 1.06-1.06l-4.14-4.13A8 8 0 0 0 10.5 2.5Z" fill="currentColor"/></svg>
            <span class="tl-util-btn__text">\u5386\u53f2\u641c\u7d22</span>
            <kbd class="tl-kbd">\u2318K</kbd>
          </button>
          <button type="button" class="tl-util-btn" data-action="open-prefs" title="\u5173\u6ce8\u8bcd\u4e0e\u5c4f\u853d\u8bcd">
            <svg class="tl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.76 5.59 6.17.9-4.46 4.35 1.05 6.14L12 16.58l-5.52 2.9 1.05-6.14L3.07 8.99l6.17-.9L12 2.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>
            <span class="tl-util-btn__text">\u5173\u6ce8</span>
          </button>
          <button type="button" class="tl-util-btn" data-action="toggle-export" title="\u5bfc\u51fa\u5f53\u524d\u699c\u5355">
            <svg class="tl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a.75.75 0 0 1 .75.75v9.19l2.72-2.72a.75.75 0 1 1 1.06 1.06l-4 4a.75.75 0 0 1-1.06 0l-4-4a.75.75 0 1 1 1.06-1.06l2.72 2.72V4.25A.75.75 0 0 1 12 3.5ZM4.75 18a.75.75 0 0 1 .75.75v.5c0 .41.34.75.75.75h11.5a.75.75 0 0 0 .75-.75v-.5a.75.75 0 0 1 1.5 0v.5A2.25 2.25 0 0 1 17.75 21.5H6.25A2.25 2.25 0 0 1 4 19.25v-.5a.75.75 0 0 1 .75-.75Z" fill="currentColor"/></svg>
            <span class="tl-util-btn__text">\u5bfc\u51fa</span>
          </button>
          <button type="button" class="tl-icon-btn tl-shortcuts-btn" data-action="open-shortcuts" aria-label="\u952e\u76d8\u5feb\u6377\u952e" title="\u952e\u76d8\u5feb\u6377\u952e ( ? )">?</button>
        </div>
      </div>
    </div>

    <div class="tl-hour-strip-wrap" data-role="hour-strip-wrap">
      <div class="tl-play-group" data-role="play-group">
        <button type="button" class="tl-play-btn" data-action="toggle-play" aria-pressed="false" title="\u64ad\u653e\u5f53\u65e5\u6f14\u53d8\u8fc7\u7a0b (Space)">
          <span class="tl-play-btn__ico" aria-hidden="true">&#9654;</span>
          <span class="tl-play-btn__label">\u56de\u653e</span>
        </button>
        <button type="button" class="tl-speed-btn" data-action="cycle-play-speed" hidden title="\u5207\u6362\u56de\u653e\u901f\u5ea6">1x</button>
      </div>
      <button type="button" class="tl-scroll-arrow tl-scroll-arrow--left" data-action="scroll-hours-left" aria-label="\u5411\u5de6\u6eda\u52a8\u65f6\u6bb5">&lsaquo;</button>
      <div class="tl-hour-strip" role="tablist" aria-label="\u5c0f\u65f6\u65f6\u95f4\u8f74">${hourTabsHtml}</div>
      <button type="button" class="tl-scroll-arrow tl-scroll-arrow--right" data-action="scroll-hours-right" aria-label="\u5411\u53f3\u6eda\u52a8\u65f6\u6bb5">&rsaquo;</button>
      <span class="tl-compare-badge" data-role="compare-badge" title="${escapeHtml(fullCompare)}">${escapeHtml(shortCompare)}</span>
    </div>

    <div class="tl-controls-bar" data-role="controls-bar">
      <div class="tl-filter-pills" role="toolbar" aria-label="\u8d8b\u52bf\u7b5b\u9009">
        <button type="button" class="tl-pill is-active" data-filter="all">\u5168\u90e8 <span class="tl-pill__n">${ssr ? ssr.entries.length : 50}</span></button>
        <button type="button" class="tl-pill" data-filter="changes">\u53ea\u770b\u53d8\u5316</button>
        <button type="button" class="tl-pill tl-pill--new" data-filter="new">NEW <span class="tl-pill__n">${ssr ? ssr.stats.new : 0}</span></button>
        <button type="button" class="tl-pill tl-pill--up" data-filter="up">\u4e0a\u5347 <span class="tl-pill__n">${ssr ? ssr.stats.up : 0}</span></button>
        <button type="button" class="tl-pill tl-pill--down" data-filter="down">\u4e0b\u964d <span class="tl-pill__n">${ssr ? ssr.stats.down : 0}</span></button>
        <button type="button" class="tl-pill tl-pill--same" data-filter="same">\u6301\u5e73 <span class="tl-pill__n">${ssr ? ssr.stats.same : 0}</span></button>
        <button type="button" class="tl-pill tl-pill--dropped" data-filter="dropped">\u843d\u699c <span class="tl-pill__n">${ssr ? ssr.stats.dropped : 0}</span></button>
        <button type="button" class="tl-pill" data-filter="top10">Top10</button>
      </div>
      <div class="tl-controls-right">
        <label class="tl-search-box">
          <svg class="tl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13Zm0-1.5a8 8 0 1 0 4.95 14.28l4.13 4.14a.75.75 0 1 0 1.06-1.06l-4.14-4.13A8 8 0 0 0 10.5 2.5Z" fill="currentColor"/></svg>
          <input type="search" class="tl-search-input" data-role="local-search" placeholder="\u7b5b\u9009\u5f53\u524d\u699c\u5355 ( / )" autocomplete="off" spellcheck="false" aria-label="\u7b5b\u9009\u5f53\u524d\u699c\u5355\u5173\u952e\u8bcd">
        </label>
        <select class="tl-sort-select" data-role="sort-select" aria-label="\u6392\u5e8f\u65b9\u5f0f">
          <option value="rank">\u6309\u540d\u6b21</option>
          <option value="heat">\u6309\u70ed\u5ea6</option>
          <option value="rise">\u6309\u98d9\u5347\u5e45\u5ea6</option>
          <option value="heat-delta">\u6309\u70ed\u5ea6\u589e\u5e45</option>
        </select>
        <button type="button" class="tl-icon-btn tl-density-btn" data-action="toggle-density" aria-pressed="false" aria-label="\u5207\u6362\u7d27\u51d1\u884c\u8ddd" title="\u5207\u6362\u7d27\u51d1 / \u8212\u9002\u884c\u8ddd (D)">
          <svg class="tl-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 10h16M4 14h16M4 18h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
      </div>
    </div>
  </header>

  <div class="tl-floating-bar" data-role="floating-bar" aria-hidden="true">
    <div class="tl-floating-bar__inner">
      <div class="tl-floating-bar__info">
        <strong data-role="float-date">${escapeHtml(latestDay.dateKey)}</strong>
        <span class="tl-floating-bar__dot">&middot;</span>
        <strong data-role="float-hour">${escapeHtml(latestDay.latestHour)}</strong>
        <span class="tl-floating-bar__count" data-role="float-count">${ssr ? `${ssr.entries.length} / ${ssr.entries.length}` : ''}</span>
      </div>
      <div class="tl-floating-bar__actions">
        <button type="button" class="tl-float-btn" data-action="prev-hour">\u25c0 \u4e0a\u4e00\u5c0f\u65f6</button>
        <button type="button" class="tl-float-btn" data-action="next-hour">\u4e0b\u4e00\u5c0f\u65f6 \u25b6</button>
        <button type="button" class="tl-float-btn" data-action="focus-search">\u641c\u7d22</button>
        <button type="button" class="tl-float-btn tl-float-btn--primary" data-action="jump-latest">\u6700\u65b0</button>
      </div>
    </div>
  </div>

  <div class="tl-workspace-body" data-role="workspace-body">
    <div class="tl-hourly-layout">
      <section class="tl-main-pane" data-role="main-pane">
        ${renderSsrList(ssr)}
      </section>
      <aside class="tl-insight-sidebar" data-role="insight-sidebar" aria-label="\u5f53\u65e5\u6d1e\u5bdf\u4fa7\u680f"></aside>
    </div>
  </div>
</div>
<script id="toplist-boot-data" type="application/json">${safeJsonForScript(bootPayload)}</script>
<script src="${escapeHtml(enhancementsScriptSrc)}" defer></script>
  `.trim();
}

hexo.extend.filter.register('before_generate', function() {
  cachedToplistBuild = null;
});

hexo.extend.filter.register('after_generate', function() {
  cachedToplistBuild = null;
});

hexo.extend.generator.register('toplist-assets-and-data', function() {
  const { days, monthlySearch, indexPayload } = buildToplistData(this);
  const routes = [];

  routes.push({
    path: INDEX_ROUTE,
    data: JSON.stringify(indexPayload)
  });

  // Bundle the previous 7 days (days[1..7], since days[0] is embedded in HTML boot data)
  // so 1 single background idle fetch makes switching across the entire recent week 0ms instant.
  const recentDaysMap = {};
  for (const day of days.slice(1, 1 + RECENT_BUNDLE_DAYS)) {
    recentDaysMap[day.dateKey] = day.compactPayload;
  }
  routes.push({
    path: RECENT_BUNDLE_ROUTE,
    data: JSON.stringify({
      v: 2,
      days: recentDaysMap
    })
  });

  for (const day of days) {
    routes.push({
      path: day.routePath,
      data: JSON.stringify(day.compactPayload)
    });
  }

  for (const month of monthlySearch) {
    routes.push({
      path: month.routePath,
      data: JSON.stringify(month.payload)
    });
  }

  const toplistUrl = rootPath(this, 'toplist/');
  const manifestPayload = {
    id: toplistUrl,
    name: '\u5fae\u535a\u70ed\u641c\u699c TOP50 \u00b7 \u5386\u53f2\u5f52\u6863',
    short_name: '\u5fae\u535a\u70ed\u641c',
    description: DEFAULT_DESCRIPTION,
    start_url: toplistUrl,
    scope: toplistUrl,
    display: 'standalone',
    background_color: '#f8fafc',
    theme_color: '#2f4154',
    lang: 'zh-CN',
    icons: [
      {
        src: rootPath(this, 'img/toplist-icon-192.png'),
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any maskable'
      },
      {
        src: rootPath(this, 'img/toplist-icon-512.png'),
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable'
      }
    ]
  };
  routes.push({
    path: MANIFEST_ROUTE,
    data: JSON.stringify(manifestPayload, null, 2)
  });

  const swSource = `/* Scoped PWA Service Worker for /toplist/ (Network-First + Offline Shell) */
const SHELL_CACHE = 'toplist-sw-shell-v1';
const SHELL_PREFIXES = [${JSON.stringify(toplistUrl)}, ${JSON.stringify(rootPath(this, 'css/toplist.css'))}, ${JSON.stringify(rootPath(this, 'js/toplist-enhancements.js'))}, ${JSON.stringify(rootPath(this, 'img/toplist-icon-192.png'))}];

self.addEventListener('install', event => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k.startsWith('toplist-sw-shell-') && k !== SHELL_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!SHELL_PREFIXES.some(p => url.pathname.startsWith(p))) return;

  // Network-First so fresh hourly data always wins when online, falling back to cache offline.
  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(SHELL_CACHE).then(cache => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
`;
  routes.push({
    path: SW_ROUTE,
    data: swSource
  });

  return routes;
});

hexo.extend.filter.register('after_post_render', function(data) {
  const source = normalizeSlash(data && data.source);
  const pagePath = normalizeSlash(data && data.path);
  const isTopListPage = source === 'toplist/index.md' || pagePath === 'toplist/index.html';
  if (!isTopListPage) return data;
  data.content = renderTopListPage(hexo);
  data.excerpt = DEFAULT_DESCRIPTION;
  data.description = DEFAULT_DESCRIPTION;
  return data;
});

hexo.extend.filter.register('after_render:html', function(str, data) {
  const pagePath = normalizeSlash(data && data.path);
  if (pagePath !== 'toplist/index.html' || !str || str.includes('data-tl-banner-stats')) {
    return str;
  }
  const { days, indexPayload } = buildToplistData(hexo);
  if (!days.length) return str;
  const latestDay = days[0];
  const updatedText = (latestDay.latestUpdatedAt || latestDay.dateKey).replace(/:\d{2}$/, '');
  const yrMatch = updatedText.match(/^(\d{4}-)(.+)$/);
  const updatedHtml = yrMatch
    ? `<span class="tl-banner-yr">${escapeHtml(yrMatch[1])}</span>${escapeHtml(yrMatch[2])}`
    : escapeHtml(updatedText);
  const statsHtml = `<div class="tl-banner-stats" data-tl-banner-stats="1"><span id="busuanzi_container_page_pv" class="tl-banner-views" style="display: none"><i class="iconfont icon-eye" aria-hidden="true"></i><span><span class="tl-banner-label">\u9605\u8bfb </span><strong id="busuanzi_value_page_pv"></strong> \u6b21</span></span><span class="tl-banner-stats__sep tl-banner-views-sep" style="display: none">&middot;</span><span><span class="tl-banner-label">\u66f4\u65b0 </span><strong>${updatedHtml}</strong></span><span class="tl-banner-stats__sep">&middot;</span><span><strong>${indexPayload.totalDays}</strong> \u5929<span class="tl-banner-hours"> / <strong>${indexPayload.totalHours}</strong> \u65f6\u6bb5</span></span></div>`;
  return str.replace(
    /(<span id="subtitle">[\s\S]*?<\/span>\s*<\/div>)/,
    `$1\n        ${statsHtml}`
  );
});
