/** Exercise member map reads, filters and the actual confirmation action in
 * the offline-browser suite's disposable replica. No geocoder or real users. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { SignJWT } from 'jose';
import { mongo } from 'mongoose';
import { checkAccessibility } from './browser-accessibility.mjs';

async function seed(db, jwtSecret) {
  const id = () => new mongo.ObjectId();
  const stamp = new Date('2025-11-16T00:00:00Z');
  const pick = (name, lat, lon, country_code, display_name = name, names) => ({
    name,
    lat,
    lon,
    country_code,
    display_name,
    ...(names ? { names } : {}),
    placeReview: 'unresolved',
    placeBackfill: '20270101011000',
  });
  const capital = pick('曼谷', 13.752, 100.49, 'TH', 'Bangkok, Thailand', {
    zh: '曼谷',
    en: 'Bangkok',
  });
  const city = pick('Bangkok', 13.71, 100.51, 'TH', 'กรุงเทพมหานคร, ประเทศไทย', {
    zh: '曼谷',
    en: 'Bangkok',
  });
  const airport = pick(
    'Sisa Chorakhe Yai',
    13.681,
    100.747,
    'TH',
    '素万那普国际机场, Sisa Chorakhe Yai, Bang Phli, Thailand',
    { zh: '素万那普国际机场', en: 'Suvarnabhumi Airport' }
  );
  const hk = (name, lat, lon) => pick('香港', lat, lon, 'CN', name + ', 香港, 中國');
  const b = pick('Old pier', 13.71, 100.52, 'TH');
  const trips = [
    ['泰國自由行', capital, [city, city, city, airport, capital]],
    [
      '華南之旅',
      pick('香港', 22.32, 114.17, 'CN'),
      [
        hk('沙田區', 22.385, 114.19),
        hk('灣仔', 22.278, 114.175),
        hk('元朗區', 22.44, 114.02),
        hk('沙田馬場', 22.4, 114.2),
        pick('陽朔縣', 24.78, 110.49, 'CN'),
        pick('氹仔', 22.16, 113.55, 'CN'),
        pick('澳門', 22.19, 113.54, 'CN'),
      ],
    ],
    [
      '日本自由行',
      pick('大阪市', 34.68, 135.5, 'JP'),
      [
        pick('富士河口湖町', 35.5, 138.75, 'JP'),
        pick('忍野村', 35.46, 138.84, 'JP'),
        pick('東京灣', 35.51, 139.87, 'JP'),
        pick('白馬村', 36.69, 137.86, 'JP'),
        pick('松本市', 36.24, 137.97, 'JP'),
        pick('大阪市', 34.68, 135.5, 'JP'),
        pick('堺市', 34.57, 135.48, 'JP'),
        pick('三朝町', 35.4, 133.86, 'JP'),
        pick('中部國際機場', 34.86, 136.81, 'JP'),
      ],
    ],
    ...[
      ['花東鐵路', '台東市', 22.755, 121.14, 'TW'],
      ['南韓散步', '首爾', 37.57, 126.98, 'KR'],
      ['大馬慢遊', '吉隆坡', 3.14, 101.69, 'MY'],
      ['南德自駕', '慕尼黑', 48.137, 11.576, 'DE'],
      ['埃及古文明', '開羅', 30.04, 31.24, 'EG'],
      ['法國之旅', '巴黎', 48.857, 2.352, 'FR'],
    ].map(([trip, ...args]) => [trip, pick(...args), Array(12).fill(pick(...args))]),
    [
      '待確認行程',
      b,
      [
        b,
        b,
        pick('山裡小村', 13.77, 100.54, 'TH'),
        pick('Island Airport', 13.74, 100.49, 'TH'),
        pick('香港', 22.28, 114.17, 'CN', '灣仔, 香港', { zh: '灣仔', en: 'Hong Kong' }),
      ],
    ],
  ];
  const count = trips.reduce((n, t) => n + 1 + t[2].length, 0);
  assert.equal(count, 108);
  const user = id(),
    username = 'map-check-' + String(user).slice(-6);
  await db.collection('users').insertOne({
    _id: user,
    username,
    displayName: '地圖測試',
    email: username + '@example.invalid',
    notifyByEmail: false,
    isVirtual: false,
    createdAt: stamp,
    locale: 'zh',
  });
  const members = [{ user, role: 'admin', joinedAt: stamp, archivedAt: null, budget: null }];
  let pendingTrip;
  for (const [i, [name, destinationLocation, points]] of trips.entries()) {
    const trip = id(),
      hashCode = randomUUID().replaceAll('-', '').slice(0, 8);
    const startDate = new Date(Date.UTC(2025 + Number(i < 2), i < 2 ? 6 - i : 11 - i, 1)),
      endDate = new Date(+startDate + (points.length - 1) * 86400000);
    if (i === trips.length - 1) pendingTrip = trip;
    await db.collection('trips').insertOne({
      _id: trip,
      name,
      destinationLocation,
      hashCode,
      description: '',
      members,
      baseCurrency: 'TWD',
      startDate,
      endDate,
      createdAt: stamp,
      currencySettings: null,
    });
    await db.collection('itinerarydays').insertMany(
      points.map((location, n) => ({
        _id: id(),
        trip,
        dayNumber: n + 1,
        revision: 0,
        location,
        title: 'Day ' + (n + 1),
        content: '',
        activities: [],
        createdAt: stamp,
        updatedAt: stamp,
      }))
    );
  }
  const token = await new SignJWT({ userId: String(user), username })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(new TextEncoder().encode(jwtSecret));
  return { token, pendingTrip };
}

async function verifyMapNavigation(page, origin, pass) {
  await page.setViewportSize({ width: 1320, height: 820 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto(origin + '/map');
  const list = page.locator('#map-list');
  const fit = page.getByRole('button', { name: '查看全部足跡', exact: true });
  const paris = page.locator('.atlas-pin[title="巴黎"]');
  const active = list.locator('[data-active="true"]');
  const checkVisible = () =>
    page.waitForFunction(() => {
      const rail = document.querySelector('#map-list')?.getBoundingClientRect();
      const selection = document
        .querySelector('#map-list [data-active="true"]')
        ?.getBoundingClientRect();
      return rail && selection && selection.top >= rail.top && selection.bottom <= rail.bottom;
    });
  await paris.waitFor();
  await list.getByText('全部收合').click();
  await page.getByRole('button', { name: '收合清單', exact: true }).click();
  await paris.press('Enter');
  await checkVisible();
  assert.match(await active.innerText(), /巴黎/);
  await fit.click();
  await page.locator('.atlas-pin:has(.is-group)').first().click();
  await checkVisible();
  assert.ok((await active.count()) > 1);
  await fit.click();
  await list.getByText('全部展開').click();
  assert.equal(
    await list.locator('[data-group="admin:JP-27"]').getAttribute('aria-expanded'),
    'true'
  );
  await list.locator('[data-group="admin:JP-27"]').click();
  await page.locator('.atlas-breadcrumb').filter({ hasText: '大阪府' }).waitFor();
  assert.equal(await active.count(), 2);
  const cities = (await active.allInnerTexts()).join(' ');
  assert.match(cities, /大阪市/);
  assert.match(cities, /堺市/);
  await list.locator('button[data-place]').filter({ hasText: '曼谷' }).click();
  // Interrupt an actual flyTo frame. The former stop() queued a second zoom
  // which replaced the correct overview several frames after it was drawn.
  await page.waitForTimeout(120);
  await fit.click();
  await page.waitForTimeout(600);
  await paris.waitFor();
  await page.locator('.atlas-pin[title="首爾"]').waitFor();
  assert.equal(await active.count(), 0);
  assert.equal(
    await page.locator('.leaflet-control-zoom-in').getAttribute('aria-disabled'),
    'false'
  );
  pass(
    'Keyboard markers, clusters and province rows synchronize the rail and a mid-flight reset retains all footprints'
  );
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await list.locator('button[data-place]').filter({ hasText: '臺東市' }).click();
  const center = page.locator('.atlas-breadcrumb');
  await center.filter({ hasText: '臺東縣' }).waitFor();
  const map = await page.locator('.travel-atlas').boundingBox();
  assert.ok(map);
  await page.mouse.move(map.x + map.width * 0.75, map.y + map.height / 2);
  await page.mouse.down();
  // Drag the center out over the ocean and check before releasing the mouse.
  await page.mouse.move(map.x + map.width / 4, map.y + map.height / 2, { steps: 8 });
  await center.waitFor({ state: 'hidden', timeout: 3000 });
  await page.mouse.up();
  await fit.click();
  await paris.waitFor();
  pass(
    'The center caption follows a drag without assigning coordinates or a nearby province to the sea'
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: /收合清單/ }).tap();
  await page.locator('.atlas-pin:has(.is-group)').first().tap();
  await checkVisible();
  assert.ok((await active.count()) > 1);
  await fit.tap();
  await page.locator('.atlas-pin:has(.is-group)').first().waitFor();
  assert.equal(await active.count(), 0);
  pass('A touch on a cluster opens the collapsed mobile sheet and reveals its selected rows');
}

async function verifyDayDirectory({ db, page, origin, pass }) {
  const trip = await db.collection('trips').findOne({ name: '花東鐵路' });
  const field = page.getByRole('combobox', { name: '本日地點', exact: true });
  const edit = async () => {
    const settings = page.getByRole('button', { name: '本日設定', exact: true }).first();
    // Keep the day header clear of the fixed bottom tabs and sticky trip summary.
    await settings.evaluate((node) =>
      node.scrollIntoView({ block: 'center', behavior: 'instant' })
    );
    await settings.tap();
    await page.getByRole('menuitem', { name: '編輯本日資訊' }).tap();
    await field.waitFor();
  };
  await page.goto(origin + '/trips/' + trip.hashCode);
  await edit();
  await field.tap();
  const directory = page.getByRole('button', { name: '地區目錄' });
  const input = page.getByRole('textbox', { name: '搜尋地點...' });
  assert.equal(await directory.getAttribute('aria-pressed'), 'true');
  await input.fill('東港');
  await input.press('Enter');
  const option = page.getByRole('option', { name: /東港鎮/ });
  await option.waitFor();
  assert.match(await option.innerText(), /屏東縣 · TW/);
  await checkAccessibility(page, 'Daily area suggestions', '[role="listbox"]');
  await option.tap();
  assert.match(await field.innerText(), /東港鎮/);
  await page.locator('button[form="itinerary-day-form"]').tap();
  await field.waitFor({ state: 'hidden' });
  await page.reload();
  await edit();
  assert.match(await field.innerText(), /東港鎮/);
  const day = await db.collection('itinerarydays').findOne({ trip: trip._id, dayNumber: 1 });
  assert.equal(day.location.place.id, 'tw:10013030');
  assert.equal(day.location.place.admin1.id, 'admin:TW-PIF');
  await page.goto(origin + '/map');
  await page.locator('.atlas-dot').first().waitFor();
  // The overview groups towns with no verified parent city under their
  // county. The town filter exposes the original pick at its own coordinates.
  const list = page.locator('#map-list');
  const county = list.locator('[data-place="past/admin:TW-PIF"]');
  assert.match(await county.innerText(), /包含 東港鎮/);
  await county.tap();
  await page.locator('.atlas-pin[title="屏東縣"] .is-selected').waitFor();
  assert.equal(await county.getAttribute('data-active'), 'true');
  await list.getByRole('button', { name: /排序方式/ }).tap();
  await list.getByLabel('地點類型', { exact: true }).selectOption('towns');
  const row = list.locator('[data-place="past/tw:10013030"]');
  await row.tap();
  await page.locator('.atlas-pin[title="東港鎮"] .is-selected').waitFor();
  assert.equal(await row.getAttribute('data-active'), 'true');
  pass('A day directory pick survives a reload and points to the selected township on the map');
}

export async function verifyTravelMapBrowser({ db, browser, origin, jwtSecret, pass }) {
  const { token, pendingTrip } = await seed(db, jwtSecret);
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'zh-TW',
    reducedMotion: 'reduce',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.context().addCookies([
      { name: 'session', value: token, url: origin, httpOnly: true, sameSite: 'Lax' },
      { name: 'NEXT_LOCALE', value: 'zh', url: origin },
    ]);
    const list = page.locator('#map-list');
    const button = (name) => page.getByRole('button', { name, exact: true });
    const menu = (name) => page.getByRole('menuitem', { name });
    const bangkok = list.locator('button[data-place]').filter({ hasText: '曼谷' });
    const queue = page.locator('#map-review');
    const open = async () => {
      await page.goto(origin + '/map');
      await list.getByText('93 筆行程日').waitFor();
      await page.locator('.atlas-dot').first().waitFor();
      assert.equal(await bangkok.count(), 1);
    };
    await verifyMapNavigation(page, origin, pass);
    await open();
    assert.match(await bangkok.innerText(), /4 天 · 2 段停留/);
    await list.getByRole('button', { name: /臺東市/ }).tap();
    await page.locator('.atlas-breadcrumb').filter({ hasText: '臺東縣' }).waitFor();
    await page.locator('.leaflet-control-zoom-in').tap();
    await page.locator('.atlas-admin1').filter({ hasText: '臺東縣' }).waitFor();
    const hongKong = list.getByRole('button', { name: /包含 沙田 · 灣仔 · 元朗 · 沙田馬場/ });
    assert.match(await hongKong.innerText(), /🇭🇰/u);
    await hongKong.tap();
    await page.locator('.atlas-pin[title="待確認 · 香港"]').waitFor();
    const hkLabels = page
      .locator('.atlas-label, .atlas-reference, .atlas-breadcrumb')
      .filter({ hasText: /^香港$/ });
    assert.equal(await hkLabels.count(), 1);
    await list.getByText('第 1 天', { exact: true }).waitFor();
    assert.match(
      await list.innerText(),
      /沙田\s*區縣\s*第 1 天[\s\S]*灣仔\s*區縣\s*第 2 天[\s\S]*元朗\s*區縣\s*第 3 天/
    );
    await button('地圖圖層').tap();
    await menu(/每日路線/).waitFor();
    assert.equal(await page.getByRole('menuitem').count(), 5);
    await page.getByRole('note').filter({ hasText: '南韓 · 馬來西亞 · 德國 · 埃及' }).waitFor();
    await menu(/每日路線/).tap();
    await list.locator('select[aria-label="篩選旅行"]:focus').waitFor();
    const trip = list.getByLabel('篩選旅行', { exact: true });
    await trip.selectOption({ label: '2026 · 華南之旅' });
    const map = page.locator('.leaflet-container');
    for (const title of ['廣西壯族自治區', '廣東省', '香港', '澳門'])
      await map.getByText(title, { exact: true }).waitFor();
    await trip.selectOption({ label: '2026 · 泰國自由行' });
    await page.locator('path.atlas-day-route').first().waitFor({ state: 'attached' });
    await list.getByText('查看 2 段移動').tap();
    await list.getByText('第 3 天 曼谷 → 第 4 天 素萬那普國際機場').waitFor();
    await checkAccessibility(page, 'Mobile daily route', '#map-list');
    await button('地圖圖層').tap();
    await menu(/城市熱點圖/).tap();
    await list.getByText(/熱力只計/).waitFor();
    await button('地圖圖層').tap();
    await menu(/每日路線/).waitFor();
    assert.equal(await page.getByRole('menuitem').count(), 5);
    await page.keyboard.press('Escape');
    pass(
      'An unmigrated 108-pick map keeps Bangkok, its two moves, Hong Kong districts and the Taitung label visible'
    );

    await open();
    await list.getByRole('button', { name: /排序方式/ }).tap();
    const types = list.getByLabel('地點類型', { exact: true });
    const places = list.locator('button[data-place]');
    await types.selectOption('towns');
    for (const town of ['富士河口湖町', '忍野村', '白馬村', '三朝町', '陽朔縣', '氹仔'])
      await places.filter({ hasText: town }).waitFor();
    await types.selectOption('sights');
    await places.filter({ hasText: '東京灣' }).waitFor();
    await types.selectOption('airports');
    await places.filter({ hasText: '中部國際機場' }).waitFor();
    await places.filter({ hasText: '素萬那普國際機場' }).waitFor();
    assert.equal(await places.count(), 2);
    await queue.locator('summary').tap();
    assert.equal(await queue.locator('button[aria-pressed]').count(), 1);
    assert.match(await queue.innerText(), /Island Airport/);
    assert.doesNotMatch(await queue.innerText(), /Old pier|山裡小村/);
    await types.selectOption('all');
    await list.getByLabel('排序方式', { exact: true }).selectOption('days');
    const countries = list.locator('button[data-group]:not([data-group^="admin:"])');
    const weights = (await countries.allInnerTexts()).map((text) =>
      Number(text.match(/(\d+) 天/)?.[1])
    );
    assert.ok(weights.length > 3 && weights.every(Number.isFinite));
    assert.deepEqual(
      weights,
      [...weights].sort((a, b) => b - a)
    );
    assert.match(await queue.locator('button[aria-pressed]').first().innerText(), /Old pier/);
    await list.getByLabel('排序方式', { exact: true }).selectOption('name');
    const titles = await countries.locator('span.flex-1').allInnerTexts();
    assert.equal(titles.length, weights.length);
    assert.deepEqual(titles, [...titles].sort(new Intl.Collator('zh-TW').compare));
    assert.match(await queue.locator('button[aria-pressed]').first().innerText(), /山裡小村/);
    await button('待確認 6 筆').tap();
    await button('全選可直接保留的地點').tap();
    assert.equal(await button('確認所選 5 筆').isEnabled(), true);
    await checkAccessibility(page, 'Map review queue', '#map-list');
    await page.getByLabel('確認「香港」的地點').selectOption('hk:wan-chai');
    await button('確認所選 6 筆').tap();
    await queue.waitFor({ state: 'detached' });
    await list.getByText('98 筆行程日').waitFor();
    await page.reload();
    await list.getByText('98 筆行程日').waitFor();
    assert.equal(await bangkok.count(), 1);
    assert.match(await bangkok.innerText(), /8 天/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    const saved = await db
      .collection('itinerarydays')
      .find({ trip: pendingTrip })
      .sort({ dayNumber: 1 })
      .toArray();
    assert.equal(saved.length, 5);
    assert.ok(saved.every((d) => d.revision === 1 && d.location.place && !d.location.placeReview));
    assert.equal(saved[4].location.place.id, 'hk:wan-chai');
    assert.equal(saved[4].location.country_code, 'CN');
    pass(
      'Pending pins respect type and sort, bulk confirmation persists and Bangkok remains a single combined row'
    );
    await verifyDayDirectory({ db, page, origin, pass });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}
