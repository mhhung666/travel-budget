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
  const input = page.getByRole('textbox', { name: '搜尋地點', exact: true });
  assert.equal(await input.getAttribute('placeholder'), '例如 大阪市、白馬村');
  assert.equal(await directory.getAttribute('aria-pressed'), 'true');
  await input.fill('灣仔');
  await input.press('Enter');
  const district = page.getByRole('option', { name: /灣仔/ });
  await district.waitFor();
  assert.equal(await district.getAttribute('aria-disabled'), 'true');
  assert.match(await district.innerText(), /每日地區請選城市或鄉鎮/);
  const city = page.getByRole('option', { name: /^香港/ });
  await city.waitFor();
  assert.equal(await city.getAttribute('aria-disabled'), null);
  await district.press('Enter');
  await input.waitFor();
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

async function verifyOfflineMap(page, origin, pass) {
  const list = page.locator('#map-list');
  const context = page.context();
  await page.goto('about:blank');
  await context.setOffline(true);
  try {
    await page.goto(origin + '/map', { waitUntil: 'domcontentloaded' });
    await page.getByText('離線模式，僅顯示裝置上已保存的資料').waitFor();
    await list.getByRole('heading', { name: /已出發 10 趟/ }).waitFor();
    await list.getByText('93 筆行程日').waitFor();
    await page.locator('.atlas-dot').first().waitFor();
    // Don't let the offline document revalidate in the background.
    await page.goto('about:blank');
  } finally {
    await context.setOffline(false);
  }
  pass('An offline map reload keeps the saved trips, days and markers');
}

// The six new trips are only on the server. Capture the very first summary
// so a mix of new trips and old places cannot pass by quickly disappearing.
async function verifyRestoredMap(page, origin, pass) {
  const list = page.locator('#map-list');
  const probe = await page.addInitScript(() => {
    // WebKit can bypass Playwright routing once the worker controls the page.
    // Hold each read before it reaches the network, without changing its result.
    const send = window.fetch;
    let reads = 0;
    window.fetch = async (...args) => {
      const [input, init] = args;
      if (
        (init?.method ?? input.method) === 'POST' &&
        new URL(input.url ?? input, location.href).pathname === '/map'
      ) {
        if (++reads === 2) window.fetch = send;
        await new Promise((resolve) => {
          window.resumeMapRead = resolve;
        });
      }
      return send(...args);
    };
    const observer = new MutationObserver(() => {
      const summary = document.querySelector('#map-list [aria-live="polite"]');
      if (!summary?.querySelector('h2')) return;
      window.firstMapSummary = summary.textContent;
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await page.goto(origin + '/map', { waitUntil: 'domcontentloaded' });
  await probe.dispose();
  for (const name of ['正在讀取旅行清單…', '正在讀取圖層資料…']) {
    await page.waitForFunction(() => !!window.resumeMapRead);
    assert.equal(await list.count(), 0, 'Do not render the old overview during ' + name);
    assert.equal(await page.locator('.atlas-dot').count(), 0);
    await page.getByRole('status', { name }).waitFor();
    await page.evaluate(() => {
      window.resumeMapRead();
      delete window.resumeMapRead;
    });
  }
  await list.getByText('105 筆行程日').waitFor();
  const first = await page.evaluate(() => window.firstMapSummary);
  assert.match(first, /已出發 16 趟.*105 筆行程日/);
  pass('The first online overview contains both the updated trips and their updated places');
}

// Add a separate year only after the 108-pick migration checks. Two local
// stays, two connections (one in both directions), and two TPE departures.
async function verifyPassages({ db, page, origin, pass }) {
  const { members } = await db.collection('trips').findOne({ name: '華南之旅' });
  const hk = { name: '香港', display_name: '香港', lat: 22.28, lon: 114.17, country_code: 'HK' };
  const airport = {
    name: '桃園國際機場',
    display_name: '桃園國際機場',
    lat: 25.078,
    lon: 121.233,
    country_code: 'TW',
  };
  const meal = (name, id) => ({
    type: 'food',
    title: '用餐',
    location: {
      ...hk,
      name,
      display_name: name + ', Wan Chai District, Hong Kong',
      picker: { osm: 'node:' + id, kind: 'restaurant' },
    },
  });
  const repeat = meal('明寳石餐廳', 10012);
  const macau = {
    name: '澳門',
    display_name: '澳門',
    lat: 22.19,
    lon: 113.54,
    country_code: 'MO',
  };
  const taichung = {
    name: '台中市',
    display_name: '台中市',
    lat: 24.15,
    lon: 120.67,
    country_code: 'TW',
  };
  const flight = (title, location) => ({ type: 'flight', title, location });
  const samples = [
    [
      '一月港島',
      [
        [hk, repeat, meal('早餐店', 10015)],
        [hk, meal('甜點店', 10016)],
      ],
    ],
    [
      '三月港島',
      [
        [hk, repeat],
        [hk, meal('咖啡館', 10017)],
        [hk, meal('茶樓', 10018)],
      ],
    ],
    [
      '曼谷轉機案例',
      [
        [null, flight('桃園出發', airport)],
        [null, flight('CX654 BKK-HKG(MH)', hk), flight('CX408 HKG-TPE(MH)')],
      ],
    ],
    [
      '成都轉機案例',
      [
        [
          null,
          flight('桃園出發', airport),
          flight('CX443 TPE → HKG', hk),
          flight('CX916 HKG → CTU'),
        ],
        [
          null,
          {
            title: '散步',
            type: 'sightseeing',
            location: {
              name: '宽窄巷子',
              display_name: '宽窄巷子, 成都市',
              lat: 30.665,
              lon: 104.055,
              country_code: 'CN',
              picker: { osm: 'way:10013', kind: 'attraction' },
            },
          },
        ],
        [
          null,
          flight('CX987 CTU → HKG'),
          { title: '轉機', location: hk },
          flight('CX402 HKG → TPE', hk),
        ],
      ],
    ],
    ['臺中小旅行', [[taichung]]],
    [
      '陽朔回程',
      [
        [null],
        [null],
        [null],
        [macau],
        [
          taichung,
          { type: 'accommodation', title: '退房', time: '14:00', location: macau },
          { type: 'ground_transport', title: '接駁車', time: '17:00' },
          { ...flight('JX332 MFM → RMQ', macau), time: '19:30', endTime: '21:10' },
        ],
      ],
    ],
  ];
  for (const [index, [name, days]] of samples.entries()) {
    const trip = new mongo.ObjectId();
    const startDate = new Date(Date.UTC(2024, index * 2, 1));
    await db.collection('trips').insertOne({
      _id: trip,
      hashCode: randomUUID().slice(0, 8),
      name,
      members,
      baseCurrency: 'TWD',
      startDate,
      endDate: new Date(+startDate + (days.length - 1) * 86400000),
      createdAt: startDate,
    });
    await db.collection('itinerarydays').insertMany(
      days.map(([location, ...activities], i) => ({
        trip,
        title: 'Day ' + (i + 1),
        dayNumber: i + 1,
        location,
        activities,
        revision: 0,
        createdAt: startDate,
        updatedAt: startDate,
      }))
    );
  }
  await verifyRestoredMap(page, origin, pass);
  const list = page.locator('#map-list');
  const year = page.getByLabel('選擇年份');
  await year.locator('option[value="2024"]').waitFor({ state: 'attached' });
  await year.selectOption('2024');
  const hongKong = list
    .locator('button[data-place]')
    .filter({ hasText: '2 趟 · 5 天 · 轉機 2 趟' });
  await hongKong.tap();
  await page
    .locator('.atlas-pin[title="香港"] .atlas-label')
    .filter({ hasText: '香港 ×2' })
    .waitFor();
  await list.getByText('重遊 · 共 2 趟旅行').waitFor();
  assert.deepEqual(
    (await list.getByRole('link').allInnerTexts()).map((t) => t.split('\n')[0]),
    ['三月港島', '一月港島', '成都轉機案例', '曼谷轉機案例']
  );
  assert.equal(await list.getByText(/^轉機 · 第/).count(), 3);
  assert.doesNotMatch(await list.innerText(), /香港 ×4|重遊 · 共 4 趟|CX443|CX916|HKG|寳/);
  await checkAccessibility(page, 'Mobile stays and transfers', '#map-list');
  const search = list.getByRole('searchbox');
  await search.fill('香港湾仔区');
  await list.getByText('包含 灣仔 · 明寶石餐廳').waitFor();
  await list.getByRole('heading', { name: '已出發 2 趟 · 5 個地點' }).waitFor();
  assert.equal(await list.locator('button[data-place]').count(), 1);
  assert.doesNotMatch(await list.innerText(), /0 城市|0 停留段|0 筆行程日/);
  await search.fill('Yuen Long District');
  await list.getByText(/地區目錄有「元朗」/).waitFor();
  assert.equal(await list.locator('button[data-place]').count(), 0);
  await search.fill('寬窄巷子');
  await list.getByText(/包含 寬窄巷子/).waitFor();
  await list.getByRole('heading', { name: '已出發 1 趟 · 1 個地點' }).waitFor();
  await search.clear();
  assert.match(await list.locator('[data-group="TW"]').innerText(), /僅機場或航班 3 趟/);
  const city = list.locator('button[data-place]').filter({ hasText: '臺中市' });
  await city.tap();
  assert.match(await city.innerText(), /1 趟 · 1 天 · 僅機場或航班 1 趟/);
  await list.getByText('機場或航班 · 第 5 天', { exact: true }).waitFor();
  await list.getByRole('link', { name: /陽朔回程/ }).waitFor();
  await page
    .locator('.atlas-pin[title="臺中市"] .atlas-label')
    .filter({ hasText: /^臺中市$/ })
    .waitFor();
  assert.doesNotMatch(await list.innerText(), /重遊 · 共|JX332|RMQ/);
  pass(
    'Activity search counts venues across trips and a flight home retains its link without a revisit'
  );
  const filter = list.getByRole('button', { name: /排序方式/ });
  await filter.tap();
  await list.getByLabel('地點類型', { exact: true }).selectOption('airports');
  await filter.tap();
  await list.getByText('已出發 2 趟 · 1 座機場').waitFor();
  await list
    .getByText('台灣的「僅機場或航班」共 3 趟。其中 2 趟有相符的機場地點，另 1 趟只有航班紀錄。')
    .waitFor();
  const filteredSheet = page.getByRole('button', { name: /篩選中 · 機場.*收合清單/ });
  await filteredSheet.waitFor();
  await list.locator('button[data-place]').filter({ hasText: '僅機場或航班 2 趟' }).tap();
  assert.equal(await list.getByRole('link').count(), 2);
  assert.ok(await filteredSheet.isVisible());
  assert.doesNotMatch(await list.innerText(), /重遊 · 共|0 城市|0 筆行程日/);
  assert.doesNotMatch(await page.locator('.leaflet-container').innerText(), /×2/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await checkAccessibility(page, 'Mobile airport filter', '#map-list');
  await page.setViewportSize({ width: 1280, height: 800 });
  await list.getByText(/2024 · 機場$/).waitFor();
  await list.getByText('篩選中', { exact: true }).waitFor();
  await filter.click();
  await page.getByRole('button', { name: '計畫', exact: true }).click();
  assert.equal(await filter.getAttribute('aria-expanded'), 'false');
  await page.getByRole('button', { name: '足跡', exact: true }).click();
  await list.getByText('已出發 2 趟 · 1 座機場').waitFor();
  await filter.click();
  assert.equal(await list.getByLabel('地點類型', { exact: true }).inputValue(), 'airports');
  await list.getByRole('button', { name: '清除篩選' }).click();
  assert.equal(await filter.getAttribute('aria-expanded'), 'false');
  assert.equal(await list.getByLabel('地點類型', { exact: true }).count(), 0);
  assert.equal(await list.getByText(/另 1 趟只有航班紀錄/).count(), 0);
  pass(
    'Airport counts explain the flight-only difference, and switching tabs or clearing filters closes the panel'
  );
  await page.getByRole('button', { name: '地圖圖層' }).click();
  await page.getByRole('menuitem', { name: /每日路線/ }).click();
  await list.getByLabel('篩選旅行', { exact: true }).selectOption({ label: '2024 · 陽朔回程' });
  await list.getByText('1 筆行程日', { exact: true }).waitFor();
  await list.getByText('查看 1 段移動').click();
  const home = list.locator('button[data-leg]');
  await home.filter({ hasText: 'JX332' }).waitFor();
  assert.match(await home.innerText(), /澳門國際機場.*臺中國際機場/);
  assert.match(await home.innerText(), /第 5 天 · 2024-11-05 19:30 → 21:10/);
  assert.doesNotMatch(await home.innerText(), /到達日待確認/);
  await list.getByText(/第 5 天「接駁車」起訖資料不足/).waitFor();
  pass(
    'Only local visits count as revisits, connections and airports retain links, and district aliases respect saved evidence'
  );
}

// Keep the no-provider assertion outside the offline cache.
async function verifyLocalAtlas({ browser, origin, token, pass }) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    locale: 'zh-TW',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const tiles = [];
  try {
    await page.context().addCookies([
      { name: 'session', value: token, url: origin, httpOnly: true, sameSite: 'Lax' },
      { name: 'NEXT_LOCALE', value: 'zh', url: origin },
    ]);
    await page.route(
      /^https:\/\/(services\.arcgisonline\.com|tile\.openstreetmap\.org)\//,
      (route) => {
        tiles.push(route.request().url());
        return route.abort();
      }
    );
    await page.goto(origin + '/map');
    const list = page.locator('#map-list');
    const map = page.locator('.leaflet-container');
    const detail = page.getByRole('button', { name: '街道詳圖', exact: true });
    const limit = map.locator('.leaflet-control-zoom-in[aria-disabled="true"]');
    const nearby = map
      .locator('.atlas-city')
      .filter({ hasText: /綿陽市|內江市|遂寧市|德陽市|雅安市/ })
      .first();
    await list.getByRole('searchbox').fill('寬窄巷子');
    await list.locator('button[data-place]').filter({ hasText: '寬窄巷子' }).tap();
    await map.locator('.atlas-pin .is-selected').waitFor();
    await limit.waitFor();
    await nearby.waitFor();
    await map.locator('.atlas-breadcrumb').filter({ hasText: '中國 · 四川省' }).waitFor();
    assert.equal(tiles.length, 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.equal(await detail.count(), 0);
    assert.equal(await map.locator('img.leaflet-tile').count(), 0);
    const caption = map.locator('.atlas-breadcrumb');
    assert.equal(await caption.getAttribute('lang'), 'zh-Hant-TW');
    assert.match(await caption.evaluate((el) => getComputedStyle(el).fontFamily), /PingFang TC/);
    assert.equal(await list.locator('[data-active=true]').count(), 1);
    await page.setViewportSize({ width: 320, height: 740 });
    const year = await page.getByLabel('選擇年份').boundingBox();
    const layers = await page.getByRole('button', { name: '地圖圖層' }).boundingBox();
    assert.ok(year && layers && Math.abs(year.y - layers.y) < 4);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    pass(
      'Chengdu retains Traditional Chinese context and nearby cities at the local zoom ceiling without requesting tiles'
    );
  } finally {
    await page.close();
  }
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
    await page.locator('.atlas-admin1').filter({ hasText: '臺東縣' }).waitFor();
    const hongKong = list.getByRole('button', { name: /包含 沙田 · 灣仔 · 元朗 · 沙田馬場/ });
    assert.match(await hongKong.innerText(), /🇭🇰/u);
    await hongKong.tap();
    await page.locator('.atlas-pin[title="待確認 · 香港"]').waitFor();
    const pinLeaders = page.locator(
      '.travel-atlas .leaflet-overlay-pane path[stroke="currentColor"]'
    );
    assert.equal(await pinLeaders.count(), 0, 'Expanded pins must not draw a line out to sea');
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
    await page
      .getByRole('note')
      .filter({ hasText: '中國 · 日本 · 泰國 · 台灣 · 南韓 · 馬來西亞 · 德國 · 埃及' })
      .waitFor();
    await menu(/每日路線/).tap();
    await list.locator('select[aria-label="篩選旅行"]:focus').waitFor();
    const trip = list.getByLabel('篩選旅行', { exact: true });
    await trip.selectOption({ label: '2026 · 華南之旅' });
    const map = page.locator('.leaflet-container');
    for (const title of ['廣西壯族自治區', '廣東省', '香港', '澳門'])
      await map.getByText(title, { exact: true }).waitFor();
    const gap = /第 5 天 陽朔縣 → 第 6 天 氹仔，待補交通活動/;
    const ignore = list.getByRole('button', { name: /不需補.*陽朔縣.*氹仔/ });
    await list.getByText(gap).waitFor();
    await ignore.tap();
    const dismissed = list.getByText('已略過 1 筆');
    await dismissed.waitFor();
    assert.equal(await ignore.count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    // A fresh context has only the same login and locale, with no shared
    // React Query or IndexedDB cache to hide an unsuccessful server write.
    const desktop = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    try {
      await desktop.context().addCookies(await page.context().cookies(origin));
      await desktop.goto(origin + '/map');
      const rail = desktop.locator('#map-list');
      await rail.getByText('93 筆行程日').waitFor();
      await desktop.getByRole('button', { name: '地圖圖層' }).click();
      await desktop.getByRole('menuitem', { name: /每日路線/ }).click();
      await rail.getByLabel('篩選旅行', { exact: true }).selectOption({ label: '2026 · 華南之旅' });
      await rail.getByText('已略過 1 筆').click();
      await rail.getByRole('button', { name: /恢復提示.*陽朔縣.*氹仔/ }).waitFor();
      assert.equal(await rail.getByRole('button', { name: /不需補.*陽朔縣.*氹仔/ }).count(), 0);
      await checkAccessibility(desktop, 'Saved route reminders', '#map-list');
    } finally {
      await desktop.close();
    }
    await trip.selectOption({ label: '2026 · 泰國自由行' });
    await list.getByText('第 4 天 · 素萬那普國際機場 (BKK)', { exact: true }).waitFor();
    await list.getByText('停留順序', { exact: true }).waitFor();
    await list.getByText(/第 4 天的「素萬那普國際機場」不適合作為每日地區/).waitFor();
    assert.equal(await page.locator('path.atlas-day-route').count(), 0);
    await checkAccessibility(page, 'Mobile daily route', '#map-list');
    await trip.selectOption({ label: '2026 · 華南之旅' });
    await dismissed.tap();
    await list.getByRole('button', { name: /恢復提示.*陽朔縣.*氹仔/ }).tap();
    await ignore.waitFor();
    await dismissed.waitFor({ state: 'detached' });
    pass('A member can dismiss a connection on mobile, review it on desktop and restore it');
    await button('地圖圖層').tap();
    await menu(/城市熱點圖/).tap();
    await list.getByText(/熱力只計/).waitFor();
    await button('地圖圖層').tap();
    await menu(/每日路線/).waitFor();
    assert.equal(await page.getByRole('menuitem').count(), 5);
    await page.keyboard.press('Escape');
    pass(
      'An unmigrated 108-pick map keeps Bangkok, its stay order and missing transport, Hong Kong districts and the Taitung label visible'
    );

    // Playwright WebKit rejects offline document navigation before the worker responds.
    if (browser.browserType().name() === 'chromium') await verifyOfflineMap(page, origin, pass);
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
    await verifyPassages({ db, page, origin, pass });
    await verifyLocalAtlas({ browser, origin, token, pass });
    await verifyActivityRoutes({ db, page, origin, pass });
    await verifyTransportForm({ db, page, origin, pass });
    await verifyTripCardPlaces({ db, page, origin, pass });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyTripCardPlaces({ db, page, origin, pass }) {
  const { members } = await db.collection('trips').findOne({ name: '華南之旅' });
  const trips = ['南部', '滑雪', '未排行程'].map((name) => ({
    _id: new mongo.ObjectId(),
    name,
    hashCode: randomUUID().slice(0, 8),
    members,
    baseCurrency: 'TWD',
    startDate: new Date('2030-02-01'),
    endDate: new Date('2030-02-03'),
    createdAt: new Date('2026-12-01'),
  }));
  trips[1].destinationLocation = {
    name: 'Japan',
    names: { zh: '日本' },
    display_name: 'Japan',
    country_code: 'JP',
    lat: 36,
    lon: 138,
  };
  await db.collection('trips').insertMany(trips);
  const hotel = {
    name: '富豪機場酒店',
    display_name: '富豪機場酒店, 暢達路, 赤鱲角, 香港, 中國',
    country_code: 'CN',
    country: '中國',
    lat: 22.3193,
    lon: 113.934,
    picker: { osm: 'way:811', kind: 'hotel', category: 'tourism', city: '赤鱲角' },
  };
  const plan = new mongo.ObjectId();
  await db.collection('trips').insertOne({
    ...trips[0],
    _id: plan,
    hashCode: randomUUID().slice(0, 8),
    name: '機場過夜',
    destinationLocation: hotel,
    startDate: new Date('2031-03-01'),
    endDate: new Date('2031-03-02'),
  });
  await db.collection('itinerarydays').insertOne({
    trip: plan,
    dayNumber: 1,
    revision: 0,
    title: 'Day 1',
    activities: [
      {
        _id: new mongo.ObjectId(),
        type: 'accommodation',
        title: '入住',
        revision: 0,
        location: {
          ...hotel,
          picker: undefined,
          name: '赤鱲角',
          names: { en: 'Regal Airport Hotel' },
        },
      },
    ],
    createdAt: trips[0].createdAt,
    updatedAt: trips[0].createdAt,
  });
  await db.collection('itinerarydays').insertOne({
    trip: trips[0]._id,
    dayNumber: 2,
    title: 'Day 2',
    location: {
      name: '臺南市',
      display_name: '臺南市, 臺灣',
      country_code: 'TW',
      lat: 22.99,
      lon: 120.2,
      names: { en: 'Tainan' },
      picker: { osm: 'relation:123', kind: 'city' },
    },
    activities: [],
    revision: 0,
    createdAt: trips[0].createdAt,
    updatedAt: trips[0].createdAt,
  });
  await page.goto(origin + '/trips');
  const cards = trips.map(({ _id }) => page.locator('[data-trip-card="' + _id + '"]'));
  const labels = ['行程地區 · 臺南市', '日本', '尚未設定目的地'];
  for (const width of [390, 1920]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1080 });
    for (const [i, card] of cards.entries()) {
      await card.getByText(labels[i], { exact: true }).waitFor();
      assert.doesNotMatch(await card.innerText(), /第\s*2\s*天/);
      assert.ok(
        (await card.locator('.trip-card-main').getAttribute('aria-label')).includes(labels[i])
      );
      assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth));
    }
  }
  const search = page.getByRole('searchbox', { name: '搜尋旅行或目的地' });
  assert.equal(await search.getAttribute('placeholder'), '例如 大阪');
  for (const term of ['台南', 'Tainan']) {
    await search.fill(term);
    await cards[1].waitFor({ state: 'detached' });
    await cards[0].getByText(labels[0], { exact: true }).waitFor();
  }
  const south = await db.collection('trips').findOne({ _id: trips[0]._id });
  assert.equal(south.destinationLocation, undefined);
  pass(
    'Trip cards show and search the first known area without implying that a planned trip has started'
  );
  await page.goto(origin + '/map');
  await page.getByLabel('選擇年份').selectOption('2030');
  const list = page.locator('#map-list');
  await list.getByRole('heading', { name: /計畫中 3 趟/ }).waitFor();
  await page.getByRole('button', { name: '地圖圖層' }).click();
  await page.getByRole('menuitem', { name: /每日路線/ }).click();
  const choice = list.getByLabel('篩選旅行', { exact: true });
  await choice.locator('optgroup[label="計畫中 3 趟"]').waitFor({ state: 'attached' });
  await choice.selectOption({ label: '2030 · 南部' });
  await list.getByRole('heading', { name: /計畫中 1 趟/ }).waitFor();
  await list.getByText('如何計算').click();
  await list.getByText('符合篩選共 1 趟（含已封存）').waitFor();
  await list.getByText('已出發 0 趟 · 計畫中 1 趟').waitFor();
  await page.getByRole('button', { name: '足跡', exact: true }).click();
  await list.getByRole('heading', { name: /已出發 0 趟/ }).waitFor();
  await list.getByText('已出發 0 趟 · 計畫中 3 趟').waitFor();
  pass('The selected year and individual planned trip reconcile with the two status totals');
  await page.goto(origin + '/map');
  await page.getByLabel('選擇年份').selectOption('2031');
  await list.getByRole('heading', { name: /計畫中 1 趟/ }).waitFor();
  const hk = list.locator('button[data-place]').filter({ hasText: '香港' });
  assert.equal(
    await list.getByRole('searchbox', { name: '搜尋地點、區縣或旅行' }).getAttribute('placeholder'),
    '例如 香港、HKG'
  );
  await hk.waitFor();
  assert.match(await hk.innerText(), /🇭🇰.*香港.*富豪機場酒店.*1 趟/s);
  assert.doesNotMatch(await list.innerText(), /🇨🇳|中國/);
  await page.locator('.atlas-pin[title="香港"]').waitFor();
  const filter = list.getByRole('button', { name: /排序方式/ });
  await filter.click();
  await list.getByLabel('地點類型', { exact: true }).selectOption('sights');
  await filter.click();
  const hotelPin = page.locator('.atlas-pin[title="富豪機場酒店"]');
  await hotelPin.waitFor();
  const row = list.locator('button[data-place]').filter({ hasText: '富豪機場酒店' });
  await row.waitFor();
  assert.equal(await row.count(), 1);
  assert.match(await list.innerText(), /🇭🇰.*1 趟/s);
  assert.doesNotMatch(await list.innerText(), /🇨🇳|中國/);
  await row.click();
  await list
    .getByRole('link', { name: /機場過夜/ })
    .first()
    .waitFor();
  assert.equal(
    (await db.collection('trips').findOne({ _id: plan })).destinationLocation.country_code,
    'CN'
  );
  pass(
    'Planned airport lodging, hotel detail, totals and map pins share Hong Kong without rewriting old addresses'
  );
}

// No overnight pins. Exercise both explicit picks and text-only transfers
// without using a city stay as evidence for an intermediate stop.
async function verifyActivityRoutes({ db, page, origin, pass }) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const { members } = await db.collection('trips').findOne({ name: '華南之旅' });
  const fly = (title, time, endTime) => ({ type: 'flight', title, time, endTime, endDayOffset: 0 });
  const terminal = (name, lat, lon, country_code, kind, city, id) => ({
    name,
    lat,
    lon,
    country_code,
    display_name: name + ', ' + city,
    picker: { osm: 'way:' + id, kind, category: kind === 'station' ? 'railway' : 'aeroway', city },
  });
  const tpe = terminal('桃園機場', 25.078, 121.233, 'TW', 'aerodrome', '桃園市', 801);
  const ride = (title, locationName, time, endTime) => ({
    type: 'ground_transport',
    title,
    locationName,
    time,
    endTime,
    endDayOffset: 0,
  });
  const trips = [
    [
      '陽朔交通',
      [
        [
          {
            ...fly('CX101 TPE → HKG', '11:15', '13:10'),
            fromLocation: tpe,
            location: terminal(
              '香港机场 1号航站楼',
              22.312,
              113.935,
              'CN',
              'terminal',
              '香港',
              802
            ),
            ticketDetails: {
              kind: 'flight',
              fields: { from: 'TPE', to: 'HKG', flightNumber: 'CX101' },
            },
          },
          {
            ...ride('G6524', '香港 → 深圳', '14:00', '15:30'),
            fromLocation: terminal(
              '香港西九龙站',
              22.304,
              114.165,
              'CN',
              'station',
              '油尖旺區',
              803
            ),
            location: terminal('深圳北站', 22.6135, 114.025, 'CN', 'station', '龙华区', 804),
            ticketDetails: {
              kind: 'rail',
              fields: { fromStation: '西九龍', toStation: '深圳北', trainNumber: 'G6524' },
            },
          },
          ride('客運', '台中 → 桃園機場', '06:00', '08:30'),
        ],
        [{ ...ride('G321', '深圳北 → 陽朔站', '23:10', '01:10'), endDayOffset: 1 }],
        [],
        [
          ride('G998', '廣州南 → 珠海站', '14:05', '15:10'),
          ride('D128', '陽朔站 → 廣州南', '10:00', '13:15'),
          ride('珠澳接送', '珠海站 → 澳門機場', '16:00', '17:00'),
        ],
        [fly('JX332 MFM → RMQ', '19:30', '21:10')],
      ],
    ],
    [
      '白馬交通',
      [
        [
          fly('BR128 TPE → NGO', '08:05', '11:25'),
          ride('接駁', 'Central Japan International Airport → 信濃大町站', '13:00', '16:00'),
        ],
        [ride('JR 大糸線', '信濃大町站 → 白馬站', '09:10', '09:38')],
        [
          ride('JR 回程', '白馬站 → 松本站', '09:00', '10:00'),
          ride('特急', '松本 → 名古屋中部國際機場', '11:00', '14:00'),
        ],
        [{ ...fly('BR127 NGO → TPE', '17:10', '19:35'), endDayOffset: null }],
      ],
    ],
    [
      '大阪交通',
      [
        [
          {
            ...fly('臺北 → 大阪', '09:30', '13:00'),
            fromLocation: tpe,
            location: terminal(
              '関西国際空港 第2ターミナル',
              34.436,
              135.228,
              'JP',
              'terminal',
              '泉佐野市',
              805
            ),
            ticketDetails: {
              kind: 'flight',
              fields: { from: 'TPE', to: 'KIX', flightNumber: 'BR130' },
            },
          },
          ride('機場快線', '大阪關西機場 → 大阪市', '14:00', '15:00'),
        ],
        [
          {
            ...fly('大阪轉機', '08:00', '09:00'),
            locationName: '伊丹空港 → 羽田空港',
            ticketDetails: { kind: 'flight', fields: { from: 'KIX', to: 'HND' } },
          },
        ],
        [
          ride('機場快線', '大阪 → 関西国際空港', '11:00', '12:00'),
          fly('BR129 KIX → TPE', '14:30', '16:45'),
        ],
      ],
    ],
    [
      '曼谷交通',
      [
        [fly('TPE → BKK', '08:30', '11:00')],
        ['回程', '同班機票'].map((title) => ({
          ...fly(title, '13:10', '17:40'),
          ticketDetails: {
            kind: 'flight',
            fields: { from: 'BKK', to: 'TPE', flightNumber: 'BR202' },
          },
        })),
      ],
    ],
  ];
  for (const [name, days] of trips) {
    const trip = new mongo.ObjectId();
    const startDate = new Date('2023-02-04T00:00:00Z');
    await db.collection('trips').insertOne({
      _id: trip,
      hashCode: randomUUID().slice(0, 8),
      name,
      members,
      baseCurrency: 'TWD',
      startDate,
      endDate: new Date(+startDate + (days.length - 1) * 86400000),
      createdAt: startDate,
    });
    await db.collection('itinerarydays').insertMany(
      days.map((activities, i) => ({
        trip,
        dayNumber: i + 1,
        title: 'Day ' + (i + 1),
        activities: activities.map((a) => ({ ...a, _id: new mongo.ObjectId(), revision: 0 })),
        revision: 0,
        createdAt: startDate,
        updatedAt: startDate,
      }))
    );
  }
  await page.goto(origin + '/map');
  await page.getByLabel('選擇年份').selectOption('2023');
  await page.getByRole('button', { name: '地圖圖層' }).click();
  await page.getByRole('menuitem', { name: /每日路線/ }).click();
  const list = page.locator('#map-list');
  const choice = list.getByLabel('篩選旅行', { exact: true });
  await choice.selectOption({ label: '2023 · 陽朔交通' });
  await list.getByText('查看 8 段移動').waitFor();
  const map = page.locator('.travel-atlas');
  await map.locator('.atlas-direction').nth(7).waitFor();
  assert.equal(await map.locator('path.atlas-day-route.by-air').count(), 2);
  assert.equal(await map.locator('path.atlas-day-route.by-ground').count(), 6);
  await map.locator('path.atlas-transfer').waitFor({ state: 'attached' });
  assert.equal(await map.locator('path.atlas-transfer').count(), 1);
  for (const name of ['香港國際機場', '香港西九龍站', '深圳北站', '廣州南站', '珠海站'])
    await map.locator('.atlas-route-node[title*="' + name + '"]').waitFor();
  const hkg = map
    .locator('.atlas-route-node[title*="HKG"]')
    .getByText('香港 (HKG)', { exact: true });
  const checkConnection = async () => {
    await hkg.waitFor();
    await map.locator('.atlas-route-node[title*="深圳北站"]').getByText('深圳北站').waitFor();
    // Leaflet reprojects the markers after the responsive layout changes.
    // Read both boxes on the same frame, after the labels actually fit.
    await page.waitForFunction(() => {
      const atlas = document.querySelector('.travel-atlas');
      const view = atlas?.getBoundingClientRect();
      if (!view) return false;
      return ['香港 (HKG)', '深圳北站'].every((text) => {
        const label = [...atlas.querySelectorAll('.atlas-route-node > span > span')].find(
          (el) => el.textContent === text
        );
        const box = label?.getBoundingClientRect();
        return (
          box &&
          box.width > 0 &&
          label.scrollWidth <= label.clientWidth &&
          box.left >= view.left &&
          box.right <= view.right &&
          box.top >= view.top &&
          box.bottom <= view.bottom
        );
      });
    });
    assert.equal(await list.getByRole('button', { name: /不需補/ }).count(), 0);
  };
  await checkConnection();
  const overnight = '第 2 天 · 2023-02-05 23:10 → 第 3 天 · 2023-02-06 01:10';
  await map.locator('.atlas-direction[title*="' + overnight + '"]').waitFor();
  await map.locator('.atlas-direction[title*="D128"]').tap();
  const active = list.locator('button[data-leg][aria-pressed=true]');
  await active.filter({ hasText: 'D128' }).waitFor();
  // Both the map selection and the native details toggle can scroll the
  // sheet. The active row must still be readable after both have settled.
  await active.evaluate(async (row) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const panel = row.closest('#map-list').getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    if (rect.top < panel.top || rect.bottom > panel.bottom)
      throw new Error('The selected movement scrolled outside the mobile sheet');
  });
  assert.match(await active.innerText(), /第 4 天 · 2023-02-07 10:00 → 2023-02-07 13:15/);
  await map.locator('.atlas-direction[title*="2023-02-07 10:00 → 2023-02-07 13:15"]').waitFor();
  const buttons = list.locator('button[data-leg]');
  await list.getByText(/轉乘方式未記錄 · 香港國際機場 \(HKG\) → 香港西九龍站/).waitFor();
  assert.match(await buttons.filter({ hasText: 'G6524' }).innerText(), /香港西九龍站 → 深圳北站/);
  assert.ok((await buttons.filter({ hasText: 'G321' }).innerText()).includes(overnight));
  assert.deepEqual(
    (await buttons.allInnerTexts()).map((x) => x.split('\n')[0].split(' · ').at(-1)),
    ['客運', 'CX101 TPE → HKG', 'G6524', 'G321', 'D128', 'G998', '珠澳接送', 'JX332 MFM → RMQ']
  );
  await buttons.filter({ hasText: 'CX101' }).tap();
  await map.locator('.atlas-direction.active[title*="CX101"]').waitFor();
  await map.locator('path.atlas-day-route.active.by-air').waitFor();
  await list.getByText('查看 8 段移動').tap();
  await active.waitFor({ state: 'hidden' });
  await map.locator('.atlas-direction.active[title*="CX101"]').tap();
  await active.filter({ hasText: 'CX101' }).waitFor();
  await checkAccessibility(page, 'Mobile transport list', '#map-list');
  pass(
    'Eight ordered Yangshuo legs include intermediate stations and synchronize map and list selection'
  );
  await active.tap();
  await active.waitFor({ state: 'detached' });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await checkConnection();
  await choice.selectOption({ label: '2023 · 白馬交通' });
  await list.getByText('查看 6 段移動').waitFor();
  await map.locator('.atlas-direction[title*="BR127"]').waitFor();
  assert.equal(await map.locator('.atlas-direction').count(), 6);
  assert.equal(await map.locator('path.atlas-transfer').count(), 0);
  assert.equal(await map.locator('.atlas-route-node[title*="NGO"]').count(), 1);
  assert.equal(await list.getByRole('button', { name: /不需補/ }).count(), 0);
  const flights = await map
    .locator('path.atlas-day-route.by-air')
    .evaluateAll((paths) => paths.map((path) => path.getAttribute('d')));
  assert.equal(flights.length, 2);
  assert.notEqual(flights[0], flights[1]);
  assert.equal(await active.count(), 0);
  await map.locator('.atlas-direction[title*="BR127"]').press('Enter');
  await active.filter({ hasText: 'BR127' }).waitFor();
  assert.match(await active.innerText(), /第 4 天 · 2023-02-07 17:10 → 19:35/);
  assert.doesNotMatch(await list.innerText(), /到達日待確認|待補交通活動/);
  pass(
    'Two separate Hakuba flight arcs, six direction markers and keyboard selection work without any stay pins'
  );
  await choice.selectOption({ label: '2023 · 大阪交通' });
  await list.getByText('查看 4 段移動').waitFor();
  await list.getByText('1 段待核對').waitFor();
  await map.locator('.atlas-direction[title*="BR130"]').waitFor();
  assert.equal(await map.locator('path.atlas-day-route.by-air').count(), 2);
  assert.equal(await map.locator('.atlas-direction').count(), 4);
  assert.equal(await map.locator('.atlas-route-node[title*="KIX"]').count(), 1);
  assert.equal(await map.locator('.atlas-route-node[title*="ITM"]').count(), 0);
  const conflict = list.locator('ol > li[data-pending-leg="2"]').getByRole('note');
  await conflict.getByText('待核對 · 航班', { exact: true }).waitFor();
  await conflict.getByText('2023-02-05 08:00 → 2023-02-05 09:00').waitFor();
  assert.equal(await list.locator('button[data-leg]').count(), 4);
  assert.equal(await list.getByRole('note').filter({ hasText: '大阪轉機' }).count(), 1);
  await conflict.getByText(/關西國際機場 \(KIX\) → .*\(HND\)/).waitFor();
  await conflict.getByText(/出發地.*大阪國際機場 \(ITM\)/).waitFor();
  assert.equal(await list.getByRole('button', { name: /不需補/ }).count(), 1);
  await checkAccessibility(page, 'Disputed route endpoints', '#map-list');
  pass(
    'Osaka aliases share an airport node and a disputed flight shows both airports without a spurious line'
  );
  await choice.selectOption({ label: '2023 · 曼谷交通' });
  await list.getByText('查看 2 段移動').waitFor();
  await map.locator('.atlas-direction[title*="BR202"]').press('Enter');
  await active.filter({ hasText: '同一航班的 2 筆活動合併顯示' }).waitFor();
  assert.equal(await map.locator('path.atlas-day-route.by-air').count(), 2);
  assert.equal(await list.getByRole('button', { name: /不需補/ }).count(), 0);
  await page.getByRole('button', { name: '查看全部足跡' }).click();
  assert.equal(await active.count(), 0);
  pass('Matching tickets produce one Bangkok return, show both activities and reset cleanly');
}

async function verifyTransportForm({ db, page, origin, pass }) {
  await page.setViewportSize({ width: 390, height: 844 });
  const trip = await db.collection('trips').findOne({ name: '花東鐵路' });
  const day = await db.collection('itinerarydays').findOne({ trip: trip._id, dayNumber: 1 });
  await page.goto(origin + '/trips/' + trip.hashCode);
  const add = page.locator('#itinerary-add-activity-' + day._id);
  await add.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await add.tap();
  const dialog = page.getByRole('dialog').filter({ hasText: '新增活動' });
  await dialog.getByLabel('活動名稱（必填）').fill('BR123');
  await dialog.getByRole('button', { name: '更多選項', exact: true }).tap();
  await dialog.getByRole('combobox', { name: '類型', exact: true }).click();
  await page.getByRole('option', { name: '航班', exact: true }).click();
  const save = dialog.getByRole('button', { name: '儲存', exact: true });
  const from = dialog.getByRole('combobox', { name: '出發地', exact: true });
  const to = dialog.getByRole('combobox', { name: '抵達地', exact: true });
  await from.waitFor();
  await to.waitFor();
  assert.equal(await save.isDisabled(), true);
  const route = dialog.getByLabel('找不到選點時，填寫起訖地名');
  await route.fill('TPE-HKG-CTU');
  await dialog.getByText(/每次轉乘請另外新增/).waitFor();
  assert.equal(await save.isDisabled(), true);
  await route.fill('tpe-hkg');
  assert.equal(await save.isEnabled(), true);
  await save.tap();
  await dialog.waitFor({ state: 'hidden' });
  const saved = await db.collection('itinerarydays').findOne({ _id: day._id });
  assert.equal(saved.activities.length, 1);
  assert.equal(saved.activities[0].locationName, 'TPE → HKG');
  await page.goto(origin + '/map');
  await page.getByLabel('選擇年份').selectOption('2025');
  await page.getByRole('button', { name: '地圖圖層' }).tap();
  await page.getByRole('menuitem', { name: /每日路線/ }).tap();
  const list = page.locator('#map-list');
  await list.getByLabel('篩選旅行', { exact: true }).selectOption({ label: '2025 · 花東鐵路' });
  await list.getByText('查看 1 段移動').waitFor();
  await list.getByText(/第 1 天「BR123」抵達香港/).waitFor();
  await page.locator('.atlas-direction.by-air[title*="BR123"]').tap();
  const detail = list.locator('button[data-leg][aria-pressed="true"]');
  await detail.waitFor();
  assert.match(await detail.innerText(), /TPE.*→.*HKG/);
  pass(
    'A mobile transport form rejects a through connection, saves a single normalized pair and shows its arrival warning and leg'
  );
  await page.goto(origin + '/trips/' + trip.hashCode);
  await add.tap();
  await dialog.getByLabel('活動名稱（必填）').fill('CX456');
  await dialog.getByRole('button', { name: '更多選項', exact: true }).tap();
  await dialog.getByRole('combobox', { name: '類型', exact: true }).click();
  await page.getByRole('option', { name: '航班', exact: true }).click();
  for (const [field, query, code] of [
    [from, '香港機場', 'HKG'],
    [to, 'KIX', 'KIX'],
  ]) {
    await field.tap();
    const input = page.getByRole('textbox', { name: '搜尋地點', exact: true });
    assert.equal(await input.getAttribute('placeholder'), '例如 香港機場、HKG');
    assert.equal(
      await page.getByLabel('限定城市（選填）').getAttribute('placeholder'),
      '例如 香港'
    );
    await input.fill(query);
    await input.press('Enter');
    await page.getByText(/內建機場目錄/).waitFor();
    await page.getByRole('option').filter({ hasText: code }).tap();
  }
  await save.tap();
  await dialog.waitFor({ state: 'hidden' });
  const updated = await db.collection('itinerarydays').findOne({ _id: day._id });
  const leg = updated.activities.find((a) => a.title === 'CX456');
  assert.equal(leg.fromLocation.place.id, 'iata:HKG');
  assert.equal(leg.fromLocation.place.countryCode, 'HK');
  assert.equal(leg.location.place.id, 'iata:KIX');
  assert.equal(leg.location.place.type, 'airport');
  pass('The mobile form saves both an airport name and a code from the verified directory');
}
