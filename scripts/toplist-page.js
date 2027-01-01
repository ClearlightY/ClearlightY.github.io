const fs = require('fs');
const path = require('path');

const DEFAULT_SOURCE_DIR = path.join('source', 'toplist', 'data');
const DEFAULT_DESCRIPTION = '\u6309\u65e5\u671f\u4e0e\u5c0f\u65f6\u5f52\u6863\u7684\u5fae\u535a\u70ed\u641c\u699c TOP50\uff0c\u652f\u6301\u8d8b\u52bf\u53d8\u5316\u5bf9\u6bd4\u3001\u5173\u952e\u8bcd\u7b5b\u9009\u4e0e\u5386\u53f2\u65e5\u671f\u56de\u6eaf\u3002';
const DAY_DATA_DIR = 'toplist/day-data';
const MAX_BASELINE_GAP_HOURS = 4;

let cachedToplistBuild = null;

function resolveSourceDir(hexo, sourceDir) {
  const dir = String(sourceDir || '').trim();
  if (!dir) return path.join(hexo.base_dir, DEFAULT_SOURCE_DIR);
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

function toIdPart(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function parseHotMd(mdText) {
  const reUpdated = /(updated|\u66f4\u65b0\u65f6\u95f4)/i;
  const reTotal = /(total|\u603b\u8ba1|\u603b\u6570)/i;
  const lines = String(mdText || '').split(/\r?\n/);
  const titleLine = lines.find(line => /^#\s+/.test(line)) || '';
  const title = titleLine.replace(/^#\s+/, '').trim() || '\u70ed\u641c';
  const updatedLine = lines.find(line => /\*\*.*\*\*:\s*/.test(line) && reUpdated.test(line)) || '';
  const updatedAt = updatedLine.replace(/.*\*\*.*\*\*:\s*/, '').trim();
  const totalLine = lines.find(line => /\*\*.*\*\*:\s*/.test(line) && reTotal.test(line)) || '';
  const total = totalLine.replace(/.*\*\*.*\*\*:\s*/, '').trim();

  const idx = lines.indexOf(titleLine);
  const bodyLines = idx >= 0 ? lines.slice(idx + 1) : lines.slice();
  let filtered = bodyLines
    .filter(line => !(/^\s*\*\*.*\*\*:\s*/.test(line) && reUpdated.test(line)))
    .filter(line => !/^\s*(\u66f4\u65b0\u65f6\u95f4)\s*[:\uff1a]\s*/i.test(line))
    .filter(line => !/^\s*##+\s*.*top\s*50.*$/i.test(line))
    .slice();

  const isHrLine = line => /^\s*(?:-{3,}|_{3,}|\*{3,})\s*$/.test(line);
  filtered = filtered.filter(line => !isHrLine(line));
  while (filtered.length && filtered[0].trim() === '') filtered.shift();

  return {
    title,
    updatedAt,
    total,
    body: filtered.join('\n').trim()
  };
}

function parseHotEntries(body) {
  const lines = String(body || '').split(/\r?\n/);
  const entries = [];

  for (const line of lines) {
    const match = line.match(/^\s*(\d+)\.\s+\[(.+?)\]\((.+?)\)\s*(?:\(([\d,.]+)\))?\s*$/);
    if (!match) continue;
    entries.push({
      rank: Number(match[1]),
      title: match[2].trim(),
      url: match[3].trim(),
      heat: (match[4] || '').trim()
    });
  }

  return entries;
}

function canonicalKey(entry) {
  return entry && (entry.url || entry.title || '').trim();
}

function buildTrendMap(previousEntries) {
  const map = new Map();
  for (let i = 0; i < previousEntries.length; i++) {
    map.set(canonicalKey(previousEntries[i]), i + 1);
  }
  return map;
}

function trendMeta(rank, previousRank, baselineInfo) {
  if (!baselineInfo || !baselineInfo.hasBaseline) {
    return {
      direction: 'none',
      delta: null,
      emphasis: 'default',
      shortLabel: '',
      longLabel: '\u6682\u65e0\u66f4\u8fd1\u57fa\u51c6\u65f6\u6bb5\u53ef\u5bf9\u6bd4'
    };
  }

  const refText = baselineInfo.gapHours === 1 && !baselineInfo.crossDay
    ? '\u8f83\u4e0a\u4e00\u5c0f\u65f6'
    : `\u8f83 ${baselineInfo.compareFrom}`;

  if (!previousRank) {
    return {
      direction: 'new',
      delta: null,
      emphasis: 'new',
      shortLabel: 'NEW',
      longLabel: `${refText}\u65b0\u4e0a\u699c`
    };
  }

  const delta = previousRank - rank;
  if (delta > 0) {
    return {
      direction: 'up',
      delta,
      emphasis: delta >= 5 ? 'rise' : 'default',
      shortLabel: `+${delta}`,
      longLabel: `${refText}\u4e0a\u5347 ${delta} \u4f4d`
    };
  }
  if (delta < 0) {
    return {
      direction: 'down',
      delta,
      emphasis: 'default',
      shortLabel: String(delta),
      longLabel: `${refText}\u4e0b\u964d ${Math.abs(delta)} \u4f4d`
    };
  }
  return {
    direction: 'same',
    delta: 0,
    emphasis: 'default',
    shortLabel: '\u2014',
    longLabel: baselineInfo.gapHours === 1 && !baselineInfo.crossDay
      ? '\u4e0e\u4e0a\u4e00\u5c0f\u65f6\u6301\u5e73'
      : `\u4e0e ${baselineInfo.compareFrom} \u6301\u5e73`
  };
}

function buildTrendStats(entries, hasBaseline) {
  const stats = { new: 0, up: 0, down: 0, same: 0 };
  if (!hasBaseline) {
    return stats;
  }
  for (const entry of entries) {
    const direction = entry && entry.trend ? entry.trend.direction : 'same';
    if (Object.prototype.hasOwnProperty.call(stats, direction)) {
      stats[direction] += 1;
    } else if (direction !== 'none') {
      stats.same += 1;
    }
  }
  return stats;
}

function formatHeat(heat) {
  if (!heat) return '';
  return String(heat).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function formatTrendDisplay(trend) {
  if (!trend || !trend.direction || trend.direction === 'none') return '';
  if (trend.direction === 'up') return `\u25b2 ${trend.shortLabel}`;
  if (trend.direction === 'down') return `\u25bc ${trend.shortLabel}`;
  return trend.shortLabel || '\u2014';
}

function renderEntryList(entries) {
  const itemsHtml = entries.map(entry => {
    const heatHtml = entry.heat
      ? `<span class="toplist-entry__heat" title="\u70ed\u5ea6">${escapeHtml(formatHeat(entry.heat))}</span>`
      : '';
    const hasTrend = entry.trend && entry.trend.direction && entry.trend.direction !== 'none';
    const trendHtml = hasTrend
      ? `<span class="toplist-entry__trend toplist-entry__trend--${entry.trend.direction}" title="${escapeHtml(entry.trend.longLabel)}" aria-label="${escapeHtml(entry.trend.longLabel)}">${escapeHtml(formatTrendDisplay(entry.trend))}</span>`
      : '';
    const trendDirection = hasTrend ? entry.trend.direction : 'none';
    const emphasis = hasTrend && entry.trend.emphasis ? entry.trend.emphasis : 'default';

    return `<li data-rank="${escapeHtml(entry.rank)}" data-trend="${escapeHtml(trendDirection)}" data-emphasis="${escapeHtml(emphasis)}"><a target="_blank" rel="noopener" href="${escapeHtml(entry.url)}">${escapeHtml(entry.title)}</a><span class="toplist-entry__meta">${trendHtml}${heatHtml}</span></li>`;
  }).join('\n');

  return `<ol>\n${itemsHtml}\n</ol>`;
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
      const entries = parseHotEntries(parsed.body);
      return {
        date: date || '',
        hour: hour || '',
        path: filePath,
        title: parsed.title,
        updatedAt: parsed.updatedAt,
        total: String(entries.length),
        entries
      };
    })
    .filter(item => item.date && item.entries.length)
    .sort((a, b) => {
      const dateDiff = (b.date || '').localeCompare(a.date || '');
      if (dateDiff !== 0) return dateDiff;
      return (b.hour || '').localeCompare(a.hour || '');
    });
}

function attachChronologicalBaselines(items) {
  for (let i = 0; i < items.length; i++) {
    const current = items[i];
    const prev = items[i + 1] || null;
    if (!prev) {
      current.baseline = { hasBaseline: false, prevItem: null, gapHours: null, crossDay: false, compareFrom: '' };
      continue;
    }
    const currIdx = toUtcHourIndex(current.date, current.hour);
    const prevIdx = toUtcHourIndex(prev.date, prev.hour);
    const gapHours = currIdx !== null && prevIdx !== null ? currIdx - prevIdx : null;
    const valid = gapHours !== null && gapHours > 0 && gapHours <= MAX_BASELINE_GAP_HOURS;
    if (!valid) {
      current.baseline = { hasBaseline: false, prevItem: null, gapHours, crossDay: prev.date !== current.date, compareFrom: '' };
      continue;
    }
    const crossDay = prev.date !== current.date;
    const prevHourLabel = prev.hour ? `${prev.hour}:00` : '--';
    const compareFrom = crossDay ? `${prev.date.slice(5)} ${prevHourLabel}` : prevHourLabel;
    current.baseline = {
      hasBaseline: true,
      prevItem: prev,
      gapHours,
      crossDay,
      compareFrom
    };
  }
  return items;
}

function groupByDate(items) {
  const groups = {};
  for (const item of items) {
    const key = item.date || '\u672a\u77e5\u65e5\u671f';
    (groups[key] = groups[key] || []).push(item);
  }
  return Object.keys(groups)
    .sort((a, b) => b.localeCompare(a))
    .map(dateKey => ({
      dateKey,
      dayItems: groups[dateKey].sort((a, b) => (b.hour || '').localeCompare(a.hour || ''))
    }));
}

function buildPayloadForDay(dayItems, dayId) {
  return dayItems.map((item, index) => {
    const baseline = item.baseline || { hasBaseline: false, prevItem: null, gapHours: null, crossDay: false, compareFrom: '' };
    const previousEntries = baseline.hasBaseline && baseline.prevItem ? baseline.prevItem.entries : [];
    const previousMap = baseline.hasBaseline ? buildTrendMap(previousEntries) : new Map();
    const entries = item.entries.map(entry => ({
      ...entry,
      trend: trendMeta(entry.rank, previousMap.get(canonicalKey(entry)), baseline)
    }));

    return {
      panelId: `${dayId}-${item.hour ? `h${item.hour}` : 'hna'}-${index}`,
      hourLabel: item.hour ? `${item.hour}:00` : '--',
      updatedAt: item.updatedAt || '',
      total: String(entries.length),
      isEarliest: !baseline.hasBaseline,
      hasBaseline: baseline.hasBaseline,
      compareFrom: baseline.compareFrom || '',
      compareGapHours: baseline.gapHours,
      compareCrossDay: !!baseline.crossDay,
      stats: buildTrendStats(entries, baseline.hasBaseline),
      entries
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
  const items = attachChronologicalBaselines(loadHotFiles(sourceDir));
  const days = groupByDate(items).map(({ dateKey, dayItems }, index) => {
    const dayId = `toplist-day-${toIdPart(dateKey) || `d${index}`}`;
    const payload = buildPayloadForDay(dayItems, dayId);
    return {
      dateKey,
      dayId,
      payload,
      latestUpdatedAt: dayItems[0] && dayItems[0].updatedAt ? dayItems[0].updatedAt : '',
      routePath: dayDataRoute(dayId),
      panelIds: payload.map(item => item.panelId)
    };
  });

  cachedToplistBuild = { cfg, items, days, sourceDir };
  return cachedToplistBuild;
}

function rootPath(hexo, routePath) {
  const root = (hexo.config && hexo.config.root) || '/';
  return `${String(root).replace(/\/?$/, '/')}${String(routePath || '').replace(/^\/+/, '')}`;
}

function renderTopListPage(hexo) {
  const { cfg, items, days, sourceDir } = buildToplistData(hexo);
  const heroTitle = cfg.title || '\u70ed\u641c\u699c TOP50';
  const enhancementsScriptSrc = rootPath(hexo, 'js/toplist-enhancements.js');

  if (items.length === 0) {
    return `
<div class="markdown-body toplist-page" data-toplist-render="v5">
  <div class="toplist-hero">
    <div class="toplist-hero__title">${escapeHtml(heroTitle)}</div>
    <p class="toplist-hero__desc">\u76ee\u524d\u5c1a\u672a\u8bfb\u53d6\u5230\u4efb\u4f55\u70ed\u641c md \u6e90\u3002</p>
    <p class="toplist-hero__desc">\u6570\u636e\u76ee\u5f55\uff1a${escapeHtml(sourceDir)}</p>
  </div>
</div>
    `.trim();
  }

  const newest = items[0] || {};
  const latestDay = days[0] || {};
  const latestPanel = latestDay.payload && latestDay.payload[0] ? latestDay.payload[0] : null;
  const heroMeta = newest.updatedAt
    ? `\u6700\u65b0\u66f4\u65b0\uff1a${escapeHtml(newest.updatedAt)} \u00b7 \u5df2\u6536\u5f55 ${days.length} \u5929 / ${items.length} \u4e2a\u65f6\u6bb5`
    : (newest.date ? `\u6700\u65b0\u65f6\u6bb5\uff1a${escapeHtml(newest.date)}${newest.hour ? ` ${escapeHtml(newest.hour)}:00` : ''}` : '');
  const heroUpdatedHtml = heroMeta
    ? `<p class="toplist-hero__updated">${heroMeta}</p>`
    : '';
  const summaryCards = latestPanel ? [
    { key: 'hour', label: '\u5f53\u524d\u65f6\u6bb5', value: latestPanel.hourLabel || '--', tone: 'neutral', filter: '' },
    { key: 'new', label: '\u65b0\u4e0a\u699c', value: latestPanel.hasBaseline ? (latestPanel.stats && latestPanel.stats.new || 0) : '--', tone: 'new', filter: 'new' },
    { key: 'up', label: '\u4e0a\u5347', value: latestPanel.hasBaseline ? (latestPanel.stats && latestPanel.stats.up || 0) : '--', tone: 'up', filter: 'up' },
    { key: 'down', label: '\u4e0b\u964d', value: latestPanel.hasBaseline ? (latestPanel.stats && latestPanel.stats.down || 0) : '--', tone: 'down', filter: 'down' }
  ] : [];
  const summaryHtml = summaryCards.length ? `
    <div class="toplist-hero__summary" aria-label="\u5f53\u524d\u65f6\u6bb5\u6982\u89c8">
      ${summaryCards.map(card => card.filter ? `
        <button type="button" class="toplist-summary-card toplist-summary-card--${card.tone} is-interactive" data-summary-key="${card.key}" data-filter="${card.filter}" aria-pressed="false">
          <span class="toplist-summary-card__label">${escapeHtml(card.label)}</span>
          <strong class="toplist-summary-card__value">${escapeHtml(String(card.value))}</strong>
        </button>
      `.trim() : `
        <div class="toplist-summary-card toplist-summary-card--${card.tone}" data-summary-key="${card.key}">
          <span class="toplist-summary-card__label">${escapeHtml(card.label)}</span>
          <strong class="toplist-summary-card__value">${escapeHtml(String(card.value))}</strong>
        </div>
      `.trim()).join('\n')}
    </div>
  `.trim() : '';

  const quickDesktopDays = days.slice(0, 6);
  const quickMobileDays = days.slice(0, 3);

  const jumpHtml = quickDesktopDays.map((day, index) =>
    `<button type="button" class="toplist-day-jump${index === 0 ? ' is-active' : ''}" data-day-key="${escapeHtml(day.dayId)}"${index === 0 ? ' data-is-latest="true"' : ''}>${escapeHtml(day.dateKey)}${index === 0 ? '<span class="toplist-day-jump__badge">\u6700\u65b0</span>' : ''}</button>`
  ).join('\n');

  const mobileJumpHtml = quickMobileDays.map((day, index) =>
    `<button type="button" class="toplist-day-jump toplist-day-jump--mobile${index === 0 ? ' is-active' : ''}" data-day-key="${escapeHtml(day.dayId)}"${index === 0 ? ' data-is-latest="true"' : ''}>${escapeHtml(day.dateKey.slice(5))}${index === 0 ? '<span class="toplist-day-jump__badge">\u6700\u65b0</span>' : ''}</button>`
  ).join('\n');

  const stickyBarHtml = `
    <div class="toplist-stickybar" aria-label="\u5feb\u901f\u64cd\u4f5c">
      <div class="toplist-stickybar__summary">
        <span class="toplist-stickybar__label">\u5f53\u524d</span>
        <strong class="toplist-stickybar__value">${escapeHtml(latestDay.dateKey || '--')} ${escapeHtml(latestPanel && latestPanel.hourLabel ? latestPanel.hourLabel : '--')}</strong>
        <span class="toplist-stickybar__compare" hidden></span>
      </div>
      <div class="toplist-stickybar__actions">
        <button type="button" class="toplist-stickybar__btn" data-action="prev-hour">\u4e0a\u4e00\u5c0f\u65f6</button>
        <button type="button" class="toplist-stickybar__btn" data-action="next-hour">\u4e0b\u4e00\u5c0f\u65f6</button>
        <button type="button" class="toplist-stickybar__btn toplist-stickybar__btn--latest" data-action="expand-latest">\u56de\u5230\u6700\u65b0</button>
      </div>
    </div>
  `.trim();

  const skeletonRowsHtml = Array.from({ length: 10 }, () => '<div class="toplist-skeleton-row" aria-hidden="true"></div>').join('');

  const daysHtml = days.map((day, index) => {
    const latestMeta = day.latestUpdatedAt
      ? `<span class="toplist-day__meta">\u6700\u65b0 ${escapeHtml(day.latestUpdatedAt.slice(11, 16))}</span>`
      : '';
    const skeletonHtml = index === 0 ? `<div class="toplist-day__skeleton" aria-hidden="true">${skeletonRowsHtml}</div>` : '';
    const bodyHtml = `<div class="toplist-day__lazy${index === 0 ? ' is-initial-skeleton' : ''}" data-day-key="${escapeHtml(day.dayId)}" data-src="${escapeHtml(rootPath(hexo, day.routePath))}" data-state="${index === 0 ? 'loading' : 'idle'}"><div class="toplist-day__lazy-header"><span class="toplist-day__lazy-spinner" aria-hidden="true"></span><span class="toplist-day__lazy-text">${index === 0 ? '\u6b63\u5728\u52a0\u8f7d\u6700\u65b0\u5c0f\u65f6\u699c\u5355...' : '\u5c55\u5f00\u540e\u52a0\u8f7d\u5f53\u65e5\u5c0f\u65f6\u699c\u5355'}</span><button type="button" class="toplist-day__retry" hidden>\u91cd\u8bd5</button></div>${skeletonHtml}</div>`;

    return `
<details class="toplist-day${index === 0 ? ' is-latest-day' : ''}" data-day-key="${escapeHtml(day.dayId)}" data-date="${escapeHtml(day.dateKey)}" data-panel-ids="${escapeHtml(day.panelIds.join(','))}"${index === 0 ? ' open' : ''}>
  <summary>
    <div class="toplist-day__left">
      <span class="toplist-day__date">${escapeHtml(day.dateKey)}</span>
      ${index === 0 ? '<span class="toplist-day__date-badge">\u6700\u65b0\u65e5\u671f</span>' : ''}
      <span class="toplist-day__count">${day.payload.length} \u4e2a\u65f6\u6bb5</span>
      ${latestMeta}
    </div>
  </summary>
  <div class="toplist-day__body">
    ${bodyHtml}
  </div>
</details>
    `.trim();
  }).join('\n');

  return `
<div class="markdown-body toplist-page" data-toplist-render="v5" data-default-description="${escapeHtml(DEFAULT_DESCRIPTION)}">
  <div class="toplist-hero">
    <div class="toplist-hero__head">
      <div class="toplist-hero__title">${escapeHtml(heroTitle)}</div>
      ${heroUpdatedHtml}
    </div>
    <p class="toplist-hero__desc">\u6309\u65e5\u671f\u4e0e\u5c0f\u65f6\u56de\u6eaf\u5fae\u535a\u70ed\u641c TOP50\uff0c\u652f\u6301\u8de8\u65e5\u8d8b\u52bf\u5bf9\u6bd4\u3001\u5173\u952e\u8bcd\u7b5b\u9009\u4e0e\u684c\u9762\u53cc\u5217\u5bf9\u6bd4\u3002</p>
    ${summaryHtml}
    <div class="toplist-actions">
      <button type="button" class="toplist-action toplist-action--primary" data-action="expand-latest">\u67e5\u770b\u6700\u65b0</button>
      <button type="button" class="toplist-action" data-action="collapse-all">\u6298\u53e0\u5168\u90e8</button>
      <button type="button" class="toplist-action toplist-action--desktop" data-action="toggle-compare" aria-pressed="false">\u684c\u9762\u53cc\u5217\u5bf9\u6bd4</button>
      <button type="button" class="toplist-action toplist-action--mobile" data-action="toggle-changes" aria-pressed="false">\u53ea\u770b\u53d8\u5316</button>
    </div>
    <div class="toplist-date-controls">
      <div class="toplist-day-jumps" aria-label="\u6700\u8fd1 6 \u5929">
        ${jumpHtml}
      </div>
      <div class="toplist-day-jumps toplist-day-jumps--mobile" aria-label="\u6700\u8fd1 3 \u5929">
        ${mobileJumpHtml}
      </div>
      <div class="toplist-calendar-launcher">
        <button type="button" class="toplist-calendar-trigger" data-action="toggle-calendar" aria-expanded="false" aria-controls="toplist-calendar-panel" aria-label="\u6253\u5f00\u5386\u53f2\u65e5\u5386">
          <span class="toplist-calendar-trigger__icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" focusable="false">
              <path d="M7 2.75a.75.75 0 0 1 .75.75v1h8.5v-1a.75.75 0 0 1 1.5 0v1h.75A2.5 2.5 0 0 1 21 7v11.5A2.5 2.5 0 0 1 18.5 21h-13A2.5 2.5 0 0 1 3 18.5V7a2.5 2.5 0 0 1 2.5-2.5h.75v-1A.75.75 0 0 1 7 2.75ZM4.5 9.5v9a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-9h-15Zm1-3.5a1 1 0 0 0-1 1V8h15V7a1 1 0 0 0-1-1h-.75v.75a.75.75 0 0 1-1.5 0V6h-8.5v.75a.75.75 0 0 1-1.5 0V6H5.5Z" fill="currentColor"/>
            </svg>
          </span>
          <span class="toplist-calendar-trigger__text">\u66f4\u591a\u5386\u53f2</span>
        </button>
        <button type="button" class="toplist-calendar-backdrop" data-action="close-calendar" aria-label="\u5173\u95ed\u5386\u53f2\u65e5\u5386" hidden></button>
        <div id="toplist-calendar-panel" class="toplist-calendar" role="dialog" aria-modal="true" aria-labelledby="toplist-calendar-title" hidden>
          <div class="toplist-calendar__topbar">
            <div class="toplist-calendar__heading">
              <div id="toplist-calendar-title" class="toplist-calendar__dialog-title">\u5386\u53f2\u65e5\u671f</div>
              <div class="toplist-calendar__dialog-desc">\u9009\u62e9\u67d0\u4e00\u5929\uff0c\u53ea\u67e5\u770b\u5f53\u65e5\u70ed\u641c</div>
            </div>
            <button type="button" class="toplist-calendar__close" data-action="close-calendar" aria-label="\u5173\u95ed\u5386\u53f2\u65e5\u5386">
              <span aria-hidden="true">&times;</span>
            </button>
          </div>
          <div class="toplist-calendar__header">
            <button type="button" class="toplist-calendar__nav" data-action="calendar-prev" aria-label="\u4e0a\u4e00\u6708">&lt;</button>
            <div class="toplist-calendar__title">\u5386\u53f2\u65e5\u671f</div>
            <button type="button" class="toplist-calendar__nav" data-action="calendar-next" aria-label="\u4e0b\u4e00\u6708">&gt;</button>
          </div>
          <div class="toplist-calendar__weekdays" aria-hidden="true">
            <span>\u4e00</span><span>\u4e8c</span><span>\u4e09</span><span>\u56db</span><span>\u4e94</span><span>\u516d</span><span>\u65e5</span>
          </div>
          <div class="toplist-calendar__grid" role="grid" aria-label="\u53ef\u9009\u5386\u53f2\u65e5\u671f"></div>
          <div class="toplist-calendar__legend">
            <span class="toplist-calendar__legend-dot" aria-hidden="true"></span>
            <span>\u6709\u70ed\u641c\u6570\u636e</span>
          </div>
          <div class="toplist-calendar__footer">
            <span class="toplist-calendar__footer-desktop">\u70b9\u51fb\u7a7a\u767d\u533a\u57df\u6216\u6309 Esc \u5173\u95ed</span>
            <span class="toplist-calendar__footer-mobile">\u70b9\u51fb\u7a7a\u767d\u533a\u57df\u5173\u95ed</span>
          </div>
        </div>
      </div>
    </div>
  </div>
  ${stickyBarHtml}
  <div class="toplist-days">
    ${daysHtml}
  </div>
</div>
<script src="${escapeHtml(enhancementsScriptSrc)}" defer></script>
  `.trim();
}

hexo.extend.filter.register('before_generate', function() {
  cachedToplistBuild = null;
});

hexo.extend.filter.register('after_generate', function() {
  cachedToplistBuild = null;
});

hexo.extend.generator.register('toplist-day-data', function() {
  const { days } = buildToplistData(this);
  return days.map(day => ({
    path: day.routePath,
    data: JSON.stringify({
      dayKey: day.dayId,
      date: day.dateKey,
      updatedAt: day.latestUpdatedAt,
      panels: day.payload
    })
  }));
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
