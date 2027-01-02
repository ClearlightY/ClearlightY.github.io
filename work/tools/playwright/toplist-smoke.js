const os = require('os');
const path = require('path');
const { chromium } = require('playwright');

const BASE_URL = process.env.TOPLIST_TEST_URL || 'http://127.0.0.1:4001/toplist/';

(async () => {
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors = [];
    const failedResponses = [];

    page.on('pageerror', err => pageErrors.push(err.message));
    page.on('response', res => {
      if (res.status() >= 400) failedResponses.push(`${res.status()} ${res.url()}`);
    });

    await page.addInitScript(() => {
      window.__clsTotal = 0;
      try {
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) {
            if (!e.hadRecentInput) window.__clsTotal += e.value;
          }
        }).observe({ type: 'layout-shift', buffered: true });
      } catch (e) {}
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.locator('.toplist-app .tl-row').first().waitFor({ state: 'visible', timeout: 10000 });

    const entryCount = await page.locator('.toplist-app .tl-row').count();
    const hourCount = await page.locator('.toplist-app .tl-hour-tab').count();

    // Filter check: verify true rank preserved
    await page.locator('.tl-pill--up').click();
    await page.waitForTimeout(150);
    const firstFilteredRank = await page.locator('.toplist-app .tl-row').first().evaluate(el => ({
      dataRank: el.getAttribute('data-rank'),
      shownRank: el.querySelector('.tl-rank')?.textContent?.trim()
    }));
    await page.locator('.tl-pill[data-filter="all"]').click();

    // Digest view check
    await page.locator('.tl-seg-btn[data-view="digest"]').click();
    await page.locator('.tl-digest-card').first().waitFor({ state: 'visible', timeout: 5000 });
    const digestCardCount = await page.locator('.tl-digest-card').count();

    // Monthly overview check
    await page.locator('.tl-seg-btn[data-view="monthly"]').click();
    await page.locator('.tl-monthly-bar').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('.tl-digest-card').first().waitFor({ state: 'visible', timeout: 5000 });
    const monthlyCardCount = await page.locator('.tl-digest-card').count();

    // Compare view check
    await page.locator('.tl-seg-btn[data-view="compare"]').click();
    await page.locator('.tl-compare-col').first().waitFor({ state: 'visible', timeout: 8000 });
    const compareCols = await page.locator('.tl-compare-col').count();

    // Back to hourly, check playback + density + trajectory drawer (with cross-day card)
    await page.locator('.tl-seg-btn[data-view="hourly"]').click();
    await page.locator('[data-action="toggle-play"]').click();
    const playStarted = await page.locator('[data-action="toggle-play"]').evaluate(el => el.classList.contains('is-playing'));
    await page.locator('[data-action="toggle-play"]').click();
    await page.locator('.tl-hour-tab').first().click();

    await page.locator('[data-action="toggle-density"]').click();
    const compactEnabled = await page.locator('.toplist-app').evaluate(el => el.classList.contains('is-compact'));
    await page.locator('[data-action="toggle-density"]').click();

    await page.locator('[data-action="open-trajectory"]').first().click();
    await page.locator('.tl-drawer').waitFor({ state: 'visible', timeout: 5000 });
    const hasCrossDayCard = await page.locator('.tl-crossday-card').isVisible();
    await page.locator('[data-drawer-close]').click();

    // Share poster generation check
    await page.locator('[data-action="toggle-export"]').click();
    await page.locator('[data-exp="poster"]').click();
    await page.locator('.tl-modal--poster').waitFor({ state: 'visible', timeout: 5000 });
    const posterWidth = await page.locator('[data-poster-img]').evaluate(el => el.naturalWidth);
    await page.locator('[data-poster-close]').click();

    // Global archive search check
    await page.locator('[data-action="open-archive-search"]').click();
    await page.locator('[data-arch-input]').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('[data-arch-close]').click();

    // Calendar modal check
    await page.locator('[data-action="open-calendar"]').click();
    await page.locator('.tl-cal-grid').waitFor({ state: 'visible', timeout: 5000 });
    await page.locator('[data-cal-close]').click();

    const hasBannerStats = await page.locator('[data-tl-banner-stats]').isVisible();
    const clsTotal = await page.evaluate(() => Number((window.__clsTotal || 0).toFixed(4)));
    const origin = new URL(BASE_URL).origin;
    const localFailed = failedResponses.filter(x => x.includes(origin));

    if (entryCount < 1 || hourCount < 1) throw new Error('Workspace did not render entries');
    if (firstFilteredRank.dataRank !== firstFilteredRank.shownRank) throw new Error('Filtered rank mismatch');
    if (digestCardCount !== 3) throw new Error(`Expected 3 digest cards, got ${digestCardCount}`);
    if (monthlyCardCount !== 3) throw new Error(`Expected 3 monthly cards, got ${monthlyCardCount}`);
    if (compareCols !== 2) throw new Error(`Expected 2 compare cols, got ${compareCols}`);
    if (!playStarted) throw new Error('Time-lapse playback failed to start');
    if (!compactEnabled) throw new Error('Compact density toggle failed');
    if (!hasCrossDayCard) throw new Error('Trajectory drawer missing cross-day card');
    if (posterWidth !== 1800) throw new Error(`Expected 1800px Retina poster, got ${posterWidth}`);
    if (!hasBannerStats) throw new Error('Missing SSR banner stats');
    if (clsTotal > 0.05) throw new Error(`CLS too high: ${clsTotal}`);
    if (pageErrors.length) throw new Error(`Page errors: ${pageErrors.join(' | ')}`);
    if (localFailed.length) throw new Error(`Local HTTP errors: ${localFailed.join(' | ')}`);

    console.log(JSON.stringify({
      ok: true,
      entryCount,
      hourCount,
      firstFilteredRank,
      digestCardCount,
      monthlyCardCount,
      compareCols,
      playStarted,
      compactEnabled,
      hasCrossDayCard,
      posterWidth,
      hasBannerStats,
      clsTotal,
      screenshotPath: path.join(os.tmpdir(), 'codex-toplist-smoke.png')
    }, null, 2));
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
  }
})();
