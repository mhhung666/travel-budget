/** Production PWA keyboard and layout checks for the same trip as the native flow. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { checkAccessibility } from './browser-accessibility.mjs';
import { Types } from 'mongoose';
import { seedItineraryLedger } from './itinerary-ledger-fixture.mjs';

export async function verifyItineraryLedgerBrowser({
  db,
  page,
  origin,
  userId,
  eventually,
  pass,
  matrix,
}) {
  // Anchor each fresh context at local noon on day two. Keep Date.now() moving
  // so throttled writes to IndexedDB still flush while the flow is running.
  const { date, now } = await page.evaluate(() => {
    const at = new Date();
    return { date: new Intl.DateTimeFormat('sv-SE').format(at), now: at.setHours(12, 0, 0, 0) };
  });
  const companion = new Types.ObjectId();
  await db.collection('users').insertOne({
    _id: companion,
    username: 'itinerary-companion',
    email: `itinerary-${companion}@example.invalid`,
    displayName: '阿明',
  });
  await db.collection('friendships').insertOne({
    requester: userId,
    recipient: companion,
    status: 'accepted',
    pairKey: [userId, companion].sort().join(':'),
    createdAt: new Date(),
  });
  const fixture = await seedItineraryLedger(db, userId, companion, date);
  await checkBudgetColumns(page, origin, fixture.hashCode);
  pass('Trip budget summary and progress match the content edges on every pane');
  await checkMemberShortcut(page, origin, fixture.hashCode);
  pass('The members shortcut shows and focuses the heading, then Tab reaches the invitation');
  const run = async (tab, locale, theme, width, height, size, touch) => {
    const messages = JSON.parse(
      await readFile(new URL(`../src/i18n/messages/${locale}.json`, import.meta.url), 'utf8')
    );
    await tab.clock.install({ time: now });
    await tab.setViewportSize({ width, height });
    await tab.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    if (touch) {
      await checkMissingTrip(tab, origin, messages);
      await checkTripOpening(tab, origin, fixture);
    }
    const largeText = width === 320 && size === 200;
    if (largeText) {
      await checkImmediateLayout(tab, `${origin}/trips`, size);
    } else {
      await tab.goto(`${origin}/trips`);
      await setTextSize(tab, size);
    }
    const check = async (stage) => {
      // A streamed route can paint its cached rows before its title arrives.
      await tab.waitForFunction(() => document.title.trim().length > 0);
      await tab.evaluate(async () => {
        await document.fonts.ready;
        // Both the activity anchor and its dialog can scroll on focus. Let
        // the scroll listener and the sticky day indicator finish updating.
        if (document.querySelector('.itinerary-day-nav')) {
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          );
        }
      });
      const root = tab.locator('html');
      assert.equal(await root.getAttribute('lang'), { zh: 'zh-Hant', jp: 'ja' }[locale] ?? locale);
      assert.equal(await root.evaluate((el) => el.classList.contains('dark')), theme === 'dark');
      assert(
        await root.evaluate((el) => el.scrollWidth <= window.innerWidth),
        `${stage} overflows`
      );
      if (!matrix) return;
      await checkAccessibility(tab, stage, stage === 'form' ? '[role="dialog"]' : undefined);
    };
    await walkTrip(tab, fixture, messages, eventually, check);
    if (largeText) {
      if (locale === 'en') {
        const friends = tab.locator('.app-tabs a[href="/settings/friends"] > span:last-child');
        assert.equal(await friends.innerText(), messages.friends.title);
        // WebKit can reserve 10px for the vertical scrollbar on a narrow window.
        for (const available of [width - 10, width]) {
          await tab.setViewportSize({ width: available, height });
          await setTextSize(tab, size);
          const labels = tab.locator('.app-tabs :is(a,button) > span:last-child');
          assert.equal(await labels.count(), 5);
          assert(
            await labels.evaluateAll((items) =>
              items.every((el) => {
                const target = el.parentElement.getBoundingClientRect();
                const line = parseFloat(getComputedStyle(el).lineHeight);
                const words = el.textContent.trim().split(/\s+/).length;
                return (
                  target.width >= 44 &&
                  target.height >= 44 &&
                  el.offsetHeight <= Math.min(2, words) * line + 1
                );
              })
            ),
            `Keep English tab words and touch targets intact at ${available}px with 200% text`
          );
        }
      }
      const album = `${origin}/trips/${fixture.hashCode}/album`;
      const preview = await checkImmediateLayout(tab, album, size);
      const empty = tab.getByRole('heading', { name: messages.album.emptyState, exact: true });
      await empty.waitFor();
      await tab.getByRole('button', { name: messages.album.upload, exact: true }).waitFor();
      await check('album');
      await checkLoadedPane(empty, 'album', preview, 24);
    }
    if (touch) await checkTripCreation(tab, db, origin, messages, companion, fixture);
  };

  // Use clean browser storage for every case. Drafts and cached trip data from
  // one locale or viewport should not change the next case's starting state.
  const browser = page.context().browser();
  const session = (await page.context().cookies(origin)).find(
    (cookie) => cookie.name === 'session'
  );
  assert(session);
  async function runIsolated(locale, theme, width, height, size, touch = false) {
    const context = await browser.newContext({ isMobile: touch, hasTouch: touch });
    const errors = [];
    try {
      await context.addCookies([session, { name: 'NEXT_LOCALE', value: locale, url: origin }]);
      await context.route('**/*', (route) =>
        route
          .request()
          .url()
          .startsWith(origin + '/')
          ? route.continue()
          : route.abort()
      );
      const tab = await context.newPage();
      tab.on('pageerror', (e) => errors.push(e.message));
      await run(tab, locale, theme, width, height, size, touch);
      assert.deepEqual(errors, []);
    } catch (error) {
      throw new Error(`${locale} ${theme} ${width}px ${size}%: ${error.message}`, {
        cause: error,
      });
    } finally {
      await context.close();
    }
  }

  await checkTripRevalidation(browser, origin, session, db, userId, now, date);
  pass(
    'Saved trip phases and counts refresh, and a failed refresh survives the next offline reload'
  );
  await checkOfflineBooking(browser, origin, session, fixture, now, eventually);
  pass(
    'P13/P14 offline wallet, departure time, sticky header and text exports without booking codes'
  );
  await runIsolated('en', 'light', 320, 568, 200);
  pass('P5 keyboard navigation, 200% text, split amounts, focus and settlement on one trip');
  if (!matrix) return;

  for (const locale of ['zh', 'zh-CN', 'en', 'jp']) {
    for (const theme of ['light', 'dark']) {
      for (const [width, height] of [
        [320, 736],
        [390, 844],
        [768, 920],
        [1280, 920],
      ]) {
        for (const size of [100, 200]) {
          await runIsolated(locale, theme, width, height, size);
        }
      }
      pass(`P5 ${locale} ${theme} keyboard, responsive layout and axe (4 widths × 2 sizes)`);
    }
  }
  await runIsolated('zh', 'dark', 390, 844, 100, true);
  pass(
    'Touch viewport, friend, activity, double submit, quick checklist, immediate notes, delayed trip settings and preloaded splits'
  );
}

async function checkBudgetColumns(page, origin, hashCode) {
  const viewport = page.viewportSize();
  const base = `${origin}/trips/${hashCode}`;
  const content = page
    .locator('.trip-space-header + div .container:not(.page-placeholder)')
    .first();
  for (const pane of [
    '',
    'checklists',
    'expenses',
    'stats',
    'album',
    'settlement',
    'notes',
    'activity',
    'settings',
  ]) {
    await page.goto(pane ? `${base}/${pane}` : base);
    await page.locator('.trip-summary [role="progressbar"]').waitFor();
    await content.waitFor();
    for (const width of [1440, 1280, 1024, 900, 768, 640, 639, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await setTextSize(page, width === 320 ? 200 : 100);
      const edges = await content.evaluate((pane) => {
        function bounds(element) {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return [
            Math.round(rect.left + parseFloat(style.paddingLeft)),
            Math.round(rect.right - parseFloat(style.paddingRight)),
          ];
        }
        return {
          pane: bounds(pane),
          button: bounds(document.querySelector('.trip-summary button')),
          bar: bounds(document.querySelector('.trip-summary [role="progressbar"]')),
        };
      });
      assert.ok(edges.pane[1] > edges.pane[0]);
      assert.deepEqual(edges.bar, edges.pane, `Progress on ${pane || 'itinerary'} at ${width}px`);
      assert.deepEqual(edges.button, edges.pane, `Summary on ${pane || 'itinerary'} at ${width}px`);
    }
  }
  await page.setViewportSize(viewport);
}

async function checkMemberShortcut(page, origin, hashCode) {
  const viewport = page.viewportSize();
  const base = `${origin}/trips/${hashCode}`;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [width, height] of [
    [1440, 900],
    [1280, 480],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto(base);
    await page.locator('.trip-summary [role="progressbar"]').waitFor();
    const shortcut = page.locator('a[href$="/settings#members"]');
    await shortcut.press('Enter');
    await page.waitForURL(`${base}/settings#members`);
    const members = page.locator('#members');
    const focusedTitle = members.locator('h3:focus');
    await focusedTitle.waitFor();
    const gap = () =>
      members.evaluate(async (section) => {
        // The compact trip header can resize after the initial scroll.
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const bars = [...document.querySelectorAll('.app-header, .trip-space-header')];
        const bottom = Math.max(
          ...bars.map((el) =>
            getComputedStyle(el).position === 'sticky' ? el.getBoundingClientRect().bottom : 0
          )
        );
        return section.getBoundingClientRect().top - bottom;
      });
    assert.ok((await gap()) >= 0, `Members overlap the header at ${width} × ${height}`);
    await page.keyboard.press('Tab');
    assert.ok(
      await members
        .getByRole('button', { name: 'Invite members', exact: true })
        .evaluate((button) => button === document.activeElement)
    );
    // A second jump from settings itself must also transfer focus.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await shortcut.press('Enter');
    await focusedTitle.waitFor();
    assert.ok((await gap()) >= 0, 'Repeat navigation must reveal the members section');
  }
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: null });
}

// This isolated page owns one intercept at a time. Drain it after opening
// the gate so a suspended POST cannot resume under the next handler.
async function pauseActions(page, url) {
  const gate = Promise.withResolvers();
  await page.route(url, async (route) => {
    if (route.request().method() === 'POST') await gate.promise;
    await route.continue();
  });
  return async () => {
    gate.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  };
}

// A slow map can finish in place or reload once at the user's request.
export async function checkSlowMap(context, origin) {
  for (const action of ['reload', 'wait']) {
    await checkMapRecovery(context, origin, action);
  }
}

async function checkMapRecovery(context, origin, action) {
  const page = await context.browser().newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    storageState: { cookies: await context.cookies(origin), origins: [] },
  });
  const errors = [];
  let documents = 0;
  const url = origin + '/map';
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.url() === url) documents++;
  });
  const retry = page.getByRole('button', { name: 'Reload map' });
  const hint = page.getByText(/This is taking longer than usual/);
  try {
    const resume = await pauseActions(page, url);
    try {
      const started = performance.now();
      await page.goto(url);
      await page.getByRole('status', { name: 'Loading trips and places…' }).waitFor();
      assert.equal(await retry.count(), 0);
      assert.equal(await hint.count(), 0);
      if (action === 'wait') await enlargeText(page, 568);
      await retry.waitFor();
      assert(performance.now() - started >= 5000);
      await hint.waitFor();
      assert.equal(documents, 1);
      assert(
        await retry.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return button.contains(
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
          );
        }),
        'Show the reload button above the bottom navigation without scrolling'
      );
      if (action === 'reload') {
        await Promise.all([page.waitForEvent('domcontentloaded'), retry.tap()]);
      }
    } finally {
      await resume();
    }
    await page.locator('.leaflet-container').first().waitFor();
    assert.equal(await retry.count(), 0);
    assert.equal(await hint.count(), 0);
    assert.equal(documents, action === 'reload' ? 2 : 1);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function enlargeText(page, height) {
  await page.setViewportSize({ width: 320, height });
  await setTextSize(page, 200);
}

async function setTextSize(page, size) {
  await page.evaluate(async (scale) => {
    document.documentElement.style.fontSize = scale + '%';
    // Reduced motion still has a short transition. Wait for inherited text
    // and rem-based spacing to reflect the resized viewport before measuring.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const transitions = document.getAnimations().filter((a) => a instanceof CSSTransition);
    await Promise.allSettled(transitions.map((a) => a.finished));
    await document.fonts.ready;
  }, size);
}

async function checkLoadedPane(content, tab, preview, maxShift) {
  await content.waitFor();
  const { height, width } = await content.evaluate((el) => {
    const rect = el.closest('.container').getBoundingClientRect();
    return { height: rect.height, width: rect.width };
  });
  assert.equal(width, preview.width);
  assert(
    Math.abs(height - preview.height) <= maxShift,
    `${tab} resized from ${preview.height} to ${height}`
  );
}

// Direct links have no cached count or member permissions. Keep the initial
// placeholders independent of the result, including when text wraps.
async function checkDirectTripPreview(context, url, tab, expectedText) {
  const page = await context.browser().newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    storageState: { cookies: await context.cookies(url), origins: [] },
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const loading = page.locator('.trip-space .page-placeholder[data-immediate]:visible');
  const content = page.getByText(expectedText, { exact: true }).first();
  try {
    const resume = await pauseActions(page, url);
    let preview;
    try {
      await page.goto(url);
      await page.locator('.trip-summary-placeholder').waitFor();
      await loading.waitFor();
      assert.equal(await page.locator('.trip-members-link').count(), 0);
      assert.equal(await content.count(), 0);
      assert.equal(await loading.locator('li').count(), tab === 'expenses' ? 1 : 0);
      assert.equal(await loading.locator('[data-copy], .border-dashed').count(), 0);
      if (tab === 'stats') await enlargeText(page, 736);
      assert(await loading.evaluate((el) => el.scrollWidth <= el.clientWidth));
      preview = await loading.boundingBox();
    } finally {
      await resume();
    }
    await loading.waitFor({ state: 'hidden' });
    // Allow one line per block (summary and explanation at double size).
    await checkLoadedPane(content, tab, preview, tab === 'stats' ? 96 : 24);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

// Open a cold tab without warming the offline test's own browser storage.
// Hold the reads across the router handoff, then compare with the real pane.
export async function checkShortTripPreview(context, origin, tripId, tab, expectedText) {
  const base = `${origin}/trips/${tripId}`;
  if (tab === 'stats' || tab === 'expenses') {
    await checkDirectTripPreview(context, base + '/' + tab, tab, expectedText);
  }
  for (const touch of [false, true]) {
    await checkTripTabPreview(context, base, tab, expectedText, touch);
  }
}

async function checkTabIndicator(pending) {
  await pending.waitFor();
  const layout = await pending.evaluate((el) => {
    const box = el.parentElement.getBoundingClientRect();
    const indicator = el.getBoundingClientRect();
    const label = document.createRange();
    label.selectNodeContents(el.parentElement.firstChild);
    const dots = [...el.querySelectorAll('[aria-hidden] > span')];
    return {
      width: box.width,
      height: box.height,
      transition: getComputedStyle(el.parentElement).transitionProperty,
      dots: dots.filter((dot) => dot.offsetWidth > 0 && dot.offsetHeight > 0).length,
      centered: Math.abs(indicator.left + indicator.right - box.left - box.right) <= 2,
      below: indicator.top >= label.getBoundingClientRect().bottom,
      aboveLine:
        indicator.bottom <
        box.bottom - parseFloat(getComputedStyle(el.parentElement).borderBottomWidth),
      inset: Math.min(indicator.left - box.left, box.right - indicator.right),
      progress: getComputedStyle(document.querySelector('.trip-tab-progress'), '::before').height,
    };
  });
  assert.equal(layout.transition, 'none', 'The underline must move on the very first frame');
  assert.equal(layout.dots, 3);
  assert.equal(layout.progress, '3px');
  assert(
    layout.centered && layout.below && layout.aboveLine && layout.inset >= 8,
    'Keep dots centered between text and underline'
  );
  return layout;
}

async function checkTripTabPreview(context, base, tab, expectedText, touch) {
  const page = await context.browser().newPage({
    viewport: touch ? { width: 390, height: 844 } : { width: 804, height: 1748 },
    isMobile: touch,
    hasTouch: touch,
    colorScheme: 'light',
    storageState: { cookies: await context.cookies(base), origins: [] },
  });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.clock.install();
    await page.goto(base + '/checklists');
    await page.locator('.trip-members-link').waitFor();
    await page.locator('.trip-space .page-placeholder').waitFor({ state: 'hidden' });
    await page.evaluate(() => document.fonts.ready);
    const link = page.locator(`.trip-main-tabs a[href$="/${tab}"]`);
    const previous = page.locator('.trip-main-tabs a[href$="/checklists"]');
    const underline = (el) => el.evaluate((node) => getComputedStyle(node).borderBottomColor);
    const active = await underline(previous);
    const inactive = await underline(link);
    assert.notEqual(active, inactive);
    const loading = page.locator('.trip-space .page-placeholder[data-immediate]');
    const measure = () =>
      loading.evaluate((el) => ({
        height: el.getBoundingClientRect().height,
        width: el.getBoundingClientRect().width,
        rows: el.querySelectorAll('li').length,
        thumbnails: el.querySelectorAll('.aspect-square').length,
      }));
    const resume = await pauseActions(page, base + '/**');
    let preview;
    try {
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
      if (touch) await link.tap();
      else await link.press('Enter');
      await checkTabIndicator(link.locator('[role=status]'));
      assert.equal(await previous.getAttribute('aria-current'), 'page');
      assert.equal(await underline(link), active);
      assert.equal(await underline(previous), inactive);
      assert.equal(await page.locator('.trip-tab-pending').count(), 1);
      preview = await measure();
      assert.equal(preview.rows, tab === 'expenses' ? 1 : 0);
      if (tab === 'album') assert.equal(preview.thumbnails, 0);
      await page.clock.resume();
      await page.waitForURL(base + '/' + tab);
      await link.locator('[role=status]').waitFor({ state: 'hidden' });
      assert.equal(await link.getAttribute('aria-current'), 'page');
      assert.equal(await underline(link), active);
      assert.equal(await underline(previous), inactive);
      assert.deepEqual(await measure(), preview, `${tab} layout changed during navigation`);
    } finally {
      await resume();
    }
    const content = page.getByText(expectedText, { exact: true }).first();
    await checkLoadedPane(content, tab, preview, 24);
    assert.equal(await page.locator('.trip-tab-pending').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkMissingTrip(page, origin, messages) {
  const missing = 'unlisted';
  let reads = 0;
  const count = (request) => {
    if (new URL(request.url()).pathname === `/api/public/v2/trips/${missing}/landing`) reads++;
  };
  page.on('request', count);
  try {
    await page.goto(`${origin}/trips/${missing}`);
    const main = page.locator('main');
    await main.getByRole('heading', { name: messages.trips.detail.unavailable }).waitFor();
    assert.equal(await main.getByRole('alert').count(), 1);
    assert.equal(await main.getByText(messages.common.retry).count(), 0);
    assert.equal(reads, 1, 'Do not retry a missing trip');
    const back = main.getByRole('link', { name: messages.trips.detail.backToTrips });
    assert.equal(await back.getAttribute('href'), '/trips');
    await back.click();
    await page.waitForURL(origin + '/trips');
  } finally {
    page.off('request', count);
  }
}

async function checkTripOpening(page, origin, { hashCode }) {
  const path = '/trips/' + hashCode + '/stats';
  const header = page.locator('.trip-space-header:visible');
  const measure = () =>
    header.locator('nav > *').evaluateAll((items) =>
      items.map((tab) => {
        const { x, y, width, height } = tab.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      })
    );
  const resume = await pauseActions(page, origin + path);
  let slots;
  try {
    await page.goto(origin + path);
    await header.locator('.trip-summary-placeholder').waitFor();
    await page.evaluate(() => document.fonts.ready);
    slots = await measure();
    assert.equal(slots.length, 6);
    assert.equal(await header.locator('nav a').count(), 5);
    assert.equal(await header.locator('a[href$="/album"], [role="progressbar"]').count(), 0);
    assert.equal(await header.locator('nav [aria-current="page"]').getAttribute('href'), path);
  } finally {
    await resume();
  }
  await header.locator('[role="progressbar"]').waitFor();
  await header.locator('a[href$="/album"]').waitFor();
  assert.equal(await header.locator('h1').getAttribute('title'), 'TEST 東京自由行');
  assert.equal(await header.locator('nav a').count(), 6);
  assert.deepEqual(await measure(), slots, 'Resolving membership moved the active tab');

  await checkImmediateLayout(page, `${origin}/trips/${hashCode}/settlement`);
  await checkImmediateLayout(page, origin + '/stats');
  assert.equal(await page.getByRole('main').count(), 1);
}

// A companion shortened the trip, then the user archived it elsewhere. Hold
// the real reads while the returning desktop page still has the previous list.
async function checkTripRevalidation(browser, origin, session, db, user, now, date) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 920 } });
  const trips = db.collection('trips');
  const createdAt = new Date();
  const today = new Date(date + 'T00:00:00.000Z');
  const yesterday = new Date(+today - 86_400_000);
  const rows = [null, createdAt].map((archivedAt) => {
    const _id = new Types.ObjectId();
    return {
      _id,
      hashCode: String(_id).slice(-8),
      name: 'Returning trip ' + _id,
      baseCurrency: 'TWD',
      startDate: yesterday,
      endDate: today,
      createdAt,
      createdBy: user,
      members: [{ user, role: 'admin', joinedAt: createdAt, archivedAt }],
    };
  });
  try {
    await trips.insertMany(rows);
    await context.addCookies([session, { name: 'NEXT_LOCALE', value: 'en', url: origin }]);
    const page = await context.newPage();
    await page.clock.install({ time: now });
    const url = origin + '/trips';
    await page.goto(url);
    const card = page.locator('[data-trip-card="' + rows[0]._id + '"]');
    await card.waitFor();
    const cards = page.locator('[data-trip-card]');
    const total = await cards.count();
    const tabs = page.getByRole('main').getByRole('tab');
    const labels = await tabs.allTextContents();
    const archived = Number(labels[1].match(/\((\d+)\)/)[1]);
    assert.deepEqual(labels, ['Trips (' + total + ')', 'Archived (' + archived + ')']);
    const updating = page.getByText('Saved trips · Updating…', { exact: true });
    const returnToList = async (time) => {
      await page.clock.setSystemTime(time);
      // The browser's visibilitychange bubbles from document to window,
      // where TanStack observes whether the saved query needs a refresh.
      await page.evaluate(() =>
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
      );
    };
    const search = page.getByRole('searchbox', { name: 'Search trips or places' });
    const noMatches = page.getByText('No matching trips', { exact: true });
    const changeWhileAway = async (update, time, phase, keepSearch = false) => {
      await trips.updateOne({ _id: rows[0]._id }, { $set: update });
      const release = await pauseActions(page, url);
      try {
        await returnToList(time);
        await updating.waitFor({ timeout: 8000 });
        assert(await card.getByText(phase, { exact: true }).isVisible());
        assert.deepEqual(await tabs.allTextContents(), labels);
        await search.fill('missing-' + rows[0]._id);
        const pending = page.getByText('Checking for new matches…', { exact: true });
        await pending.waitFor();
        assert.equal(await page.getByText('Loading trips', { exact: true }).count(), 0);
        assert.equal(
          await pending.evaluate((node) => getComputedStyle(node).animationDelay),
          '0.3s'
        );
        await pending.evaluate((node) => Promise.all(node.getAnimations().map((a) => a.finished)));
        assert.equal(await pending.evaluate((node) => getComputedStyle(node).opacity), '1');
        assert.equal(await updating.count(), 0);
        assert.equal(await noMatches.count(), 0);
        if (!keepSearch) {
          await search.clear();
          await updating.waitFor();
          assert.equal(await pending.count(), 0);
        }
      } finally {
        await release();
      }
      if (keepSearch) {
        await noMatches.waitFor();
        assert.equal(await search.inputValue(), 'missing-' + rows[0]._id);
        await search.clear();
      }
      await updating.waitFor({ state: 'hidden' });
    };
    await changeWhileAway({ endDate: yesterday }, now + 60_000, 'Ongoing', true);
    await card.getByText('Ended', { exact: true }).waitFor();
    assert.deepEqual(await tabs.allTextContents(), labels);
    await changeWhileAway({ 'members.0.archivedAt': createdAt }, now + 120_000, 'Ended');
    await card.waitFor({ state: 'detached' });
    assert.equal(await cards.count(), total - 1);
    assert.deepEqual(await tabs.allTextContents(), [
      'Trips (' + (total - 1) + ')',
      'Archived (' + (archived + 1) + ')',
    ]);

    // Warm the document under the real worker. Simulate a connection that
    // drops POSTs before the browser notices it went offline.
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await page.reload();
    const current = page.getByRole('tab', { name: 'Trips (' + (total - 1) + ')', exact: true });
    await current.waitFor();
    await page.waitForFunction(async () => !!(await caches.match('/trips')));
    await page.waitForLoadState('networkidle');
    await page.route(url, (route) =>
      route.request().method() === 'POST' ? route.abort('failed') : route.continue()
    );
    await returnToList(now + 180_000);
    await page.getByText('Update failed. Showing the last successfully loaded data.').waitFor();
    await page.unrouteAll({ behavior: 'wait' });
    // Flush the one-second IndexedDB throttle after the failed refresh.
    await page.clock.fastForward(1500);
    await context.setOffline(true);
    const network = await context.newCDPSession(page);
    await network.send('Network.overrideNetworkState', {
      offline: true,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await page.reload();
    await page.getByText('You are offline. Showing saved data.').first().waitFor();
    await current.waitFor();
    assert.equal(await cards.count(), total - 1);
    assert.equal(await card.count(), 0);
  } finally {
    await context.close();
    await trips.deleteMany({ _id: { $in: rows.map((row) => row._id) } });
  }
}

async function checkImmediateLayout(page, url, fontSize) {
  const resume = await pauseActions(page, url);
  // A streamed response can briefly include the next layout in a hidden segment.
  const status = page.locator('.page-placeholder[role=status]:visible');
  let bounds;
  try {
    await page.goto(url);
    if (fontSize) await setTextSize(page, fontSize);
    await status.waitFor();
    if (url.endsWith('/trips')) {
      assert.equal(await status.locator('[data-trip-card-skeleton]').count(), 2);
    }
    const initial = await status.evaluate((el) => {
      const layout = getComputedStyle(el.firstElementChild);
      return [
        layout.opacity,
        layout.animationDelay,
        getComputedStyle(el, '::after').content,
        el.scrollWidth <= el.clientWidth,
      ];
    });
    assert.deepEqual(initial, ['1', '0s', 'none', true], `Show the layout immediately at ${url}`);
    bounds = await status.boundingBox();
  } finally {
    await resume();
  }
  await status.waitFor({ state: 'hidden' });
  return bounds;
}

async function checkBottomControls(page, messages) {
  const controls = page.locator('.trip-space-title:visible');
  await controls.locator('.trip-notes-link').waitFor();
  const more = controls.getByRole('button', { name: messages.trip.more });
  const nav = page.locator('.app-tabs');
  const quick = nav.getByRole('button', { name: messages.nav.quickAdd });
  const before = await quick.boundingBox();
  await more.tap();
  await page.getByRole('menuitem', { name: messages.trip.moveControlsDown }).tap();
  await page.locator('.trip-space[data-bottom-controls]').waitFor();
  await page.getByRole('menu').waitFor({ state: 'hidden' });
  const bar = await controls.boundingBox();
  assert(Math.abs(bar.y + bar.height - (await nav.boundingBox()).y) <= 1);
  assert.deepEqual(await quick.boundingBox(), before);
  assert.equal(await page.locator('.trip-notes-link:visible').count(), 1);

  const start = page.getByRole('button', { name: messages.itinerary.batch.start, exact: true });
  await start.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await start.tap();
  const selection = page.locator('.trip-batch-bar');
  await selection.waitFor();
  const edge = await selection.evaluate(
    (el) => innerHeight - parseFloat(getComputedStyle(el).bottom)
  );
  assert(edge < bar.y, 'The selection toolbar must stick above the trip controls');
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
  // The shell measures its usable height after the browser has resized text.
  await page.waitForFunction(() => {
    const toolbar = document.querySelector('.trip-batch-bar');
    return toolbar && getComputedStyle(toolbar).position === 'static';
  });
  await selection.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const cancel = selection.getByRole('button', {
    name: messages.itinerary.batch.cancel,
    exact: true,
  });
  await cancel.scrollIntoViewIfNeeded();
  await cancel.tap();
  await selection.waitFor({ state: 'hidden' });
  // Cancel returns focus to the selection trigger on the next frame. Opening
  // the menu before that would dismiss it when the focus moves.
  await page.waitForFunction(
    (id) => document.activeElement?.id === id,
    await start.getAttribute('id')
  );
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));

  await more.tap();
  await page.getByRole('menuitem', { name: messages.trip.moveControlsUp }).tap();
  await page.locator('.trip-space[data-bottom-controls]').waitFor({ state: 'detached' });
  assert((await controls.boundingBox()).y < bar.y);
}

async function checkCardAmounts(card) {
  const aligned = await card.locator('[data-trip-summary]').evaluate((summary) => {
    const { right } = summary.getBoundingClientRect();
    const values = [...summary.querySelectorAll('dd')];
    return (
      values.length > 0 &&
      values.every((value) => {
        // Measure the actual ledger amount, excluding any secondary currency estimate.
        const range = document.createRange();
        range.selectNodeContents(value.firstChild);
        return Math.abs(range.getBoundingClientRect().right - right) <= 1;
      })
    );
  });
  assert(aligned, 'Share and balance must end at the same right edge of the amount column');
}

async function checkPendingSettlement(page) {
  const tab = page.locator('.trip-main-tabs a[href$="/settlement"]');
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
  await tab.scrollIntoViewIfNeeded();
  const before = await tab.boundingBox();
  const background = () => tab.evaluate((el) => getComputedStyle(el).backgroundColor);
  const initialBackground = await background();
  const current = page.locator('.trip-main-tabs a[aria-current="page"]');
  const from = await current.getAttribute('href');
  const underline = (link) => link.evaluate((el) => getComputedStyle(el).borderBottomColor);
  const selected = await underline(current);
  const inactive = await underline(tab);
  assert.notEqual(selected, inactive);
  const resume = await pauseActions(page, page.url());
  // Hold the short tab transition as well as its first read.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  try {
    const preview = page.locator('.trip-space .page-placeholder[data-immediate]');
    const analysis = page.locator('.trip-main-tabs a[href$="/stats"]');
    await analysis.press('Enter');
    await analysis.locator('[role=status]').waitFor();
    assert(
      await preview.evaluate((el) => el.scrollWidth <= el.clientWidth),
      'The group analysis preview overflowed at 320px with 200% text'
    );
    assert.equal(await underline(analysis), selected);

    // A second destination supersedes the first before either read resolves.
    await tab.press('Enter');
    const pending = tab.locator('[role=status]');
    const layout = await checkTabIndicator(pending);
    assert.equal(await analysis.locator('[role=status]').count(), 0);
    assert.equal(await underline(analysis), inactive);
    assert.equal(layout.width, before.width);
    assert.equal(layout.height, before.height);
    assert.notEqual(await background(), initialBackground);
    assert.equal(await current.getAttribute('href'), from);
    assert.equal(await underline(current), inactive);
    assert.equal(await underline(tab), selected);
    // The action and the handoff timer are still blocked. Verify the preview,
    // not just the route's eventual loading state.
    assert.deepEqual(
      await preview.evaluate((el) => [
        getComputedStyle(el.firstElementChild).opacity,
        getComputedStyle(el, '::before').display,
        el.parentElement.getAttribute('aria-hidden'),
        el.parentElement.nextElementSibling.inert,
        getComputedStyle(el.parentElement.nextElementSibling).opacity,
      ]),
      ['1', 'none', 'true', true, '0']
    );
  } finally {
    await page.clock.resume();
    await resume();
  }
  await page.waitForURL('**/settlement');
  await tab.locator('[role=status]').waitFor({ state: 'hidden' });
  assert.equal(await tab.getAttribute('aria-current'), 'page');
  assert.equal(await underline(tab), selected);
  assert.equal(await background(), initialBackground);
  assert.equal(
    await page
      .locator('.trip-tab-progress')
      .evaluate((el) => getComputedStyle(el, '::before').content),
    'none'
  );
}

async function checkLargeCardAmounts(card) {
  // Exercise the same layout with larger amounts without changing the shared ledger fixture.
  const fits = await card.evaluate((original) => {
    const probe = original.cloneNode(true);
    const { width, height } = original.getBoundingClientRect();
    Object.assign(probe.style, { position: 'absolute', width: width + 'px', height: 'auto' });
    const amounts = [...probe.querySelectorAll('[data-trip-summary] dd')];
    amounts[0].firstChild.data = '27,897.92 TWD';
    amounts[1].firstChild.data = '12,879.72 TWD';
    original.after(probe);
    try {
      const shareTop = amounts[0].getBoundingClientRect().top;
      const estimate = document.createElement('span');
      estimate.className = 'block text-xs font-normal';
      estimate.textContent = '≈ 871.81 USD';
      amounts[0].append(estimate);
      return (
        probe.getBoundingClientRect().height === height &&
        amounts[0].getBoundingClientRect().top === shareTop &&
        amounts.every((value) => {
          const label = value.previousElementSibling.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(value.firstChild);
          const amount = range.getBoundingClientRect();
          return (
            amount.top < label.bottom &&
            amount.height <= parseFloat(getComputedStyle(value).lineHeight)
          );
        })
      );
    } finally {
      probe.remove();
    }
  });
  assert(fits, 'An estimate must not move the original amount or grow a card with a balance');
}

async function checkSavedToast(page, message) {
  const toast = page.locator('li:has([toast-close])').filter({ hasText: message });
  await toast.waitFor();
  assert.equal(await toast.evaluate((node) => getComputedStyle(node).animationName), 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  try {
    const fits = await toast.evaluate(async (node) => {
      const inside = () => {
        const { left, right } = node.getBoundingClientRect();
        return left >= 12 && right <= innerWidth - 12 && node.scrollWidth <= node.clientWidth;
      };
      if (!inside()) return false;
      node.querySelector('[toast-close]').click();
      for (let frame = 0; frame < 40 && node.isConnected; frame++) {
        await new Promise(requestAnimationFrame);
        if (node.isConnected && !inside()) return false;
      }
      return true;
    });
    assert(fits, 'Dismissing the saved expense should not clip either edge of the toast');
    await toast.waitFor({ state: 'detached' });
  } finally {
    await page.emulateMedia({ reducedMotion: 'reduce' });
  }
}

async function checkTripCreation(page, db, origin, messages, companion, fixture) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const title = 'Travel with a friend ' + companion.toHexString().slice(-6);
  await page.goto(origin + '/trips');
  await button(messages.trips.createTrip).click();
  await dialog.locator('#name').fill(title);
  await button(messages.trips.create.moreDetails).click();
  await dialog.getByRole('checkbox', { name: '阿明' }).check();
  await button(messages.common.create).click();
  await page.waitForURL(/\/trips\/[a-f0-9]{24}$/);
  assert.equal(await dialog.count(), 0, 'Trip navigation started before the form closed');
  // Verify the itinerary is still interactive after the outgoing list unmounts.
  await button(messages.itinerary.addDay).click();
  const trip = await db.collection('trips').findOne({ name: title });
  assert.equal(new URL(page.url()).pathname, '/trips/' + trip._id);
  assert(trip.members.some((member) => companion.equals(member.user)));
  const dayTitle = page.locator('#day-title');
  await dayTitle.waitFor();
  assert.equal(
    await dayTitle.inputValue(),
    messages.itinerary.dayLabel.replace('{dayNumber}', '1')
  );
  await dayTitle.fill('Arrival');
  await page.locator('button[form="itinerary-day-form"]').click();
  await page.locator('button[id^="itinerary-add-activity-"]').click();
  const name = 'Afternoon walk';
  await dialog.locator('input[id$="-title"]').fill(name);
  const options = button(messages.itinerary.activities.moreOptions);
  assert.equal(await options.getAttribute('aria-expanded'), 'false');
  assert.equal(await dialog.locator('input[id$="-code"]').isVisible(), false);
  const times = dialog.locator('input[type="time"]');
  await times.first().fill('13:45');
  await times.last().fill('09:00');
  assert(await button(messages.common.save).isDisabled());
  await dialog.getByText(messages.itinerary.timing.earlierEnd).waitFor();
  await button(messages.itinerary.timing.keepSameDay).click();
  assert(await button(messages.common.save).isEnabled());
  await times.last().fill('15:30');
  await checkPairedFields(times.first());
  await button(messages.common.save).evaluate((submit) => {
    submit.click();
    submit.click();
  });
  await dialog.waitFor({ state: 'hidden' });
  await page.locator('.itinerary-activity').getByText(name, { exact: true }).waitFor();
  const day = await db.collection('itinerarydays').findOne({ trip: trip._id });
  assert.deepEqual(
    day.activities.map((item) => item.title),
    [name]
  );
  assert.equal(await db.collection('trips').countDocuments({ name: title }), 1);
  await page.goBack();
  assert.equal(
    new URL(page.url()).pathname,
    '/trips',
    'Creation replaced the trip list in history'
  );
  const card = page.locator(`[data-trip-card="${trip._id}"]`);
  await card.getByText(`2 ${messages.trips.members}`, { exact: true }).waitFor();
  await checkCardAmounts(card);

  // Search puts both "Travel with a friend" and "TEST 東京自由行" in regular
  // cards. Compare the empty trip against a real share and balance.
  await page.getByRole('searchbox', { name: messages.trips.searchTrips }).fill('T');
  await page.getByTestId('journey-pass').waitFor({ state: 'hidden' });
  const other = page.locator(`[data-trip-card="${fixture.tripId}"]`);
  await other.locator('[data-trip-summary] dd').nth(1).waitFor();
  assert.equal(await card.locator('[data-trip-summary] dd').count(), 1);
  await checkCardAmounts(other);
  assert.equal((await card.boundingBox()).height, (await other.boundingBox()).height);
  await checkLargeCardAmounts(other);

  await page.setViewportSize({ width: 320, height: 736 });
  const preview = await checkImmediateLayout(page, `${origin}/trips/${trip.hashCode}`);
  const bottomTabs = await page.locator('.app-tabs').boundingBox();
  assert(
    preview.y + preview.height <= bottomTabs.y,
    'The short itinerary preview should fit above the tabs'
  );
  await checkBottomControls(page, messages);
  await checkPendingSettlement(page);
  await page.goto(`${origin}/trips/${trip.hashCode}/checklists`);
  await button(messages.checklist.addList).click();
  const kinds = dialog.locator('.checklist-kinds button');
  await kinds.first().waitFor();
  const sizes = () =>
    kinds.evaluateAll((labels) => labels.map((item) => [item.offsetWidth, item.offsetHeight]));
  const initial = await sizes();
  assert.equal(initial.length, 3);
  assert(initial.every(([w, h]) => Math.abs(w - initial[0][0]) <= 1 && w >= 44 && h >= 44));
  await kinds.nth(1).click();
  await dialog.waitFor({ state: 'hidden' });
  await page
    .getByRole('heading', { name: messages.checklist.kinds.packing, exact: true })
    .waitFor();
  await button(messages.checklist.renameList).waitFor();
  assert.equal(
    await page
      .getByRole('heading', { name: messages.checklist.kinds.packing, exact: true })
      .count(),
    1
  );

  // Secondary routes still show the label first and delay shapes by 300 ms,
  // even with reduced motion. Use a trip ID not yet cached in this context.
  const settings = origin + '/trips/' + fixture.tripId + '/settings';
  const resumeSettings = await pauseActions(page, settings);
  try {
    await page.goto(settings);
    const status = page.locator('.page-placeholder[role=status]:visible');
    await status.waitFor();
    const timing = await status.evaluate((el) => {
      const layout = getComputedStyle(el.firstElementChild);
      const label = getComputedStyle(el, '::after');
      return [
        label.content.includes(el.getAttribute('aria-label')),
        label.animationDelay === layout.animationDelay,
        getComputedStyle(el).opacity,
        getComputedStyle(el, '::before').height,
        layout.animationDelay,
        layout.animationFillMode,
      ];
    });
    assert.deepEqual(timing, [true, true, '1', '2px', '0.3s', 'backwards']);
    await page.waitForFunction(() => {
      const el = document.querySelector('.page-placeholder[role=status]');
      return (
        el &&
        getComputedStyle(el.firstElementChild).opacity === '1' &&
        getComputedStyle(el, '::after').opacity === '0'
      );
    });
  } finally {
    await resumeSettings();
  }
  await page.getByRole('heading', { name: messages.trip.settings, exact: true }).waitFor();

  // The notes tab, unlike trip settings, shows the destination layout immediately.
  await checkImmediateLayout(page, origin + '/trips/' + trip.hashCode + '/notes');
  await page.getByRole('textbox', { name: messages.notes.inputLabel }).waitFor();

  // Newly created trips use the database ID until reopened from their list card.
  const ledger = origin + '/trips/' + trip._id + '/expenses';
  await page.goto(ledger);
  await page.getByText(messages.expense.noExpenses, { exact: true }).waitFor();
  await button(messages.expense.addFirst).waitFor();
  await page.locator('.trip-members-link').waitFor();
  // Hold all new POSTs. A confirmed member can already review both shares
  // and enter an amount without waiting for tags or the switch-trip picker.
  const resumeForm = await pauseActions(page, ledger);
  const amount = dialog.locator('#expense-amount');
  const add = dialog.getByRole('button', { name: messages.expense.add, exact: true });
  try {
    await page.locator('.app-tabs button').click();
    await amount.waitFor();
    assert(await amount.evaluate((el) => document.activeElement === el));
    assert(await add.isDisabled());
    const disabledBackground = await add.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(
      disabledBackground,
      await dialog
        .locator('[value="another"]')
        .evaluate((el) => getComputedStyle(el).backgroundColor)
    );
    assert.equal(
      await dialog.getByText(messages.expense.form.loadingSplit, { exact: true }).count(),
      0
    );
    assert(await dialog.locator('#expense-description').isVisible());
    await dialog
      .locator('button[aria-expanded]')
      .filter({ has: page.locator('time') })
      .waitFor();
    await amount.fill('130');
    assert(await add.isEnabled());
  } finally {
    await resumeForm();
  }
  assert.equal(await dialog.locator('#expense-description').inputValue(), '');
  assert(await amount.evaluate((el) => document.activeElement === el));
  assert.equal(await amount.inputValue(), '130');
  assert.equal(await dialog.locator('#expense-date').count(), 0);
  const selected = await dialog.locator('.expense-ticket[aria-pressed="true"]').innerText();
  const resumeSave = await pauseActions(page, ledger);
  try {
    await add.click();
    await dialog.waitFor({ state: 'hidden' });
    await page.getByText(messages.offline.savingShort, { exact: true }).waitFor();
    assert.match(await page.locator('.trip-summary').innerText(), /65/);
    assert.match(await page.locator('main').innerText(), /130/);
    assert(await page.locator('#expense-search').isVisible());
    assert.equal(await page.getByText(messages.offline.savedExpense, { exact: true }).count(), 0);
  } finally {
    await resumeSave();
  }
  await page.getByText(messages.offline.savedExpense, { exact: true }).first().waitFor();
  await checkSavedToast(page, messages.offline.savedExpense);
  assert.match(await page.locator('.trip-summary').innerText(), /65/);
  const expenses = await db.collection('expenses').find({ trip: trip._id }).toArray();
  assert.equal(expenses.length, 1);
  assert.equal(expenses[0].description, selected.trim());
  assert.equal(expenses[0].amount, 130);
  assert.deepEqual(
    expenses[0].splits.map((split) => split.shareAmount),
    [65, 65]
  );
}

async function checkOfflineBooking(browser, origin, session, { hashCode }, now, eventually) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  const errors = [];
  const url = origin + '/trips/' + hashCode;
  try {
    await context.addCookies([session, { name: 'NEXT_LOCALE', value: 'en', url: origin }]);
    await context.route('**/*', (route) =>
      route
        .request()
        .url()
        .startsWith(origin + '/')
        ? route.continue()
        : route.abort()
    );
    context.on('page', (tab) => tab.on('pageerror', (error) => errors.push(error.message)));
    const tab = await context.newPage();
    await tab.clock.install({ time: now });
    await tab.goto(url);
    await tab.waitForFunction(() => !!navigator.serviceWorker.controller);
    await tab.reload();
    await tab.getByTestId('trip-today').waitFor();
    await tab.getByText(/23:39/).first().waitFor();
    const booking = async (page) => {
      await page.getByRole('button', { name: 'Travel wallet', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('button', { name: /東京晴空塔/ }).click();
      await dialog.getByText('TK999', { exact: true }).waitFor();
      return dialog;
    };
    const dialog = await booking(tab);
    await dialog.getByRole('button', { name: 'Save offline' }).click();
    await dialog.getByRole('button', { name: 'Remove offline copy' }).waitFor();
    await eventually(
      () =>
        tab.evaluate(async () => {
          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open('keyval-store');
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });
          try {
            const values = await new Promise((resolve, reject) => {
              const r = db.transaction('keyval', 'readonly').objectStore('keyval').getAll();
              r.onsuccess = () => resolve(r.result);
              r.onerror = () => reject(r.error);
            });
            return (
              values.some((value) => typeof value === 'string' && value.includes('東京晴空塔')) &&
              !JSON.stringify(values).includes('TK999')
            );
          } finally {
            db.close();
          }
        }),
      'The schedule should persist without the booking reference'
    );
    // A new tab must not rewind the clock to before the copy was saved.
    const resumeAt = await tab.evaluate(() => Date.now());
    await tab.close();
    await context.setOffline(true);
    const offline = await context.newPage();
    await offline.clock.install({ time: resumeAt });
    await offline.goto(url);
    await offline.locator('[data-offline-banner]').waitFor();
    await offline.locator('.trip-space-header').waitFor();
    await offline.evaluate(() => window.scrollTo(0, 120));
    await eventually(
      () =>
        offline.evaluate(() => {
          const notice = document.querySelector('[data-offline-banner]').getBoundingClientRect();
          const header = document.querySelector('.trip-space-header').getBoundingClientRect();
          return notice.bottom <= header.top + 1;
        }),
      'The offline notice must not cover navigation'
    );
    // First open the export picker after going offline, before any PDF chunk was loaded.
    for (const format of ['CSV', 'Markdown', 'JSON']) {
      await offline.getByRole('button', { name: 'Export', exact: true }).click();
      await offline.getByRole('menuitem', { name: new RegExp('^' + format) }).click();
      const dialog = offline.getByRole('dialog');
      const [file] = await Promise.all([
        offline.waitForEvent('download'),
        dialog.getByRole('button', { name: 'Download file' }).click(),
      ]);
      const content = await readFile(await file.path(), 'utf8');
      assert(content.includes('東京晴空塔'));
      assert(!content.includes('TK999'));
      if (format === 'JSON') assert.equal(JSON.parse(content).length, 3);
      await dialog.waitFor({ state: 'hidden' });
    }
    const restored = await booking(offline);
    await restored.getByText(/Showing saved tickets/).waitFor();
    await context.setOffline(false);
    await restored.getByText(/Showing saved tickets/).waitFor({ state: 'hidden' });
    await restored.getByRole('button', { name: 'Remove offline copy' }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

// A sheet can clip a native picker without making the document any wider.
async function checkPairedFields(input) {
  await input.waitFor();
  const result = await input.evaluate(async (field) => {
    // The desktop dialog scales from 95%. Measure the actual hit targets
    // after it opens, even when reduced motion lasts just a single frame.
    const dialog = field.closest('[role="dialog"]');
    if (dialog) await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    const group = field.closest('.paired-fields');
    const bounds = group.getBoundingClientRect();
    const container = group.closest('form, [role="dialog"], main');
    const controls = [
      ...group.querySelectorAll('input:not([aria-hidden="true"]), button[role="combobox"]'),
    ];
    const [first, second] = controls.map((el) => el.getBoundingClientRect());
    return {
      fits: controls.every((el) => {
        const rect = el.getBoundingClientRect();
        const wrapper = el.closest('.native-field');
        if (wrapper) {
          const outer = wrapper.getBoundingClientRect();
          const left = rect.left - outer.left;
          const right = outer.right - rect.right;
          if (
            left < 6 ||
            Math.abs(left - right) > 1 ||
            outer.left < bounds.left - 1 ||
            outer.right > bounds.right + 1
          )
            return false;
        }
        return (
          rect.left >= bounds.left - 1 &&
          rect.right <= bounds.right + 1 &&
          el.scrollWidth <= el.clientWidth + 1
        );
      }),
      spaced: second.left - first.right >= 12 || second.top - first.bottom >= 12,
      visible: bounds.left >= 0 && bounds.right <= window.innerWidth,
      contentFits: container.scrollWidth <= container.clientWidth + 1,
    };
  });
  assert.deepEqual(
    result,
    { fits: true, spaced: true, visible: true, contentFits: true },
    String(input)
  );
}

async function walkTrip(page, { hashCode, dayId, activityId }, messages, eventually, check) {
  const checkTripLinks = async () => {
    const notes = page.locator(`.trip-space a[href="/trips/${hashCode}/notes"]`);
    await notes.waitFor();
    assert.equal(await notes.count(), 1, 'Only one direct link to shared notes');
    assert.equal(await notes.getAttribute('aria-label'), messages.trip.tabs.notes);
    assert(
      await page.locator('.trip-space-title').evaluate((row) => {
        const title = row.querySelector('h1');
        const actions = [...row.querySelectorAll('a, button')].filter((el) => el.offsetWidth);
        return (
          title?.clientWidth > 0 &&
          title.scrollHeight <= parseFloat(getComputedStyle(title).lineHeight) + 1 &&
          row.scrollWidth <= row.clientWidth + 1 &&
          actions.length === 4
        );
      }),
      'Trip titles should leave room for Back, Members, Notes and More on one line'
    );
    assert(
      await page
        .locator('.trip-space-header nav a, .trip-space-title a, .trip-space-title button')
        .evaluateAll((links) =>
          links.every((link) => {
            const box = link.getBoundingClientRect();
            return (
              box.left >= -1 &&
              box.right <= window.innerWidth + 1 &&
              box.width >= 44 &&
              box.height >= 44
            );
          })
        ),
      'Every trip link should fit without scrolling sideways and have a 44px target'
    );
  };
  const trip = page.locator(`a.trip-card-main[href="/trips/${hashCode}"]`);
  await trip.waitFor();
  await check('trips');
  await checkCardAmounts(page.locator('[data-trip-card]').filter({ has: trip }));
  const search = page.getByRole('searchbox', { name: messages.trips.searchTrips });
  const sort = page.getByRole('button', { name: messages.trips.sortAndFilter });
  const a = await search.boundingBox();
  const b = await sort.boundingBox();
  assert(
    (Math.abs(a.y - b.y) < 1 && Math.abs(a.height - b.height) < 1) || b.y >= a.y + a.height,
    'Search and sorting controls must align or stack'
  );
  await page.getByRole('button', { name: messages.trips.createTrip, exact: true }).press('Enter');
  await checkPairedFields(page.locator('#start_date'));
  assert(
    await page.getByRole('button', { name: messages.common.create, exact: true }).isDisabled()
  );
  const calendars = page.locator('.paired-fields button');
  assert.equal(await calendars.count(), 2);
  assert(
    await calendars.evaluateAll((items) =>
      items.every((item) => {
        const rect = item.getBoundingClientRect();
        const field = item.parentElement.querySelector('input[type=text]').getBoundingClientRect();
        return rect.width >= 44 && rect.height >= 44 && rect.right <= field.right;
      })
    ),
    'Both calendar buttons need a 44px target inside their field'
  );
  await page.locator('#start_date').fill('20270122');
  await page.locator('#end_date').fill('2027/01/21');
  assert.equal(await page.locator('#start_date').inputValue(), '2027/01/22');
  assert.equal(await page.locator('#end_date').getAttribute('aria-invalid'), 'true');
  assert.equal(
    await page.locator('#end_date-hint').textContent(),
    messages.trips.create.dateOrder.replace('{date}', '2027/01/22')
  );
  await page.locator('#end_date').fill('2027-01-25');
  assert.equal(await page.locator('#end_date').getAttribute('aria-invalid'), 'false');
  await checkPairedFields(page.locator('#end_date'));
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  assert(
    await page
      .locator('.trip-card button, .trip-card a')
      .evaluateAll((actions) => actions.every((el) => el.scrollWidth <= el.clientWidth + 1)),
    'A trip card action overflows at this text size'
  );
  // Arrive from a scrolled list, where the next page would be partly
  // in view according to the router, but obscured by the sticky header.
  await trip.evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  await trip.press('Enter');
  const today = page.getByTestId('trip-today');
  await today.getByText(/954/).first().waitFor();
  assert(
    await today.evaluate((el) => {
      const header = document.querySelector('.trip-space-header');
      return el.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1;
    }),
    'Focusing the itinerary after navigation must not hide its first section behind the header'
  );
  assert.match(await today.innerText(), /142/);
  assert.doesNotMatch(await today.innerText(), /TK999/);
  // Day two of three. The member has spent 46 of 1,000 with two days still available.
  const pace = today.getByTestId('budget-pace');
  await pace.waitFor();
  assert.match(await today.innerText(), /477/);
  const budget = pace.locator('summary');
  await budget.press('Enter');
  await pace.getByText(messages.budget.paceProjection).waitFor();
  assert.match(await pace.innerText(), /69/);
  await check('today');
  await checkTripLinks();
  await budget.press('Enter');
  const booking = today
    .locator('summary')
    .filter({ hasText: messages.trip.context.todayMode.bookings });
  await booking.press('Enter');
  await today.getByText('TK999').waitFor();
  await booking.press('Enter');
  const target = `itinerary-activity-${dayId}-${activityId}`;
  await today.locator(`a[href="#${target}"]`).first().press('Enter');
  await page.waitForFunction((id) => document.activeElement?.id === id, target);
  const row = page.locator(`#${target}`);
  assert.match(await row.locator('summary').first().innerText(), /42[\s\S]*21/);
  await check('activity');
  assert(
    await page
      .locator('button[data-day] > span')
      .evaluateAll(
        (labels) =>
          labels.length > 0 &&
          labels.every(
            (label) => getComputedStyle(label).color === getComputedStyle(label.parentElement).color
          )
      ),
    'Day labels must switch colors with the selected day'
  );
  assert(
    await page.locator('.trip-space-header').evaluate((header) => {
      if (getComputedStyle(header).position !== 'sticky') return true;
      const rect = header.getBoundingClientRect();
      return rect.top >= -1 && rect.right <= (window.visualViewport?.width ?? innerWidth) + 1;
    }),
    'A sticky header is clipped after scrolling to an activity'
  );
  const action = (label) =>
    row.getByRole('button', { name: label.replace('{title}', '東京晴空塔'), exact: true });
  const { viewActivity, activityDetails, recordFor } = messages.itinerary.activities;
  const details = action(viewActivity);
  await details.press('Enter');
  const preview = page.getByRole('dialog', { name: activityDetails, exact: true });
  await preview.getByText('TK999', { exact: true }).waitFor();
  await eventually(
    () => preview.evaluate((el) => el.contains(document.activeElement)),
    'Activity details did not receive focus'
  );
  await check('details');
  await page.keyboard.press('Escape');
  await eventually(
    () => details.evaluate((el) => el === document.activeElement),
    'Lost focus after closing activity details'
  );
  const record = action(recordFor);
  await record.press('Enter');
  const amount = page.locator('#expense-amount');
  await amount.waitFor();
  assert.equal(await page.locator('#expense-description').inputValue(), '東京晴空塔');
  await amount.scrollIntoViewIfNeeded();
  assert(
    await amount.evaluate(
      (el) => el.getBoundingClientRect().height <= el.closest('form').parentElement.clientHeight
    )
  );
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.locator('#expense-date').count(), 0);
  assert(
    await dialog.locator('.expense-ticket[aria-pressed="true"]').evaluate((el) => {
      const { color, backgroundColor } = getComputedStyle(el);
      const row = el.parentElement.getBoundingClientRect();
      const box = el.getBoundingClientRect();
      return (
        backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        color !== backgroundColor &&
        box.width >= 44 &&
        box.left >= row.left - 1 &&
        box.right <= row.right + 1 &&
        el.querySelector('.ticket-check').getBoundingClientRect().bottom <=
          el.querySelector('[data-travel-icon]').getBoundingClientRect().top + 1
      );
    }),
    'Keep the entire selected category visible, with a contrasting fill and a separate check'
  );
  await dialog
    .getByRole('button', { name: new RegExp(messages.expense.form.splitWith, 'i') })
    .press('Enter');
  await checkPairedFields(dialog.locator('#expense-date'));
  await dialog
    .getByRole('radio', { name: messages.expense.split.amount, exact: true })
    .press('Space');
  const split = dialog.getByRole('spinbutton').first();
  await split.waitFor();
  assert(
    await split.evaluate((el) => {
      const form = el.closest('form');
      const unit = el.nextElementSibling.getBoundingClientRect();
      const bounds = form.getBoundingClientRect();
      return (
        form.scrollWidth <= form.clientWidth &&
        unit.left >= bounds.left - 1 &&
        unit.right <= bounds.right + 1
      );
    }),
    'Split amount or currency is outside the form'
  );
  await check('form');
  const submit = page.locator('button[form="expense-form"]:not([value="another"])');
  await submit.scrollIntoViewIfNeeded();
  assert(
    await submit.evaluate((el) => {
      const button = el.getBoundingClientRect();
      const sheet = el.closest('[role="dialog"]').getBoundingClientRect();
      return button.top >= sheet.top - 1 && button.bottom <= sheet.bottom + 1;
    })
  );
  await page.keyboard.press('Escape');
  await eventually(
    () => record.evaluate((el) => el === document.activeElement),
    'Lost focus after Escape'
  );
  await page.locator('a[href$="/settlement"]:visible').first().press('Enter');
  await page.waitForURL('**/settlement');
  await page.getByText(/142/).first().waitFor();
  await page
    .locator('main')
    .getByText(/NT\$4\b/)
    .first()
    .waitFor();
  await check('settlement');
  await checkTripLinks();
  await page.goBack();
  await today.waitFor();
  await page.locator(`a[href="/trips/${hashCode}/expenses"]:visible`).first().press('Enter');
  const filters = page.getByRole('button', { name: messages.expense.filters, exact: true });
  await filters.waitFor();
  assert(
    await filters.evaluate((button) => {
      const list = button.closest('section').getBoundingClientRect();
      const bar = document
        .querySelector('.trip-summary [role="progressbar"]')
        .getBoundingClientRect();
      return Math.abs(bar.left - list.left) <= 1 && Math.abs(bar.right - list.right) <= 1;
    }),
    'The budget bar must line up with both edges of the expense list'
  );
  const amountInRow = page
    .getByRole('button', { name: /東京夜航/ })
    .getByText('NT$100', { exact: true });
  assert(
    await amountInRow.evaluate((el) => {
      const text = document.createRange();
      text.selectNodeContents(el);
      const bounds = text.getBoundingClientRect();
      const row = el.closest('button').getBoundingClientRect();
      const lines = new Set([...text.getClientRects()].map((rect) => Math.round(rect.top)));
      return lines.size === 1 && bounds.left >= row.left && bounds.right <= row.right;
    }),
    'Keep the expense amount on one line inside its row'
  );
  assert(
    await page.locator('#expense-search').evaluate((el) => {
      const header = document.querySelector('.trip-space-header');
      return el.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1;
    }),
    'The search field must not be hidden behind the header when switching to expenses'
  );
  await checkTripLinks();
  for (const button of [
    filters,
    page.getByRole('button', { name: messages.export.label, exact: true }),
  ]) {
    const target = await button.boundingBox();
    assert(target.width >= 44 && target.height >= 44, 'Filter and export need 44px targets');
  }
  await filters.press('Enter');
  const quick = page.getByRole('group', { name: messages.expense.quickFilters });
  const choices = quick.locator('button[aria-pressed]');
  await choices.last().waitFor();
  const overflow = await choices.first().evaluate((chip) => {
    const row = chip.parentElement;
    return row.scrollWidth > row.clientWidth + 1;
  });
  if (overflow) {
    const next = quick.getByRole('button', { name: messages.expense.nextFilters });
    await next.waitFor();
    assert.equal(
      await choices.first().evaluate((chip) => getComputedStyle(chip.parentElement).maskImage),
      'none',
      'Keep the quick filters visible without compositing a mask over the entire row'
    );
    await next.click();
    assert(await choices.evaluateAll((chips) => chips.includes(document.activeElement)));
    await choices.first().press('End');
    await eventually(
      () =>
        choices.last().evaluate((chip) => {
          const rect = chip.getBoundingClientRect();
          const bounds = chip.parentElement.getBoundingClientRect();
          return (
            document.activeElement === chip &&
            rect.right <= bounds.right + 1 &&
            rect.left >= bounds.left + 43
          );
        }),
      'The last chip must clear the scroll button and keep keyboard focus'
    );
    await quick.getByRole('button', { name: messages.expense.previousFilters }).waitFor();
    await choices.last().press('Home');
  } else {
    assert.equal(await quick.locator('button[aria-controls]').count(), 0);
  }
  assert(
    await page.locator('#filter-participant').evaluate((el) => {
      const bounds = el.parentElement.parentElement.getBoundingClientRect();
      const participant = el.getBoundingClientRect();
      const payer = document.getElementById('filter-payer').getBoundingClientRect();
      return (
        Math.abs(payer.y - participant.y) < 1 || Math.abs(bounds.width - participant.width) < 1
      );
    }),
    'When the participant filter wraps onto its own line it should fill the row'
  );
  await checkPairedFields(page.locator('#filter-date-to'));
  await filters.press('Enter');
  await page.locator(`a[href="/trips/${hashCode}/stats"]:visible`).press('Enter');
  const metric = page.getByText(messages.stats.avgPerPersonPerDay, { exact: true });
  await metric.waitFor();
  assert(
    await metric.evaluate((label) => {
      const amount = label.nextElementSibling;
      return amount.scrollWidth <= amount.clientWidth + 1;
    }),
    'Average spend crosses its card edge'
  );
  const counts = page
    .getByRole('group', { name: messages.stats.metric, exact: true })
    .getByRole('button', { name: messages.stats.countMetric, exact: true });
  await counts.press('Enter');
  assert.equal(await counts.getAttribute('aria-pressed'), 'true');
  await page
    .getByRole('button', { name: new RegExp(messages.category.transportation) })
    .first()
    .press('Enter');
  await page.locator('main time[datetime]').first().waitFor();
  await check('stats');
  await page.goBack();
  await page.waitForURL('**/expenses');
  await page.goBack();
  await today.waitFor();
  await page.goBack();
  await trip.waitFor();
}
