/** Production-browser regression. Creates only disposable local Docker/DB/browser state. */
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { chromium, devices, webkit } from 'playwright';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { SignJWT } from 'jose';
import { createLocalMailbox } from './local-mailbox.mjs';
import { verifyFriendsBrowser } from './verify-friends-browser.mjs';
import { up as migrateFriendInvitations } from '../migrations/20270102120000-friend-invitations.js';
import { verifyEmailBrowser } from './verify-email-browser.mjs';
import { checkAccessibility } from './browser-accessibility.mjs';
import { verifyWebLedgerBrowser } from './verify-web-ledger-browser.mjs';
import { verifyTravelMapBrowser } from './verify-travel-map-browser.mjs';
import {
  checkShortTripPreview,
  checkSlowMap,
  verifyItineraryLedgerBrowser,
} from './verify-itinerary-ledger-browser.mjs';
import { up as migrateDeletions } from '../migrations/20261229173000-account-deletion-receipts.js';
import { up as migrateRequests } from '../migrations/20260912160000-expense-create-requests.js';

const exec = promisify(execFile);
const runId = randomUUID().replaceAll('-', '');
const container = `tb-offline-${runId}`;
const dbName = `tb_offline_${runId}`;
const artifacts = await mkdtemp(join(tmpdir(), 'travel-budget-offline-'));
const results = [];
let dockerCreated = false;
let mongo;
let nativeMongo;
let app;
let mailbox;
let browser;
let page;
let appLog = '';
async function eventually(check, message, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      if (!/Execution context was destroyed/.test(error.message)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(message);
}
async function reloadPage(tab) {
  try {
    await tab.reload();
  } catch (error) {
    if (!error.message.includes('net::ERR_ABORTED')) throw error;
    // A final Server Action refresh can supersede navigation; require a completed reload.
    await tab.goto(tab.url());
  }
}
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function pass(name) {
  results.push(name);
  console.log(`PASS ${name}`);
}

async function verifyGuestMapAndDemo(browser, origin) {
  const tab = await browser.newPage({
    viewport: { width: 320, height: 736 },
    colorScheme: 'light',
    reducedMotion: 'reduce',
  });
  try {
    await tab.context().addCookies([{ name: 'NEXT_LOCALE', value: 'zh', url: origin }]);
    await tab.goto(origin + '/map');
    const login = tab.locator('main a[href="/login?redirect=%2Fmap"]');
    await login.hover();
    await checkAccessibility(tab, 'Guest map sign-in', 'main');
    await login.click();
    const demo = tab.getByRole('button', { name: '免註冊，先逛逛東京示範旅行' });
    await demo.waitFor();
    assert.equal(new URL(tab.url()).searchParams.get('redirect'), '/map');
    await tab.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth), 320);
    await demo.click();
    const next = tab.getByTestId('demo-next');
    for (let step = 0; step < 3; step++) await next.click();
    await next.hover();
    await checkAccessibility(tab, 'Tokyo demo registration', '[role="dialog"]');
    await tab.getByRole('button', { name: '從頭看示範' }).click();
    await tab.getByRole('button', { name: '離開示範' }).click();
    assert.equal(new URL(tab.url()).searchParams.get('redirect'), '/map');
    pass('Guest sign-in preserves the map destination through the Tokyo demo at 200% text');
  } finally {
    await tab.close();
  }
}

async function verifyPublicGuides(safari, home) {
  const context = await safari.newContext({
    ...devices['iPhone 15'],
    viewport: { width: 320, height: 736 },
  });
  try {
    const tab = await context.newPage();
    const errors = [];
    tab.on('pageerror', (error) => errors.push(error.message));
    const titles = new Set();
    for (const [locale, language] of [
      ['zh', 'zh-Hant'],
      ['zh-CN', 'zh-CN'],
      ['en', 'en'],
      ['jp', 'ja'],
    ]) {
      await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: home }]);
      await tab.goto(home);
      const heading = async (path) => tab.locator('footer a[href="/' + path + '"]').innerText();
      const privacy = await heading('privacy');
      const usage = await heading('terms');
      for (const [route, title] of [
        ['privacy', privacy],
        ['terms', usage],
      ]) {
        await tab.locator('footer a[href="/' + route + '"]').click();
        await tab.waitForURL(home + route);
        await tab.getByRole('heading', { name: title, level: 1, exact: true }).waitFor();
        // Next can stream the localized metadata after the heading is visible.
        await eventually(
          async () => (await tab.title()).startsWith(title + ' · '),
          `Missing ${locale} page title for /${route}: ${title}`,
          5000
        );
        assert.equal(await tab.locator('html').getAttribute('lang'), language);
        titles.add(title);
        const width = await tab.evaluate(async () => {
          document.documentElement.style.fontSize = '200%';
          await document.fonts.ready;
          const login = document.querySelector('header a[href="/login"]');
          if (!login || login.getBoundingClientRect().height > 60)
            throw new Error('Header sign-in action must fit on one line');
          return document.documentElement.scrollWidth;
        });
        assert.equal(
          width,
          320,
          'Guide should fit narrow screens with large type: ' + route + ' ' + locale
        );
        await checkAccessibility(tab, locale + ' ' + route);
        await tab.evaluate(() => document.documentElement.style.removeProperty('font-size'));
      }
    }
    assert.equal(titles.size, 8);
    assert.deepEqual(errors, []);
    assert.equal(
      (await context.cookies()).some((cookie) => cookie.name === 'session'),
      false
    );
    pass(
      'WebKit guests can open the privacy and usage guides in four languages at 320px and 200% text'
    );
  } finally {
    await context.close();
  }
}

async function verifyWebKitLogin(port, password, userId, db, origin) {
  // WebKit accepts Secure cookies on localhost but not on the HTTP IP literal.
  const home = `http://localhost:${port}/`;
  const safari = await webkit.launch();
  try {
    await verifyPublicGuides(safari, home);
    const sessionContext = await safari.newContext(devices['iPhone 15']);
    const tab = await sessionContext.newPage();
    await tab.context().addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: home }]);
    const errors = [];
    const documents = [];
    const changes = [];
    let assistantReads = 0;
    const sessionUrl = new URL('/session', home).href;
    const verifySessionChange = async (index) => {
      assert.deepEqual(errors, []);
      assert.equal(changes.length, index + 1);
      const request = changes[index];
      assert.equal(request.failure(), null, 'Navigation interrupted the session request');
      const response = await request.response();
      assert.equal(response?.status(), 204);
      assert.equal(await response.finished(), null);
      assert.match(response.headers()['cache-control'], /no-store/);
      assert.equal(
        await tab.evaluate(async (url) => !!(await caches.match(url)), sessionUrl),
        false
      );
    };
    tab.on('pageerror', (error) => errors.push(error.message));
    await tab.goto(home);
    await tab.waitForFunction(() => !!navigator.serviceWorker.controller);
    await tab.evaluate(async () => {
      const pages = await caches.open('others');
      await pages.put('/settings', new Response('previous account'));
    });
    tab.on('request', (request) => {
      if (request.isNavigationRequest()) documents.push(request.url());
      if (request.method() === 'POST' && request.url() === sessionUrl) changes.push(request);
      if (request.method() === 'GET' && new URL(request.url()).pathname === '/settings/assistants')
        assistantReads++;
    });
    await tab.locator('#username').fill('offline-fixture');
    await tab.locator('#password').fill(password);
    await tab.locator('form:has(#username) button[type=submit]').click();
    await tab.waitForURL(home + 'trips');
    await tab.getByText('Offline acceptance fixture', { exact: true }).first().waitFor();
    await verifySessionChange(0);
    assert.deepEqual(documents, [home + 'trips']);
    const session = (await tab.context().cookies(home)).find((cookie) => cookie.name === 'session');
    assert(session?.httpOnly && session.secure && session.sameSite === 'Lax');
    const cachedTripsFor = (id) =>
      tab.evaluate(async (owner) => {
        const response = await caches.match('/trips');
        return (
          response?.headers.get('content-type')?.includes('text/html') &&
          (await response.text()).includes('user:' + owner)
        );
      }, String(id));
    await eventually(
      () => cachedTripsFor(userId),
      'Login did not cache the authenticated document for offline reloads'
    );
    assert.equal(await tab.evaluate(async () => !!(await caches.match('/settings'))), false);
    pass('WebKit login completes once and replaces the previous account’s offline HTML');

    await tab.locator('.app-tabs a[href="/settings"]').click();
    await tab.waitForURL(home + 'settings');
    const { version } = JSON.parse(await readFile('package.json', 'utf8'));
    const build = (await readFile('.next/BUILD_ID', 'utf8')).trim().slice(0, 8);
    const checkBuild = async () => {
      await tab.getByText(`Web version v${version} · ${build}`, { exact: true }).waitFor();
      await tab.getByText(`Offline assets v${version} · ${build}`, { exact: true }).waitFor();
      await tab
        .getByText('The page and offline assets use the same build.', { exact: true })
        .waitFor();
    };
    await checkBuild();
    await tab.locator('main a[href="/privacy"]').waitFor();
    await tab.locator('main a[href="/terms"]').waitFor();
    const deletionEntry = 'main a[href="/settings/delete-account"]';
    for (const theme of ['dark', 'light']) {
      await tab.emulateMedia({ colorScheme: theme });
      await tab.locator(theme === 'dark' ? 'html.dark' : 'html.light').waitFor();
      const color = (node) => getComputedStyle(node).color;
      const warning = await tab.locator(deletionEntry).evaluate(color);
      assert.equal(
        await tab
          .locator(deletionEntry + ' svg')
          .first()
          .evaluate(color),
        warning
      );
      assert.notEqual(
        await tab.locator('main a[href="/settings/sessions"]').evaluate(color),
        warning
      );
      await checkAccessibility(tab, theme + ' account deletion entry', deletionEntry);
    }
    const viewport = tab.viewportSize();
    await tab.setViewportSize({ width: 320, height: 736 });
    await tab.evaluate(async () => {
      document.documentElement.style.fontSize = '200%';
      await document.fonts.ready;
    });
    await tab.getByText('@offline-fixture', { exact: true }).waitFor();
    const overflow = await tab
      .locator('main a, main button, main p')
      .evaluateAll((rows) =>
        rows
          .filter((el) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
          .map((el) => el.innerText)
      );
    assert.deepEqual(overflow, [], 'Settings labels must stay inside their rows at 200%');
    pass(
      'WebKit settings identify the controlling offline build and fit account and menu labels at 200%'
    );

    // WebKit bypasses page.route for these POSTs on a controlled page. Fail
    // only the settings read in this document, keeping the real worker and cookies.
    const failRead = await tab.addInitScript((settings) => {
      if (location.href !== settings) return;
      const send = window.fetch;
      window.fetch = (input, init) => {
        const request = input instanceof Request ? input : undefined;
        const url = new URL(request?.url ?? input, location.href);
        if ((init?.method ?? request?.method) === 'POST' && url.href === settings) {
          return Promise.resolve(new Response('Profile unavailable', { status: 503 }));
        }
        return send(input, init);
      };
      window.restoreProfileRead = () => {
        window.fetch = send;
        delete window.restoreProfileRead;
      };
    }, home + 'settings');
    const retry = tab.getByRole('main').getByRole('button', { name: 'Retry', exact: true });
    try {
      await tab.setViewportSize({ width: 320, height: 568 });
      await tab.reload();
      await tab.evaluate(() => document.documentElement.style.setProperty('font-size', '200%'));
      await retry.waitFor();
      await checkBuild();
      assert.equal(await tab.getByText('@offline-fixture', { exact: true }).count(), 0);
      const reachable = () =>
        retry.evaluate((button) => {
          const box = button.getBoundingClientRect();
          return (
            box.top >= document.querySelector('.app-header').getBoundingClientRect().bottom &&
            box.bottom <= document.querySelector('.app-tabs').getBoundingClientRect().top
          );
        });
      assert(await reachable(), 'Keep retry in the first viewport at 200%');
      await tab.evaluate(() =>
        window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' })
      );
      await retry.focus();
      await eventually(reachable, 'Keep keyboard focus clear of the header and tabs');
    } finally {
      await failRead.dispose();
      await tab.evaluate(() => window.restoreProfileRead());
    }
    await retry.tap();
    await tab.getByText('@offline-fixture', { exact: true }).waitFor();
    await checkBuild();
    assert(
      (await tab.context().cookies(home)).some(
        (c) => c.name === 'session' && c.value === session.value
      )
    );
    await tab.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await tab.setViewportSize(viewport);
    pass('WebKit profile retry preserves the session and build details without stale account data');

    const previous = await sessionContext.newPage();
    await previous.goto(home + 'settings/account');
    await previous.locator('#displayName').fill('Unsaved profile');
    await tab.bringToFront();
    await tab.getByRole('button', { name: 'Logout', exact: true }).first().click();
    await tab.locator('#username').waitFor();
    await verifySessionChange(1);
    assert.equal(assistantReads, 0, 'Opening settings must not fetch private assistant grants');
    assert(!(await tab.context().cookies(home)).some((cookie) => cookie.name === 'session'));
    assert.equal(await tab.evaluate(async () => !!(await caches.match('/trips'))), false);
    await previous.getByText('Your sign-in has changed', { exact: true }).waitFor();
    assert.equal(await previous.locator('#displayName').count(), 0);
    pass('WebKit logout returns to the guest form without a session or private document');

    await tab.getByRole('tab', { name: 'Register', exact: true }).click();
    await tab.locator('#username').fill('second-fixture');
    await tab.locator('#display_name').fill('Second Tester');
    await tab.locator('#email').fill('second@example.invalid');
    const secondPassword = randomBytes(24).toString('hex');
    await tab.locator('#password').fill(secondPassword);
    await tab.locator('form:has(#username) button[type=submit]').click();
    await tab.waitForURL(home + 'trips');
    await verifySessionChange(2);
    const second = await db
      .collection('users')
      .findOne({ username: 'second-fixture' }, { projection: { _id: 1 } });
    assert(second);
    await eventually(
      () => cachedTripsFor(second._id),
      'Registration did not cache the new account'
    );
    assert.equal(await cachedTripsFor(userId), false);
    assert.equal(await tab.getByText('Offline acceptance fixture', { exact: true }).count(), 0);
    pass('WebKit registration starts a separate session and isolates the offline document');
    // Simulate a prior tab delivering its logout after the second user has signed in.
    const before = (await tab.context().cookies(home)).find((c) => c.name === 'session');
    const late = await previous.evaluate(async (expectedAccount) => {
      const result = await fetch('/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'logout', expectedAccount }),
      });
      return result.status;
    }, String(userId));
    assert.equal(late, 401);
    assert(before && (await tab.context().cookies(home)).some((c) => c.value === before.value));
    await previous.getByRole('button', { name: 'Check sign-in' }).click();
    await previous.waitForURL(home + 'trips');
    assert.equal(
      await previous.getByText('Offline acceptance fixture', { exact: true }).count(),
      0
    );
    await previous.close();
    pass('WebKit retires private content in other tabs and rejects a delayed logout');
    await verifyEmailBrowser({ tab, home, origin, db, userId: second._id, mailbox });
    await verifySessionChange(2);
    pass(
      'WebKit email change requires separate mailbox approval and code, with no session transfer or replay'
    );

    await tab.getByRole('main').getByRole('button', { name: 'Back', exact: true }).click();
    await tab.waitForURL(home + 'settings');
    const remote = await safari.newContext();
    try {
      await remote.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: home }]);
      const other = await remote.newPage();
      await other.goto(home);
      // As on the first browser, wait for hydration before filling controlled fields.
      await other.waitForFunction(() => !!navigator.serviceWorker.controller);
      await other.locator('#username').fill('second-fixture');
      await other.locator('#password').fill(secondPassword);
      await other.locator('form:has(#username) button[type=submit]').click();
      await other.waitForURL(home + 'trips');

      await tab.bringToFront();
      await tab.locator('main a[href="/settings/sessions"]').click();
      await tab.waitForURL(home + 'settings/sessions');
      await tab.getByText('This browser', { exact: true }).waitFor();
      const revoke = tab.getByRole('button', { name: /^Revoke .* session from / });
      assert.equal(await revoke.count(), 1);
      await checkAccessibility(tab, 'signed-in sessions');
      assert.equal(
        await tab.evaluate(
          async () => !!(await caches.match('/settings/sessions', { ignoreSearch: true }))
        ),
        false
      );
      await revoke.click();
      const confirm = tab
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Revoke session', exact: true });
      assert(await confirm.isDisabled());
      await tab.locator('#session-password').fill(secondPassword);
      await confirm.click();
      await tab.getByText('The selected session has been revoked.', { exact: true }).waitFor();
      assert.equal(await revoke.count(), 0);
      assert.equal(
        await db.collection('websessions').countDocuments({ user: second._id, revokedAt: null }),
        1
      );
      await other.goto(home + 'settings/sessions');
      // The protected route redirects through /login to the home form.
      await other.waitForURL(home);
      await other.locator('#username').waitFor();
      assert.equal(await other.getByText('This browser', { exact: true }).count(), 0);

      // A bearer login uses the same local account but different credentials
      // and storage. Verify both HTTP checks after revoking it from the Web UI.
      const mobilePost = (path, body) =>
        fetch(origin + '/api/v2/auth/' + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15000),
        });
      const appLogin = await mobilePost('login', {
        username: 'second-fixture',
        password: secondPassword,
      });
      assert.equal(appLogin.status, 200);
      const { data: appSession } = await appLogin.json();
      const readAppProfile = async () => {
        const response = await fetch(origin + '/api/v2/me', {
          headers: { Authorization: 'Bearer ' + appSession.accessToken },
          signal: AbortSignal.timeout(15000),
        });
        await response.arrayBuffer();
        return response.status;
      };
      assert.equal(await readAppProfile(), 200);
      await tab.getByRole('button', { name: 'Refresh list', exact: true }).click();
      const revokeApp = tab.getByRole('button', { name: /^Revoke Mobile app session from / });
      await revokeApp.waitFor();
      await tab.setViewportSize({ width: 320, height: 736 });
      await tab.evaluate(async () => {
        document.documentElement.style.fontSize = '200%';
        await document.fonts.ready;
      });
      const fits = (node) => node.scrollWidth <= node.clientWidth + 1;
      assert(await tab.locator('main').evaluate(fits), 'The sessions list must fit at 200%');
      await revokeApp.click();
      await confirm.waitFor();
      assert(await tab.getByRole('alertdialog').evaluate(fits), 'Revocation must fit at 200%');
      await checkAccessibility(tab, 'revoke session', '[role="alertdialog"]');
      assert(await confirm.isDisabled());
      await tab.evaluate(() => document.documentElement.style.removeProperty('font-size'));
      await tab.setViewportSize(viewport);
      await tab.locator('#session-password').fill(secondPassword);
      await confirm.click();
      await tab.getByText('The selected session has been revoked.', { exact: true }).waitFor();
      await tab.getByText('This browser', { exact: true }).waitFor();
      assert.equal(await revoke.count(), 0);
      assert.equal(await readAppProfile(), 401);
      const refresh = await mobilePost('refresh', { refreshToken: appSession.refreshToken });
      assert.equal(refresh.status, 401);
      await refresh.arrayBuffer();
      pass('WebKit revocation rejects both App profile access and refresh on HTTP v2');

      await tab.getByRole('main').getByRole('button', { name: 'Back', exact: true }).click();
      await tab.waitForURL(home + 'settings');
      await verifySessionChange(2);
      pass(
        'WebKit revokes the other browser without caching the login list or signing out this device'
      );
    } finally {
      await remote.close();
    }

    const assistants = tab.locator('main a[href="/settings/assistants"]');
    await assistants.waitFor();
    assert.equal(assistantReads, 0);
    await assistants.click();
    await tab.waitForURL(home + 'settings/assistants');
    await tab.getByRole('heading', { name: 'Connected AI assistants', exact: true }).waitFor();
    assert(assistantReads > 0);
    assert.equal(
      await tab.evaluate(
        async () => !!(await caches.match('/settings/assistants', { ignoreSearch: true }))
      ),
      false
    );
    await verifySessionChange(2);
    pass('WebKit opens assistant permissions on demand without caching the private response');

    // Archived trips still require an explicit exit. Leave a real admin in
    // charge and keep this fixture separate from the Chromium offline tests.
    const joinedAt = new Date();
    const code = randomBytes(4).toString('hex');
    const { insertedId } = await db.collection('trips').insertOne({
      name: 'Shared departure fixture',
      hashCode: code,
      description: '',
      members: [
        { user: userId, role: 'admin', joinedAt, archivedAt: null, budget: null },
        { user: second._id, role: 'admin', joinedAt, archivedAt: joinedAt, budget: null },
      ],
      startDate: joinedAt,
      endDate: joinedAt,
      createdAt: joinedAt,
      currencySettings: null,
    });
    const deletion = home + 'settings/delete-account';
    const tripSettings = `/trips/${code}/settings`;
    const credential = tab.locator('#deletion-password');
    const consent = tab.getByRole('main').getByRole('checkbox');
    const remove = tab.getByRole('button', { name: 'Delete account permanently', exact: true });
    const cancelDeletion = tab
      .getByRole('main')
      .getByRole('button', { name: 'Cancel', exact: true });
    const openDeletion = async () => {
      await tab.locator(deletionEntry).click();
      await tab.waitForURL(deletion);
    };
    const checkAccountIntact = async () => {
      assert.equal(await db.collection('accountdeletionreceipts').countDocuments(), 0);
      assert.equal(
        (await db.collection('users').findOne({ _id: second._id })).username,
        'second-fixture'
      );
    };
    await tab.goto(deletion);
    const tripLink = tab.locator(`main a[href^="${tripSettings}"]`);
    await tripLink.waitFor();
    assert.equal(await credential.count(), 0);
    assert.equal(await remove.count(), 0);
    await checkAccessibility(tab, 'account deletion blocked by archived trip');
    await cancelDeletion.click();
    await tab.waitForURL(home + 'settings');
    await checkAccountIntact();
    assert.equal(
      await db.collection('trips').countDocuments({ _id: insertedId, 'members.user': second._id }),
      1
    );
    await openDeletion();
    await tripLink.click();
    await tab.waitForURL((url) => url.pathname === tripSettings);
    const leave = { name: 'Leave trip', exact: true };
    await tab.getByRole('button', leave).click();
    const confirmExit = tab.getByRole('alertdialog').getByRole('button', leave);
    await confirmExit.waitFor();
    // Measure the dialog at full opacity after Radix's entrance animation.
    await tab.getByRole('alertdialog').evaluate(async (dialog) => {
      await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
    });
    await checkAccessibility(tab, 'confirm trip exit', '[role="alertdialog"]');
    await confirmExit.click();
    await tab.waitForURL(home + 'trips');
    const shared = await db.collection('trips').findOne({ _id: insertedId });
    assert.deepEqual(
      shared.members.map((member) => String(member.user)),
      [String(userId)]
    );
    assert.equal(shared.members[0].role, 'admin');
    pass('WebKit blocks deletion until the member leaves an archived trip and preserves its admin');

    await tab.locator('.app-tabs a[href="/settings"]').click();
    await tab.waitForURL(home + 'settings');
    await openDeletion();
    await credential.waitFor();
    await checkAccessibility(tab, 'permanent account deletion');
    assert(await remove.isDisabled());
    await credential.fill(secondPassword);
    assert(await remove.isDisabled());
    await consent.check();
    assert(await remove.isEnabled());
    await tab.setViewportSize({ width: 320, height: 736 });
    await tab.evaluate(async () => {
      document.documentElement.style.fontSize = '200%';
      await document.fonts.ready;
    });
    assert(
      await tab.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      'The deletion form and both actions must fit at 200%'
    );
    // Check contrast once the button has finished transitioning to its enabled colors.
    await remove.evaluate(async (button) => {
      await Promise.all(button.getAnimations().map((animation) => animation.finished));
    });
    await checkAccessibility(tab, 'confirmed account deletion before submission');
    await cancelDeletion.click();
    await tab.waitForURL(home + 'settings');
    await checkAccountIntact();
    await tab.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await tab.setViewportSize(viewport);
    await openDeletion();
    assert.equal(await credential.inputValue(), '');
    assert(!(await consent.isChecked()));
    assert(await remove.isDisabled());
    pass(
      'WebKit can cancel before leaving a trip or submitting a confirmed deletion without changing the account'
    );

    await credential.fill('wrong-fixture-password');
    await consent.check();
    await remove.click();
    await tab.getByText('The current password is incorrect.', { exact: true }).waitFor();
    await checkAccountIntact();
    assert.equal(await credential.inputValue(), '');
    assert(!(await consent.isChecked()));
    assert(await remove.isDisabled());
    await credential.fill(secondPassword);
    await consent.check();
    await remove.click();
    await tab.waitForURL(home);
    await tab.locator('#username').waitFor();
    await tab.getByText('Your account has been permanently deleted.').waitFor();
    assert.deepEqual(errors, []);
    assert(!(await tab.context().cookies(home)).some((cookie) => cookie.name === 'session'));
    assert.equal(await db.collection('websessions').countDocuments({ user: second._id }), 0);
    const deleted = await db.collection('users').findOne({ _id: second._id });
    assert.equal(deleted?.isVirtual, true);
    assert.notEqual(deleted.username, 'second-fixture');
    assert.equal(await tab.evaluate(async () => !!(await caches.match('/trips'))), false);
    assert.equal(await tab.evaluate(async (url) => !!(await caches.match(url)), deletion), false);
    await verifySessionChange(3);
    await db.collection('trips').deleteOne({ _id: insertedId });
    pass('WebKit permanently removes the test login after password and checkbox confirmation');

    // Reusing a username creates a new identity. Simulate losing only the
    // deletion response and require an explicit read of the original receipt.
    await tab.getByRole('tab', { name: 'Register', exact: true }).click();
    await tab.locator('#username').fill('second-fixture');
    await tab.locator('#display_name').fill('New Tester');
    await tab.locator('#email').fill('second@example.invalid');
    await tab.locator('#password').fill(secondPassword);
    await tab.locator('form:has(#username) button[type=submit]').click();
    await tab.waitForURL(home + 'trips');
    await verifySessionChange(4);
    const fresh = await db.collection('users').findOne({ username: 'second-fixture' });
    assert(fresh && !fresh._id.equals(second._id));
    await tab.getByText('No trip records yet', { exact: true }).waitFor();
    await tab.locator('.app-tabs a[href="/settings"]').click();
    await tab.waitForURL(home + 'settings');
    await openDeletion();
    await credential.fill(secondPassword);
    await consent.check();
    await tab.evaluate((url) => {
      const send = window.fetch;
      window.fetch = async (input, init) => {
        const request = input instanceof Request ? input : null;
        if (
          (init?.method ?? request?.method) === 'POST' &&
          new URL(request?.url ?? input, location.href).href === url
        ) {
          window.fetch = send;
          const response = await send(input, init);
          await response.arrayBuffer();
          throw new TypeError('Fixture lost the response');
        }
        return send(input, init);
      };
    }, deletion);
    await remove.click();
    await tab.getByText(/^Deletion is unconfirmed/).waitFor();
    assert.equal(await credential.count(), 0);
    assert.equal(await cancelDeletion.count(), 0);
    assert.equal((await db.collection('users').findOne({ _id: fresh._id })).isVirtual, true);
    await tab.getByRole('button', { name: 'Check deletion status', exact: true }).click();
    await tab.waitForURL(home);
    await tab.getByText('Your account has been permanently deleted.').waitFor();
    await verifySessionChange(6);
    assert.equal((await changes[5].response()).status(), 204);
    assert.equal(await db.collection('accountdeletionreceipts').countDocuments(), 2);
    pass('WebKit checks a lost deletion result without resubmitting or restoring the old identity');
  } finally {
    await safari.close();
  }
}

try {
  let uri;
  if (process.env.MONGOD_BINARY) {
    console.log('Starting disposable native MongoDB replica set');
    const mongoPort = await freePort();
    const dbPath = join(artifacts, 'mongo-data');
    await mkdir(dbPath);
    nativeMongo = spawn(
      process.env.MONGOD_BINARY,
      [
        '--dbpath',
        dbPath,
        '--port',
        String(mongoPort),
        '--bind_ip',
        '127.0.0.1',
        '--replSet',
        'offlineverify',
        '--logpath',
        join(artifacts, 'mongo.log'),
      ],
      { stdio: 'ignore' }
    );
    uri = `mongodb://127.0.0.1:${mongoPort}/${dbName}?directConnection=true`;
    await eventually(async () => {
      const candidate = new mongoose.mongo.MongoClient(uri, { serverSelectionTimeoutMS: 500 });
      try {
        mongo = await candidate.connect();
        return true;
      } catch {
        await candidate.close();
        return false;
      }
    }, 'Native MongoDB did not start');
    await mongo.db('admin').command({
      replSetInitiate: {
        _id: 'offlineverify',
        members: [{ _id: 0, host: `127.0.0.1:${mongoPort}` }],
      },
    });
  } else {
    console.log('Starting disposable MongoDB replica set');
    await exec('docker', [
      'run',
      '--detach',
      '--name',
      container,
      '--env',
      'GLIBC_TUNABLES=glibc.pthread.rseq=1',
      '--publish',
      '127.0.0.1::27017',
      'mongo:8.0',
      '--replSet',
      'offlineverify',
      '--bind_ip_all',
    ]);
    dockerCreated = true;
    await eventually(async () => {
      try {
        await exec('docker', [
          'exec',
          container,
          'mongosh',
          '--quiet',
          '--eval',
          'db.adminCommand({ping:1})',
        ]);
        return true;
      } catch {
        return false;
      }
    }, 'MongoDB did not start');
    await exec('docker', [
      'exec',
      container,
      'mongosh',
      '--quiet',
      '--eval',
      'rs.initiate({_id:"offlineverify",members:[{_id:0,host:"localhost:27017"}]})',
    ]);
    const mapping = (await exec('docker', ['port', container, '27017/tcp'])).stdout.trim();
    uri = `mongodb://${mapping}/${dbName}?directConnection=true`;
    mongo = await new mongoose.mongo.MongoClient(uri).connect();
  }
  const db = mongo.db(dbName);
  await eventually(
    async () => (await db.admin().command({ hello: 1 })).isWritablePrimary,
    'MongoDB did not elect a primary'
  );
  const userId = new mongoose.Types.ObjectId();
  const tripId = new mongoose.Types.ObjectId();
  const now = new Date();
  const password = randomBytes(24).toString('hex');
  await db.collection('users').insertOne({
    _id: userId,
    username: 'offline-fixture',
    displayName: 'Offline Tester',
    email: 'offline@example.invalid',
    password: await bcrypt.hash(password, 10),
    notifyByEmail: false,
    isVirtual: false,
    createdAt: now,
    locale: 'en',
  });
  const membership = { user: userId, role: 'admin', joinedAt: now, archivedAt: null, budget: null };
  await db.collection('trips').insertOne({
    _id: tripId,
    name: 'Offline acceptance fixture',
    hashCode: runId.slice(0, 12),
    description: '',
    members: [membership],
    startDate: now,
    endDate: now,
    createdAt: now,
    currencySettings: null,
  });
  await migrateRequests(db);
  await migrateDeletions(db);
  await migrateFriendInvitations(db);
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const jwtSecret = randomBytes(48).toString('hex');
  if (process.argv.includes('--webkit-login')) mailbox = await createLocalMailbox();
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    MONGODB_URI: uri,
    JWT_SECRET: jwtSecret,
    APP_URL: origin,
    EXPENSE_BACKGROUND_DELIVERY: 'off',
    NEXT_TELEMETRY_DISABLED: '1',
    RESEND_API_KEY: mailbox?.token ?? '',
    RESEND_FROM: mailbox ? 'acceptance@example.test' : '',
    RESEND_BASE_URL: mailbox?.url ?? '',
    R2_ACCOUNT_ID: '',
    R2_ACCESS_KEY_ID: '',
    R2_SECRET_ACCESS_KEY: '',
    VAPID_PRIVATE_KEY: '',
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: '',
    AI_GATEWAY_API_KEY: '',
    OPENAI_API_KEY: '',
    CRON_SECRET: '',
  };
  // Only the owned child server uses deterministic rates; no provider traffic or production switch.
  const rateFixture = join(artifacts, 'rate-fixture.cjs');
  await writeFile(
    rateFixture,
    `const original = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const url = typeof input === 'string' ? input : input.url ?? String(input);
      if (url.startsWith('https://api.resend.com/')) throw new Error('External mail is forbidden');
      if (url === 'https://api.frankfurter.dev/v2/rates?base=TWD') return Promise.resolve(new Response(JSON.stringify([
        {base:'TWD',quote:'USD',rate:0.03125,date:'2026-10-08'},
        {base:'TWD',quote:'JPY',rate:4.7,date:'2026-10-08'},
        {base:'TWD',quote:'EUR',rate:0.028,date:'2026-10-08'}
      ]), {status:200,headers:{'Content-Type':'application/json'}}));
      if (url.startsWith('https://api.frankfurter.dev/v2/rates?')) {
        const rates = new URL(url).searchParams;
        const date = '2024-02-29';
        const values = [
          {base:'TWD',quote:'USD',rate:1/32,date}, {base:'TWD',quote:'JPY',rate:5,date}
        ];
        const codes = (rates.get('quotes') ?? '').split(',');
        return Promise.resolve(Response.json(values.filter(row =>
          rates.get('base') === 'TWD' && rates.get('from') <= date &&
          rates.get('to') >= date && codes.includes(row.quote))));
      }
      return original(input, init);
    };`
  );
  env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --require ${rateFixture}`;
  if (!process.argv.includes('--skip-build')) {
    console.log('Building production application with Service Worker');
    try {
      const build = await exec('pnpm', ['build'], { env, maxBuffer: 10 * 1024 * 1024 });
      await writeFile(join(artifacts, 'build.log'), build.stdout + build.stderr);
    } catch (error) {
      await writeFile(join(artifacts, 'build.log'), (error.stdout ?? '') + (error.stderr ?? ''));
      throw new Error(`Build failed; see ${join(artifacts, 'build.log')}`);
    }
  }
  app = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)],
    { env, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  app.stdout.on('data', (data) => {
    appLog += data;
  });
  app.stderr.on('data', (data) => {
    appLog += data;
  });
  await eventually(
    async () => {
      try {
        return (await fetch(`${origin}/login`)).ok;
      } catch {
        return false;
      }
    },
    'Application did not start',
    60_000
  );
  if (mailbox) await verifyWebKitLogin(port, password, userId, db, origin);
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  await verifyGuestMapAndDemo(browser, origin);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    serviceWorkers: 'allow',
  });
  const networkSessions = new Map();
  async function setConnectivityOffline(offline) {
    await context.setOffline(offline);
    // Chromium can reset navigator.onLine when same-origin targets close/navigate.
    // Keep the browser's network-state override aligned with actual blocked traffic.
    for (const tab of context.pages()) {
      if (!networkSessions.has(tab)) networkSessions.set(tab, await context.newCDPSession(tab));
      await networkSessions.get(tab).send('Network.overrideNetworkState', {
        offline,
        latency: 0,
        downloadThroughput: -1,
        uploadThroughput: -1,
      });
    }
  }
  const token = await new SignJWT({ userId: String(userId), username: 'offline-fixture' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(jwtSecret));
  await context.addCookies([
    { name: 'session', value: token, url: origin, httpOnly: true, sameSite: 'Lax' },
    { name: 'NEXT_LOCALE', value: 'en', url: origin },
  ]);
  const pageErrors = [];
  context.on('console', (message) => {
    if (
      /The width\(-?\d+\) and height\(-?\d+\) of chart should be greater than 0/.test(
        message.text()
      )
    ) {
      pageErrors.push(message.text());
    }
  });
  context.on('page', (tab) =>
    tab.on('pageerror', (error) => {
      const detail = `${new URL(tab.url()).pathname} (${results.length} checks completed): ${error.message}`;
      pageErrors.push(detail);
      console.error(detail);
    })
  );
  page = await context.newPage();
  const expensesUrl = `${origin}/trips/${tripId}/expenses`;
  const outboxKey = `travel-budget-expense-outbox:${encodeURIComponent(`user:${userId}`)}`;
  const cacheKey = `travel-budget-rq-cache:${encodeURIComponent(`user:${userId}`)}`;
  async function idbRead(key, tab = page) {
    return tab.evaluate(
      (key) =>
        new Promise((resolve, reject) => {
          const request = indexedDB.open('keyval-store');
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const transaction = db.transaction('keyval', 'readonly');
            const read = transaction.objectStore('keyval').get(key);
            read.onsuccess = () => resolve(read.result);
            read.onerror = () => reject(read.error);
            transaction.oncomplete = () => db.close();
          };
        }),
      key
    );
  }
  const entries = async () => Object.values((await idbRead(outboxKey)) ?? {});
  const count = (description) =>
    db.collection('expenses').countDocuments({ trip: tripId, description });
  async function openForm() {
    await page
      .getByRole('button', { name: /^(Add Expense|Add your first expense)$/ })
      .first()
      .click();
    await page.locator('#expense-description').waitFor();
  }
  async function fill(description, amount) {
    await page.getByRole('textbox', { name: 'Description', exact: true }).fill(description);
    await page.getByRole('textbox', { name: 'Amount', exact: true }).fill(String(amount));
  }
  async function submit() {
    await page.locator('button[form="expense-form"]:not([value="another"])').click();
    await page.locator('#expense-description').waitFor({ state: 'hidden' });
  }
  await checkSlowMap(context, origin);
  pass('After five seconds a slow map can finish in place at 200% text or reload once on tap');
  await checkShortTripPreview(context, origin, tripId, 'stats', 'No expenses on this trip yet');
  await checkShortTripPreview(context, origin, tripId, 'album', 'No photos yet');
  await page.goto(expensesUrl);
  await page
    .getByRole('button', { name: /^(Add Expense|Add your first expense)$/ })
    .first()
    .waitFor();
  await eventually(
    () => page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active),
    'Service Worker did not activate'
  );
  await eventually(
    () => page.evaluate(() => !!navigator.serviceWorker.controller),
    'No Service Worker controller'
  );
  // Warm the document after activation; the first navigation precedes SW control.
  await reloadPage(page);
  await openForm();
  await eventually(async () => {
    const cached = await idbRead(cacheKey);
    return (
      !!cached &&
      JSON.parse(cached).clientState.queries.some((q) => q.queryKey[0] === 'currentUser')
    );
  }, 'Form prerequisites were not cached');
  await fill('offline-reload', 13);
  const formDocument = await page.evaluate(() => performance.timeOrigin);
  await setConnectivityOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await setConnectivityOffline(false);
  await page.waitForFunction(() => navigator.onLine);
  await page.waitForLoadState('networkidle');
  assert.equal(await page.evaluate(() => performance.timeOrigin), formDocument);
  assert.equal(await page.locator('#expense-description').inputValue(), 'offline-reload');
  assert.equal(await page.locator('#expense-amount').inputValue(), '13');
  assert.equal(await count('offline-reload'), 0);
  pass('P5 reconnect keeps an unsent expense open without posting it');
  await setConnectivityOffline(true);
  await submit();
  assert.equal((await entries()).filter((entry) => entry.status === 'pending').length, 1);
  assert.equal(await count('offline-reload'), 0);
  // The mutation journal must survive even before the throttled query snapshot flush.
  await reloadPage(page);
  await page.getByText('offline-reload', { exact: true }).first().waitFor();
  await reloadPage(page);
  await page.getByText('offline-reload', { exact: true }).first().waitFor();
  assert.equal((await entries()).filter((entry) => entry.status === 'pending').length, 1);
  assert.equal(await count('offline-reload'), 0);
  await page.locator('[data-offline-banner]').waitFor();
  assert.equal(
    await page.locator('.trip-space [data-offline-read="cached"]:visible').count(),
    0,
    'Do not repeat the offline banner for each cached read'
  );
  assert.equal(
    await page.getByText('Unable to load data. Please try again.', { exact: true }).count(),
    0
  );
  await setConnectivityOffline(false);
  await eventually(
    async () => (await count('offline-reload')) === 1,
    'Offline request did not replay'
  );
  await eventually(
    async () => (await entries()).every((entry) => entry.status === 'done'),
    'Journal did not acknowledge success'
  );
  pass('real IndexedDB + SW: immediate and repeated offline reload, then exactly one write');
  await checkShortTripPreview(context, origin, tripId, 'expenses', 'offline-reload');
  pass(
    'Cold trip previews, touch and keyboard tab indicators, empty analysis, album and one expense'
  );

  // Receipt lookup and write carry the same body. Target the compiled writer explicitly.
  const actions = JSON.parse(await readFile('.next/server/server-reference-manifest.json', 'utf8'));
  const createActionIds = new Set(
    Object.entries(actions.node)
      .filter(([, action]) => action.exportedName === 'createLedgerExpense')
      .map(([id]) => id)
  );
  assert.ok(createActionIds.size > 0, 'The production manifest must identify expense writers');
  // B5d-3 retired the identities old bundles used; the build must not expose them.
  const exported = new Set(Object.values(actions.node).map((action) => action.exportedName));
  for (const retired of ['createExpense', 'lookupExpenseCreation', 'getTrips', 'recordPayment'])
    assert.ok(!exported.has(retired), `${retired} must no longer be a Server Action`);
  // Commit the actual server action, then drop its response to the browser.
  let dropped = false;
  await page.route('**/*', async (route) => {
    if (
      !dropped &&
      route.request().method() === 'POST' &&
      createActionIds.has(route.request().headers()['next-action']) &&
      (route.request().postData() ?? '').includes('lost-response')
    ) {
      dropped = true;
      await route.fetch();
      await setConnectivityOffline(true);
      await route.abort('internetdisconnected');
    } else await route.continue();
  });
  await openForm();
  await fill('lost-response', 17);
  await submit();
  await eventually(
    async () => dropped && (await count('lost-response')) === 1,
    'Did not commit the dropped-response fixture'
  );
  await page.unrouteAll({ behavior: 'wait' });
  await reloadPage(page);
  await page.getByText('lost-response', { exact: true }).first().waitFor();
  await setConnectivityOffline(false);
  await eventually(
    async () => (await entries()).every((entry) => entry.status === 'done'),
    'Lost-response request did not finish replay'
  );
  assert.equal(await count('lost-response'), 1);
  pass('real server commit with a lost response: reload/retry does not duplicate expense');

  await openForm();
  await fill('rejected-draft', 19);
  await setConnectivityOffline(true);
  await submit();
  await db.collection('trips').updateOne({ _id: tripId }, { $set: { members: [] } });
  await setConnectivityOffline(false);
  await eventually(
    async () => (await entries()).some((entry) => entry.status === 'failed'),
    'Rejected input was not retained'
  );
  // Reproduce a tab closing after the terminal is durable but before lock cleanup.
  const failedId = (await entries()).find((entry) => entry.status === 'failed').vars.input
    .client_request_id;
  await page.evaluate(
    ({ key, trip, id }) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open('keyval-store');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const transaction = database.transaction('keyval', 'readwrite');
          transaction.objectStore('keyval').put({ [trip]: id }, key);
          transaction.oncomplete = () => {
            database.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
    {
      key: `travel-budget-write-coordination:${encodeURIComponent(`user:${userId}`)}`,
      trip: String(tripId),
      id: failedId,
    }
  );
  await reloadPage(page);
  await page.getByRole('button', { name: 'Review drafts', exact: true }).click();
  await page.getByText(/rejected-draft ·/).waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export draft', exact: true }).click();
  const download = await downloadPromise;
  await download.saveAs(join(artifacts, 'synthetic-draft.json'));
  await db.collection('trips').updateOne({ _id: tripId }, { $set: { members: [membership] } });
  await page.goto(expensesUrl);
  await page.getByRole('button', { name: 'Review drafts', exact: true }).click();
  await page.getByRole('button', { name: 'Edit and resubmit', exact: true }).click();
  await page.locator('#expense-description').waitFor();
  assert.equal(await page.locator('#expense-description').inputValue(), 'rejected-draft');
  await fill('corrected-draft', 23);
  await submit();
  await eventually(
    async () => (await count('corrected-draft')) === 1,
    'Corrected draft was not saved'
  );
  assert.equal(await count('rejected-draft'), 0);
  pass(
    'revoked membership: failed draft survives reload, exports, and can be corrected after access returns'
  );

  await openForm();
  await fill('storage-failure', 29);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    window.restoreOutboxWrites = () => {
      IDBObjectStore.prototype.put = put;
    };
    IDBObjectStore.prototype.put = function (value, key) {
      if (String(key).startsWith('travel-budget-expense-outbox:'))
        throw new DOMException('Synthetic storage full', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await page.locator('button[form="expense-form"]:not([value="another"])').click();
  await page.getByText('Synthetic storage full', { exact: true }).waitFor();
  assert.equal(await page.locator('#expense-description').inputValue(), 'storage-failure');
  assert.equal(await count('storage-failure'), 0);
  assert(!(await entries()).some((entry) => entry.vars.input.description === 'storage-failure'));
  await page.evaluate(() => window.restoreOutboxWrites());
  await submit();
  await eventually(
    async () => (await count('storage-failure')) === 1,
    'Retry after storage recovery failed'
  );
  pass(
    'IndexedDB write rejection preserves the form and sends nothing; retry after recovery succeeds'
  );

  const firstPage = page;
  const secondPage = await context.newPage();
  await secondPage.goto(expensesUrl);
  page = firstPage;
  await openForm();
  await fill('tab-one', 31);
  page = secondPage;
  await openForm();
  await fill('tab-two', 37);
  await setConnectivityOffline(true);
  await Promise.all([
    firstPage.locator('button[form="expense-form"]:not([value="another"])').click(),
    secondPage.locator('button[form="expense-form"]:not([value="another"])').click(),
  ]);
  await Promise.all([
    firstPage.locator('#expense-description').waitFor({ state: 'hidden' }),
    secondPage.locator('#expense-description').waitFor({ state: 'hidden' }),
  ]);
  assert.equal((await entries()).filter((entry) => entry.status === 'pending').length, 2);
  await Promise.all([firstPage.reload(), secondPage.reload()]);
  await firstPage.getByText('tab-one', { exact: true }).first().waitFor();
  await secondPage.getByText('tab-two', { exact: true }).first().waitFor();
  await eventually(
    async () => (await firstPage.locator('body').innerText()).includes('My share NT$150'),
    'Offline multi-tab shell did not include both pending expenses'
  );
  await setConnectivityOffline(false);
  await eventually(
    async () => (await count('tab-one')) === 1 && (await count('tab-two')) === 1,
    'Concurrent tab replay failed'
  );
  await eventually(
    async () => (await entries()).every((entry) => entry.status === 'done'),
    'Concurrent tab queue did not settle'
  );
  assert.equal(await count('tab-one'), 1);
  assert.equal(await count('tab-two'), 1);
  pass(
    'two tabs commit independent drafts atomically and replay shared work without duplicate rows'
  );
  await secondPage.close();
  page = firstPage;
  await reloadPage(page);
  await page.getByText('tab-two', { exact: true }).first().waitFor();

  // Reproduce the production timing gap: restore after one rejection, then reject
  // the remaining request before a server summary can repair the local projection.
  await openForm();
  await fill('staged-reject-one', 41);
  await setConnectivityOffline(true);
  await submit();
  await openForm();
  await fill('staged-reject-two', 43);
  await submit();
  await page.evaluate(
    (key) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('keyval-store');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction('keyval', 'readwrite');
          const store = tx.objectStore('keyval');
          const read = store.get(key);
          read.onsuccess = () => {
            const journal = read.result;
            for (const entry of Object.values(journal))
              if (entry.vars.input.description.startsWith('staged-reject-'))
                entry.vars.input.original_amount *= -1;
            store.put(journal, key);
          };
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    outboxKey
  );
  await reloadPage(page);
  await page.getByText('staged-reject-two', { exact: true }).first().waitFor();
  let heldSecond = false;
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (request.method() === 'POST' && request.headers()['next-action']) {
      if ((request.postData() ?? '').includes('staged-reject-two')) {
        await eventually(
          async () =>
            (await entries()).some(
              (entry) =>
                entry.vars.input.description === 'staged-reject-one' && entry.status === 'failed'
            ),
          'First staged rejection did not arrive'
        );
        await setConnectivityOffline(true);
        heldSecond = true;
        await route.abort('internetdisconnected');
      } else if (!(request.postData() ?? '').includes('staged-reject-one')) {
        // Derived refetches must not hide a broken local rollback.
        await route.abort('internetdisconnected');
      } else await route.continue();
    } else await route.continue();
  });
  await setConnectivityOffline(false);
  await eventually(() => heldSecond, 'Second staged request was not held');
  await page.unrouteAll({ behavior: 'wait' });
  await reloadPage(page);
  await setConnectivityOffline(true);
  await eventually(
    async () => (await page.locator('body').innerText()).includes('My share NT$193'),
    'Partially rejected shell did not retain only the second amount'
  );
  // Wait for this recombined projection to be persisted, then reject its last request.
  await eventually(async () => {
    const saved = await idbRead(cacheKey);
    return (
      saved &&
      JSON.parse(saved).clientState.queries.some(
        (query) => query.queryKey[2] === 'shell' && query.state.data.total_spent === 193
      )
    );
  }, 'Partially rejected shell was not persisted');
  await page.route('**/*', async (route) => {
    const request = route.request();
    if (
      request.method() === 'POST' &&
      request.headers()['next-action'] &&
      !(request.postData() ?? '').includes('staged-reject-two')
    )
      await route.abort('internetdisconnected');
    else await route.continue();
  });
  await setConnectivityOffline(false);
  await eventually(
    async () =>
      (await entries()).filter(
        (entry) =>
          entry.vars.input.description.startsWith('staged-reject-') && entry.status === 'failed'
      ).length === 2,
    'Second staged rejection did not persist'
  );
  await setConnectivityOffline(true);
  await page.unrouteAll({ behavior: 'wait' });
  for (let reload = 0; reload < 2; reload++) {
    await reloadPage(page);
    await setConnectivityOffline(true);
    await page.getByRole('button', { name: 'Review drafts', exact: true }).waitFor();
    await eventually(
      async () => (await page.locator('body').innerText()).includes('My share NT$150'),
      'Failed contributions survived offline reload'
    );
    assert.equal(await page.getByText('staged-reject-two', { exact: true }).count(), 0);
    await eventually(async () => {
      const saved = await idbRead(cacheKey);
      return (
        saved &&
        JSON.parse(saved).clientState.queries.some(
          (query) => query.queryKey[2] === 'shell' && query.state.data.total_spent === 150
        )
      );
    }, 'Fully rejected summary was not persisted');
  }
  assert.equal(await count('staged-reject-one'), 0);
  assert.equal(await count('staged-reject-two'), 0);
  await page.screenshot({ path: join(artifacts, 'staged-rejections.png'), fullPage: true });
  pass(
    'staged permanent failures: recombined summary survives repeated offline reload without a server refetch'
  );
  await setConnectivityOffline(false);
  await reloadPage(page);
  await page.getByText('tab-two', { exact: true }).first().waitFor();

  await openForm();
  await fill('missing-read-cache', 41);
  await setConnectivityOffline(true);
  assert.equal(
    await page.evaluate(() => navigator.onLine),
    false,
    'Browser did not switch offline'
  );
  await submit();
  await page.evaluate(
    (key) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('keyval-store');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction('keyval', 'readwrite');
          tx.objectStore('keyval').delete(key);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    cacheKey
  );
  await reloadPage(page);
  // Traffic stays blocked throughout navigation. Chrome can reset only its online
  // indicator; reapply the native override before asserting the offline-read UI.
  await setConnectivityOffline(true);
  assert.equal(
    await page.evaluate(() => navigator.onLine),
    false,
    'Browser did not stay offline across reload'
  );
  await page
    .getByText('You are offline. Missing data will load when you reconnect.', { exact: true })
    .first()
    .waitFor();
  assert.equal(
    await page.locator('.trip-space [data-offline-read="missing"]:visible').count(),
    1,
    'Only one offline read notice should be visible when both the shell and page lack data'
  );
  await page.getByRole('button', { name: 'Review drafts', exact: true }).click();
  await page.getByText(/missing-read-cache ·/).waitFor();
  assert.equal((await entries()).filter((entry) => entry.status === 'pending').length, 1);
  await setConnectivityOffline(false);
  await eventually(
    async () => (await count('missing-read-cache')) === 1,
    'Independent journal was lost with read cache'
  );
  await reloadPage(page);
  await page.getByText('missing-read-cache', { exact: true }).first().waitFor();
  pass(
    'missing offline read cache shows a clear message while the independent journal remains recoverable and syncs'
  );

  await eventually(
    async () => (await page.locator('body').innerText()).includes('My share NT$191'),
    'Final shell summary did not reconcile to 191'
  );
  assert.equal(pageErrors.length, 0, `Browser errors: ${pageErrors.join('; ')}`);
  assert.equal(await db.collection('expenses').countDocuments({ trip: tripId }), 7);
  await page.screenshot({ path: join(artifacts, 'completed.png'), fullPage: true });
  await eventually(async () => {
    const saved = await idbRead(cacheKey);
    return (
      !!saved &&
      JSON.parse(saved).clientState.queries.some((query) => query.queryKey[0] === 'currentUser')
    );
  }, 'Offline form identity was not persisted');
  assert.equal(await db.collection('expensecreaterequests').countDocuments({ trip: tripId }), 7);

  // A request an old bundle queued has no contract version: it is listed, never sent.
  const legacyId = randomUUID();
  const legacyPosts = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && (request.postData() ?? '').includes(legacyId))
      legacyPosts.push(request.url());
  });
  await page.evaluate(
    ({ key, entry }) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('keyval-store');
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction('keyval', 'readwrite');
          const store = tx.objectStore('keyval');
          const read = store.get(key);
          read.onsuccess = () =>
            store.put({ ...read.result, [entry.vars.input.client_request_id]: entry }, key);
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
        open.onerror = () => reject(open.error);
      }),
    {
      key: outboxKey,
      entry: {
        vars: {
          tripId: String(tripId),
          input: {
            payer_id: String(userId),
            description: 'legacy-queued',
            original_amount: 47,
            currency: 'TWD',
            exchange_rate: 1,
            category: 'food',
            date: '2026-09-01',
            splits: [{ user_id: String(userId), share_amount: 47 }],
            client_request_id: legacyId,
          },
        },
        status: 'pending',
        createdAt: Date.now(),
      },
    }
  );
  await reloadPage(page);
  await page.getByRole('button', { name: 'Review drafts', exact: true }).click();
  const legacyItem = page.getByRole('listitem').filter({ hasText: /legacy-queued ·/ });
  await legacyItem
    .getByText('Saved by an older version and can no longer be sent.', { exact: false })
    .waitFor();
  // Give a resumed queue time to (wrongly) send it.
  await page.waitForTimeout(2000);
  assert.equal(legacyPosts.length, 0);
  assert.equal(await count('legacy-queued'), 0);
  page.once('dialog', (dialog) => dialog.accept());
  await legacyItem.getByRole('button', { name: 'Discard draft', exact: true }).click();
  await eventually(
    async () =>
      (await entries()).find((entry) => entry.vars.input.client_request_id === legacyId)?.status ===
      'done',
    'Legacy request was not discarded'
  );
  assert.equal(legacyPosts.length, 0);
  assert.equal(await count('legacy-queued'), 0);
  assert.equal(await db.collection('expenses').countDocuments({ trip: tripId }), 7);
  pass(
    'a request queued before v2 is listed but never sent, and only an explicit discard clears it'
  );

  await verifyWebLedgerBrowser({
    db,
    page,
    origin,
    userId,
    idbRead,
    eventually,
    pass,
    cacheKey,
    setConnectivityOffline,
    reloadPage,
  });
  await verifyItineraryLedgerBrowser({
    db,
    page,
    origin,
    userId,
    eventually,
    pass,
    matrix: process.argv.includes('--trip-matrix'),
  });
  await verifyTravelMapBrowser({ db, browser, origin, jwtSecret, pass });
  await verifyFriendsBrowser({ db, browser, origin, artifacts, pass, idbRead, eventually });
  assert.equal(pageErrors.length, 0, `Browser errors: ${pageErrors.join('; ')}`);

  await writeFile(
    join(artifacts, 'results.json'),
    JSON.stringify(
      { results, browser: browser.version(), serviceWorker: true, pageErrors, expenseCount: 7 },
      null,
      2
    )
  );
  console.log(`Browser acceptance passed. Synthetic artifacts: ${artifacts}`);
} catch (error) {
  if (page) {
    await writeFile(
      join(artifacts, 'browser-state.json'),
      JSON.stringify(
        await page
          .evaluate(() => ({
            online: navigator.onLine,
            href: location.href,
            sw: !!navigator.serviceWorker.controller,
          }))
          .catch(() => ({}))
      )
    );
    await page.screenshot({ path: join(artifacts, 'failure.png'), fullPage: true }).catch(() => {});
    await writeFile(
      join(artifacts, 'failure-journals.json'),
      JSON.stringify(
        await page
          .evaluate(
            () =>
              new Promise((resolve, reject) => {
                const open = indexedDB.open('keyval-store');
                open.onerror = () => reject(open.error);
                open.onsuccess = () => {
                  const database = open.result,
                    tx = database.transaction('keyval', 'readonly'),
                    store = tx.objectStore('keyval');
                  const keys = store.getAllKeys(),
                    values = store.getAll();
                  tx.oncomplete = () => {
                    database.close();
                    resolve(
                      Object.fromEntries(
                        keys.result
                          .map((key, i) => [String(key), values.result[i]])
                          .map(([key, value]) => [
                            key,
                            key.startsWith('travel-budget-rq-cache:')
                              ? JSON.parse(value)
                                  .clientState.queries.filter((q) => q.queryKey[2] === 'shell')
                                  .map((q) => ({ key: q.queryKey, data: q.state.data }))
                              : value,
                          ])
                      )
                    );
                  };
                  tx.onerror = () => reject(tx.error);
                };
              })
          )
          .catch(() => ({})),
        null,
        2
      )
    );
    await writeFile(
      join(artifacts, 'failure.txt'),
      await page
        .locator('body')
        .innerText()
        .catch(() => 'Page unavailable')
    );
  }
  console.error(error);
  console.error(`Artifacts: ${artifacts}`);
  process.exitCode = 1;
} finally {
  await browser?.close();
  await mailbox?.close();
  if (app) app.kill('SIGTERM');
  await writeFile(join(artifacts, 'server.log'), appLog);
  await mongo?.close();
  if (dockerCreated) await exec('docker', ['rm', '-fv', container]);
  if (nativeMongo) {
    const stopped = new Promise((resolve) => nativeMongo.once('close', resolve));
    nativeMongo.kill('SIGTERM');
    await stopped;
    await rm(join(artifacts, 'mongo-data'), { recursive: true, force: true });
  }
}
