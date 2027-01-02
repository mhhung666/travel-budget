/** Additional B2 smoke cases run inside the offline harness's owned DB and production PWA. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import mongoose from 'mongoose';
export async function verifyWebLedgerBrowser({
  db,
  page,
  origin,
  userId,
  idbRead,
  cacheKey,
  setConnectivityOffline,
  reloadPage,
  eventually,
  pass,
}) {
  const peer = new mongoose.Types.ObjectId();
  const usdTrip = new mongoose.Types.ObjectId(),
    jpyTrip = new mongoose.Types.ObjectId();
  const expenseId = new mongoose.Types.ObjectId();
  const now = new Date();
  const en = JSON.parse(
    await readFile(new URL('../src/i18n/messages/en.json', import.meta.url), 'utf8')
  );
  await db
    .collection('users')
    .insertOne({ _id: peer, username: 'ledger-peer', displayName: 'Ledger Peer', isVirtual: true });
  const members = [
    { user: userId, role: 'admin', joinedAt: now },
    { user: peer, role: 'member', joinedAt: now },
  ];
  await db.collection('trips').insertMany([
    {
      _id: usdTrip,
      name: 'B2 USD ledger',
      hashCode: 'b2usdtest',
      baseCurrency: 'USD',
      currencySettings: {
        defaultCurrency: 'JPY',
        currencies: [{ code: 'JPY', rate: 0.123456789 }],
      },
      members,
      createdAt: now,
    },
    {
      _id: jpyTrip,
      name: 'B2 JPY ledger',
      hashCode: 'b2jpytest',
      baseCurrency: 'JPY',
      members,
      createdAt: now,
    },
  ]);
  await db.collection('expenses').insertMany([
    {
      _id: expenseId,
      trip: usdTrip,
      baseCurrency: 'USD',
      payer: userId,
      createdBy: userId,
      amount: 20.1,
      originalAmount: 3000,
      currency: 'JPY',
      exchangeRate: 0.006700123456789,
      description: 'B2 foreign metadata',
      category: 'food',
      date: now,
      createdAt: now,
      splits: [
        { user: userId, shareAmount: 8 },
        { user: peer, shareAmount: 12.1 },
      ],
      attachments: [],
      tags: ['keep'],
      itineraryDays: [],
    },
    {
      trip: jpyTrip,
      baseCurrency: 'JPY',
      payer: userId,
      createdBy: userId,
      amount: 0.01,
      originalAmount: 0.01,
      currency: 'JPY',
      exchangeRate: 1,
      description: 'B2 JPY cents',
      category: 'food',
      date: now,
      createdAt: now,
      splits: [
        { user: userId, shareAmount: 0.01 },
        { user: peer, shareAmount: 0 },
      ],
      attachments: [],
      tags: [],
      itineraryDays: [],
    },
  ]);
  for (const endpoint of ['', '/expenses', '/settlement', '/stats']) {
    const old = await page.request.get(`${origin}/api/public/trips/b2usdtest${endpoint}`);
    // B5e removed the v1 share URLs; they must not answer with any data.
    assert.equal(old.status(), 404);
    // Next's 404 page echoes the path, so check for trip data rather than the code.
    const gone = await old.text();
    assert.ok(!gone.includes('B2 USD ledger') && !gone.includes('"ledger"'), 'old URL leaked data');
    const fresh = await page.request.get(
      `${origin}/api/public/v2/trips/b2usdtest${endpoint}?_fresh=b2`
    );
    assert.equal(fresh.status(), 200);
    const body = await fresh.json();
    const data = body.trip ?? body.expenses?.[0] ?? body;
    assert.equal(data.ledger.baseCurrency, 'USD');
    assert.equal(data.ledger.moneyScale, 2);
    assert.equal(data.budget_revision, undefined);
    assert.equal(data.currency_revision, undefined);
  }
  pass('B2 production public v1 routes are gone; v2 returns units without private revisions');
  const url = `${origin}/trips/${usdTrip}/expenses`;
  await page.goto(url);
  await page.getByText('B2 foreign metadata', { exact: true }).waitFor();
  assert.ok((await page.locator('body').innerText()).includes('USD'));
  assert.equal(await page.getByText('NT$20.1', { exact: true }).count(), 0);
  await page.getByText('B2 foreign metadata', { exact: true }).click();
  await page.getByRole('button', { name: en.expense.edit, exact: true }).click();
  assert.equal(await page.locator('#expense-exchange-rate').inputValue(), '0.006700123456789');
  assert.equal(
    await page.locator('#expense-exchange-rate').evaluate((input) => input.checkValidity()),
    true,
    'A historical full-precision rate must not block native form submission'
  );
  await page.locator('#expense-description').fill('B2 response lost edit');
  let dropped = false;
  await page.route(url, async (route) => {
    if (
      !dropped &&
      route.request().method() === 'POST' &&
      (route.request().postData() ?? '').includes('B2 response lost edit')
    ) {
      dropped = true;
      await route.fetch();
      await route.abort('failed');
    } else await route.continue();
  });
  await page.locator('button[form="expense-form"]:not([value="another"])').click();
  await eventually(
    async () =>
      dropped &&
      (await db.collection('expenses').findOne({ _id: expenseId })).description ===
        'B2 response lost edit',
    'B2 metadata edit did not commit upstream'
  );
  // MongoDB can show the commit before route.fetch() resolves. Finish dropping
  // that response before reload cancels the in-flight request.
  await page.unrouteAll({ behavior: 'wait' });
  await page.reload();
  await page.getByRole('button', { name: en.ledger.recover, exact: true }).click();
  const journalKey = `travel-budget-confirmed-v2:${encodeURIComponent(`user:${userId}`)}`;
  await eventually(
    async () =>
      Object.values((await idbRead(journalKey)) ?? {}).some(
        (e) => e.request.operation === 'expense.update' && e.status === 'done'
      ),
    'B2 original UUID was not recovered'
  );
  const saved = await db.collection('expenses').findOne({ _id: expenseId });
  assert.equal(saved.amount, 20.1);
  assert.equal(saved.originalAmount, 3000);
  assert.equal(saved.currency, 'JPY');
  assert.equal(saved.exchangeRate, 0.006700123456789);
  assert.deepEqual(
    saved.splits.map((s) => s.shareAmount),
    [8, 12.1]
  );
  assert.deepEqual(saved.tags, ['keep']);
  assert.equal(
    await db.collection('activitylogs').countDocuments({ trip: usdTrip, type: 'expense_updated' }),
    1
  );
  assert.equal(
    await db
      .collection('mutationrequests')
      .countDocuments({ 'terminal.result.expenseId': String(expenseId) }),
    1
  );
  pass(
    'B2 production metadata edit keeps foreign/non-equal accounting and recovers a lost response once'
  );
  for (const expanded of [true, false]) {
    const description = `FX precise quote expanded=${expanded}`;
    await page.goto(url);
    await page.getByRole('button', { name: en.expense.add, exact: true }).first().click();
    await page.locator('#expense-amount').fill('100.01');
    await page.locator('#expense-description').fill(description);
    // The pinned default quote is valid without truncation, whether mounted or collapsed.
    if (expanded) {
      await page.getByRole('button', { name: en.expense.form.moreSettings, exact: false }).click();
      assert.equal(await page.locator('#expense-exchange-rate').inputValue(), '0.123456789');
      assert.equal(
        await page.locator('#expense-exchange-rate').evaluate((input) => input.checkValidity()),
        true
      );
    }
    await page.locator('button[form="expense-form"]:not([value="another"])').click();
    await page.locator('#expense-description').waitFor({ state: 'hidden' });
    const filter = { trip: usdTrip, description };
    await eventually(
      async () => (await db.collection('expenses').countDocuments(filter)) === 1,
      'Full-precision foreign expense did not commit'
    );
    const created = await db.collection('expenses').findOne(filter);
    assert.equal(created.baseCurrency, 'USD');
    assert.equal(created.currency, 'JPY');
    assert.equal(created.exchangeRate, 0.123456789);
    assert.equal(created.originalAmount, 100.01);
    assert.equal(created.amount, 12.35);
    assert.deepEqual(
      created.splits.map((s) => s.shareAmount),
      [6.18, 6.17]
    );
    pass(`FX production native submit preserves the full quote and shares, expanded=${expanded}`);
  }
  await page.goto(`${origin}/trips/${jpyTrip}/expenses`);
  await page.getByText('B2 JPY cents', { exact: true }).waitFor();
  await page.getByText('¥0.01', { exact: true }).first().waitFor();
  assert.ok((await page.locator('body').innerText()).includes('JPY'));
  assert.equal(await page.getByText('NT$0.01', { exact: true }).count(), 0);
  pass('B2 production PWA displays JPY ledger cents without TWD relabeling');

  // Use an isolated date so other offline and recovery fixtures cannot affect either total.
  const date = '2024-02-29';
  const sample = [
    { trip: usdTrip, baseCurrency: 'USD', amount: 8 },
    { trip: jpyTrip, baseCurrency: 'JPY', amount: 500 },
  ].map(({ trip, baseCurrency, amount }) => ({
    trip,
    baseCurrency,
    amount,
    originalAmount: amount,
    currency: baseCurrency,
    exchangeRate: 1,
    payer: peer,
    createdBy: userId,
    description: 'Currency check ' + baseCurrency,
    category: 'food',
    date: new Date(date),
    createdAt: now,
    splits: [{ user: userId, shareAmount: amount }],
    tags: [],
    attachments: [],
  }));
  await db.collection('expenses').insertMany(sample);
  const stats = `${origin}/stats?start=${date}&end=${date}`;
  const report = en.reportCurrency;
  const waitForTotal = async (total) => {
    await page.getByText(total, { exact: true }).first().waitFor();
    await page.getByText('Currency check USD', { exact: true }).waitFor();
    await page.getByText('Currency check JPY', { exact: true }).waitFor();
  };
  const selectUnit = async (code) => {
    await page
      .locator('#display-currency')
      .getByRole('button', { name: new RegExp(report.title, 'i') })
      .click();
    await page.getByRole('combobox').fill(code);
    await page.getByRole('option', { name: new RegExp('^' + code + ' ') }).click();
    await page.getByText(report.saved.replace('{currency}', code), { exact: true }).waitFor();
  };
  await page.goto(stats);
  await waitForTotal('≈ NT$356');
  await page.getByRole('link', { name: report.inCurrency.replace('{currency}', 'TWD') }).click();
  await selectUnit('USD');
  await page.goto(stats);
  await waitForTotal('≈ $11.13');
  assert.equal(page.url(), stats, 'Hydration must keep the cached document URL');
  await eventually(async () => {
    const cached = await idbRead(cacheKey);
    const queries = cached ? JSON.parse(cached).clientState.queries : [];
    return queries.some(
      ({ queryKey, state }) =>
        queryKey[0] === 'stats' &&
        queryKey[1] === 'USD' &&
        state.data?.pages?.[0]?.items?.length === 2
    );
  }, 'The personal report was not persisted for the selected currency');
  await setConnectivityOffline(true);
  try {
    await reloadPage(page);
    await setConnectivityOffline(true);
    await waitForTotal('≈ $11.13');
    await page.getByText(report.cached.split('{date}')[0], { exact: false }).waitFor();
    assert.equal(await page.getByText('≈ NT$356', { exact: true }).count(), 0);
  } finally {
    await setConnectivityOffline(false);
  }
  await page.goto(stats + '&currency=JPY');
  await page.getByText('Currency check JPY', { exact: true }).waitFor();
  assert.equal(await page.getByText('Currency check USD', { exact: true }).count(), 0);
  await page.getByRole('button', { name: new RegExp(report.allTrips) }).click();
  await waitForTotal('≈ $11.13');
  // An exact single ledger keeps this check independent of live exchange rates.
  await page.goto(stats + '&currency=JPY');
  const details = page.getByRole('region', { name: en.stats.filteredExpenses, exact: true });
  await details.getByText('Currency check JPY', { exact: true }).waitFor();
  await page.evaluate(() => {
    const frames = { busy: false };
    const observer = new MutationObserver(() => {
      if (document.querySelector('#stats-expense-details [aria-busy="true"]')) frames.busy = true;
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-busy'],
    });
    window.finishReportCheck = () => {
      observer.disconnect();
      return frames;
    };
  });
  await page.getByRole('button', { name: en.stats.allTime, exact: true }).click();
  await details.getByText('B2 JPY cents', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.finishReportCheck()), { busy: false });
  assert.equal(await details.getByText('Currency check USD', { exact: true }).count(), 0);
  const chart = page.getByRole('region', { name: en.stats.expenseHistogram, exact: true });
  await chart.scrollIntoViewIfNeeded();
  await eventually(
    async () =>
      chart.evaluate((region) => {
        const bounds = region.getBoundingClientRect();
        const boxes = (selector) =>
          Array.from(region.querySelectorAll(selector), (el) => el.getBoundingClientRect()).filter(
            (box) => box.height > 0
          );
        const bars = boxes('.recharts-bar-rectangle path');
        const ticks = boxes('.recharts-yAxis-tick-labels text, .recharts-yAxis text');
        return (
          bars.some((bar) => bar.height > 120) &&
          bars.every((bar) => bar.top >= bounds.top + 20) &&
          ticks.length >= 2 &&
          ticks.every((tick) => tick.top >= bounds.top && tick.left >= bounds.left - 1)
        );
      }),
    'The long-range chart must leave room for the tallest bar and all Y labels'
  );
  pass(
    'All-time personal report shows the newest rows without a second loading state and keeps the chart in bounds'
  );
  const viewport = page.viewportSize();
  const periods = page.getByRole('toolbar', { name: en.stats.chartData });
  const dates = periods.getByRole('button');
  const amount = 1234567.89;
  await db.collection('expenses').insertOne({
    ...sample[1],
    _id: new mongoose.Types.ObjectId(),
    date: new Date('2022-10-15'),
    description: 'Monthly card width',
    amount,
    originalAmount: amount,
    splits: [{ user: userId, shareAmount: amount }],
  });
  // A short value axis leaves little room for a long first month. Check the
  // rendered text, including the end of a horizontally scrollable plot.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(origin + '/stats?start=2022-10-01&end=2025-08-31&interval=month&currency=JPY');
  await dates.nth(34).waitFor();
  await page.getByRole('button', { name: en.stats.countMetric, exact: true }).click();
  const checkMonths = async (lastMonth = '2025/Aug') => {
    await eventually(
      () =>
        chart.evaluate((region, expectedLast) => {
          const ticks = Array.from(
            region.querySelectorAll('.recharts-xAxis-tick-labels text, .recharts-xAxis text')
          );
          const svg = ticks[0]?.closest('svg')?.getBoundingClientRect();
          if (
            !svg ||
            ticks[0].textContent !== '2022/Oct' ||
            ticks.at(-1).textContent !== expectedLast
          )
            return false;
          const boxes = ticks.map((el) => el.getBoundingClientRect());
          return (
            boxes[0].left >= svg.left &&
            boxes.at(-1).right <= svg.right &&
            boxes.every(
              (box, i) =>
                box.width > 0 &&
                box.bottom <= svg.bottom &&
                (i === 0 || box.left > boxes[i - 1].right)
            )
          );
        }, lastMonth),
      'The first and last month must render in full without overlapping adjacent dates'
    );
  };
  await checkMonths();
  await page.setViewportSize({ width: 390, height: 844 });
  await eventually(
    () => chart.evaluate((el) => el.scrollWidth > el.clientWidth),
    'Expected a scrollable chart'
  );
  await checkMonths();
  await page.getByRole('button', { name: en.stats.amountMetric, exact: true }).click();
  await checkMonths();
  await chart.evaluate((region) => (region.scrollLeft = region.scrollWidth));
  await eventually(
    () =>
      chart.evaluate((region) => {
        const bounds = region.getBoundingClientRect();
        const last = Array.from(
          region.querySelectorAll('.recharts-xAxis-tick-labels text, .recharts-xAxis text')
        ).at(-1);
        const tick = last?.getBoundingClientRect();
        return tick && tick.left >= bounds.left && tick.right <= bounds.right;
      }),
    'The last month must be fully visible when the user scrolls to the end'
  );
  const summary = page.getByRole('region', { name: en.stats.statsSummary });
  const checkAmounts = async () => {
    await dates
      .first()
      .getByText(/1,234,567\.89/)
      .waitFor();
    const fits = (cells) =>
      cells.length > 0 &&
      cells.every((cell) => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const lines = new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top)));
        return lines.size === 1 && cell.scrollWidth <= cell.clientWidth + 1;
      });
    await eventually(
      async () =>
        (await periods.locator('[data-period-value]').evaluateAll(fits)) &&
        (await summary.locator('.tabular-nums').evaluateAll(fits)),
      'Timeline cards and overview amounts must fit on one line without clipping cents'
    );
  };
  await checkAmounts();
  await page.setViewportSize({ width: 1920, height: 1080 });
  await checkAmounts();
  await page.goto(origin + '/stats?start=2022-10-01&end=2024-01-31&interval=month&currency=JPY');
  await dates.nth(15).waitFor();
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await eventually(
      () =>
        chart.evaluate(
          (el) => el.clientWidth <= window.innerWidth && el.scrollWidth === el.clientWidth
        ),
      'A compact 16-month plot should show both dates before any horizontal scrolling'
    );
    await checkMonths('2024/Jan');
    await checkAmounts();
  }
  pass(
    'Monthly spending keeps both edge labels and complete amounts visible on desktop and narrow screens'
  );
  // A month of bars fits on desktop, but its date cards need their own controls.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(origin + '/stats?start=2024-02-01&end=2024-02-29&interval=day&currency=JPY');
  await dates.nth(28).waitFor();
  await page.getByText(en.stats.chartDateScrollHint, { exact: true }).waitFor();
  assert.ok(await chart.evaluate((el) => el.scrollWidth === el.clientWidth));
  assert.equal(await page.getByText(en.stats.chartScrollHint, { exact: true }).count(), 0);
  const earlier = page.getByRole('button', { name: en.stats.chartEarlierPeriods });
  const later = page.getByRole('button', { name: en.stats.chartLaterPeriods });
  const visibleDates = () =>
    periods.evaluate((row) => {
      const bounds = row.getBoundingClientRect();
      const cards = Array.from(row.children, (card) => card.getBoundingClientRect());
      return cards.flatMap(({ left, right }, index) => {
        if (right <= bounds.left + 1 || left >= bounds.right - 1) return [];
        return [left >= bounds.left - 1 && right <= bounds.right + 1 ? index : 'clipped'];
      });
    });
  assert.ok(await earlier.isDisabled());
  const firstPage = await visibleDates();
  assert.ok(firstPage.length > 0 && !firstPage.includes('clipped'));
  await later.click();
  await eventually(() => earlier.isEnabled(), 'The date row must advance');
  const secondPage = await visibleDates();
  assert.equal(secondPage[0], firstPage.length);
  assert.ok(!secondPage.includes('clipped'));
  assert.equal(await periods.locator('[aria-pressed=true]').count(), 0);
  await earlier.click();
  await eventually(() => earlier.isDisabled(), 'The date row must return to its start');
  assert.deepEqual(await visibleDates(), firstPage);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
  await eventually(async () => {
    const visible = await visibleDates();
    return visible.length === 1 && visible[0] === 0;
  }, 'Large text should give the first date the full width of the narrow row');
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await eventually(async () => {
    const visible = await visibleDates();
    return visible.length > 1 && !visible.includes('clipped');
  }, 'Restoring text size should fit multiple whole dates again');
  pass('Date cards page independently and adapt to text size without clipping or filtering');

  // Both intervals overflow at this width. Warm the weekly report before
  // returning to it so remounting a cold placeholder cannot hide stale offsets.
  await page.goto(origin + '/stats?start=2024-01-01&end=2024-12-31&interval=day&currency=JPY');
  const switchInterval = async (name, count) => {
    await page.getByRole('button', { name, exact: true }).click();
    await eventually(async () => (await dates.count()) === count, `Expected ${count} periods`);
    await eventually(
      () =>
        chart.evaluate((region) => {
          const left = region.getBoundingClientRect().left;
          const ticks = region.querySelectorAll(
            '.recharts-yAxis-tick-labels text, .recharts-yAxis text'
          );
          return (
            ticks.length >= 2 &&
            Array.from(ticks).every((tick) => tick.getBoundingClientRect().left >= left - 1)
          );
        }),
      `The ${count}-period chart must keep all value labels inside the viewport`
    );
  };
  await dates.nth(365).waitFor();
  await switchInterval(en.stats.intervalWeek, 53);
  await switchInterval(en.stats.intervalDay, 366);
  await dates.first().press('End');
  const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
  assert.ok(await focused(dates.last()));
  await page.getByText(en.stats.chartKeyboardHint, { exact: true }).waitFor();
  await page.keyboard.press('Tab');
  assert.ok(
    await focused(page.getByRole('button', { name: en.stats.dimensionCategory, exact: true }))
  );
  await page.keyboard.press('Shift+Tab');
  assert.ok(await focused(dates.last()));
  assert.ok(await periods.evaluate((row) => row.scrollLeft > 0));
  await chart.evaluate((region) => (region.scrollLeft = 280));
  assert.ok(await chart.evaluate((region) => region.scrollLeft > 0));
  await switchInterval(en.stats.intervalWeek, 53);
  for (const region of [chart, periods]) {
    assert.ok(
      await region.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollLeft === 0)
    );
  }
  const insight = page
    .getByRole('region', { name: en.stats.travelInsights })
    .getByRole('button')
    .first();
  await insight.press('Enter');
  assert.ok(await focused(page.getByRole('heading', { name: en.stats.filteredExpenses })));
  await page.keyboard.press('Tab');
  assert.ok(await focused(page.getByRole('combobox', { name: en.stats.expenseSort })));
  await page.getByRole('button', { name: en.stats.clearFilters, exact: true }).first().click();
  assert.ok(await focused(insight));
  pass(
    'Keyboard navigation, cached chart offsets and expense detail focus on a narrow leap-year report'
  );

  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(origin + '/settings#display-currency');
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
  await selectUnit('TWD');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
  await page.setViewportSize(viewport);
  for (const row of sample)
    assert.deepEqual(await db.collection('expenses').findOne({ _id: row._id }), row);
  pass(
    'Personal currency: ledger shares, desktop and narrow settings, offline reload and legacy link preserve the source expenses'
  );
}
