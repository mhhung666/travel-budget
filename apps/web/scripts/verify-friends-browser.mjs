/** Run only with the disposable accounts and local MongoDB of the browser harness. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { checkAccessibility } from './browser-accessibility.mjs';

export async function verifyFriendsBrowser({
  db,
  browser,
  origin,
  artifacts,
  pass,
  idbRead,
  eventually,
}) {
  const id = randomUUID().slice(0, 8);
  const password = randomUUID();
  const alice = 'alice-' + id;
  const bob = 'bob-' + id;
  const carol = 'carol-' + id;
  const profiles = new Map([
    [alice, '小莉'],
    [bob, '阿波'],
    [carol, '阿晴'],
  ]);
  const failures = [];
  const makePage = async (width, username) => {
    const tab = await browser.newPage({
      viewport: { width, height: 850 },
      hasTouch: width < 500,
      colorScheme: 'light',
      reducedMotion: 'reduce',
    });
    tab.setDefaultTimeout(30000);
    await tab.context().addCookies([{ name: 'NEXT_LOCALE', value: 'zh', url: origin }]);
    tab.on('pageerror', (error) => failures.push(error.message));
    if (username) {
      const response = await tab.request.post(origin + '/session', {
        headers: { Origin: origin },
        data: {
          action: 'register',
          input: {
            username,
            display_name: profiles.get(username),
            email: username + '@example.test',
            password,
          },
        },
      });
      assert.equal(response.status(), 204);
    }
    return tab;
  };
  const fit = async (tab) =>
    assert.equal(
      await tab.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
      ),
      true
    );
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const onScreen = (locator) =>
    locator.evaluate((element) => {
      const { left, right, top, bottom } = element.getBoundingClientRect();
      return (
        top >= 0 &&
        bottom <= innerHeight &&
        element.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2))
      );
    });
  const checkFocus = async (locator, label) =>
    eventually(
      () => locator.evaluate((element) => document.activeElement === element),
      'Expected focus on ' + label
    );
  const menu = (page) => button(page, '開啟使用者選單');
  const pendingBadge = (page) => page.locator('button[aria-description="有 1 則待處理的好友邀請"]');
  const primaryFriends = (page) =>
    page.getByRole('navigation').getByRole('link', { name: '好友', exact: true });
  const checkBadgeCleared = async (page) => {
    await pendingBadge(page).waitFor({ state: 'detached' });
    assert.equal(await primaryFriends(page).getAttribute('aria-description'), null);
    await menu(page).click();
    await page.getByRole('menuitem', { name: '好友', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    // Radix restores focus on unmount. Let that finish before typing in the search field.
    await checkFocus(menu(page), 'the avatar after dismissing the friend count menu');
  };
  const checkGuide = async (page) => {
    const title = page.locator('#friends-heading');
    await title.waitFor();
    await eventually(
      () =>
        title.evaluate((heading) => {
          const header = document.querySelector('header.sticky').getBoundingClientRect();
          const { top, bottom } = heading.getBoundingClientRect();
          return top > header.bottom && bottom < window.innerHeight;
        }),
      'The sticky header covers the friends guide'
    );
  };
  const share = (page) => page.getByRole('textbox', { name: '我的好友邀請連結' });
  const readLink = async (tab) => {
    assert.equal(await share(tab).count(), 0);
    await button(tab, '顯示連結').click();
    const url = await share(tab).inputValue();
    assert.ok(url.startsWith(origin + '/friend-invite#') && new URL(url).hash.length > 1);
    await button(tab, '隱藏連結').click();
    assert.equal(await share(tab).count(), 0);
    assert.ok(!(await tab.locator('main').innerHTML()).includes(new URL(url).hash.slice(1)));
    return url;
  };
  const find = async (page, user) => {
    await page.getByLabel('輸入完整帳號').fill('@' + user);
    await button(page, '搜尋').click();
  };
  const checkCache = async (tab, account, count) => {
    const key = 'travel-budget-rq-cache:' + encodeURIComponent('user:' + account._id);
    const code = new URL(await readLink(tab)).hash.slice(1);
    const navigation = await tab.evaluate(() => performance.timeOrigin);
    await eventually(async () => {
      const cached = await idbRead(key, tab);
      if (!cached) return false;
      const { queries } = JSON.parse(cached).clientState;
      const roster = queries.find(({ queryKey }) => queryKey[0] === 'friends');
      if (!roster || roster.state.dataUpdatedAt < navigation) return false;
      const { friends, incoming } = roster.state.data;
      if (friends.length !== count || incoming.length) return false;
      assert.ok(!queries.some(({ queryKey }) => queryKey[0] === 'friend-private'));
      assert.ok(!cached.includes(code));
      assert.ok(!JSON.stringify(roster).includes('山城步道'));
      return true;
    }, 'The current friend roster was not persisted');
  };
  const a = await makePage(1280, alice);
  let b = await makePage(360, bob);
  const c = await makePage(360);
  const guest = await makePage(320);
  try {
    // Verify the actual payload without writing test secrets to the host clipboard.
    await a.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.copiedLink = value;
          },
        },
      });
    });
    await a.goto(origin + '/');
    await button(a, '建立第一趟旅行').waitFor();
    assert.equal(await a.locator('nav a[href="/stats"]').count(), 0);
    await menu(a).click();
    await a.getByRole('menuitem', { name: '跨旅行統計' }).click();
    await a.waitForURL((url) => url.pathname === '/stats');
    await primaryFriends(a).click();
    await button(a, '顯示連結').waitFor();
    assert.equal(await primaryFriends(a).getAttribute('aria-current'), 'page');
    assert.equal(await a.getByLabel('輸入完整帳號').getAttribute('placeholder'), '例如 @mika');
    await a.getByText('目前沒有收到的好友邀請。').waitFor();
    assert.match(await a.locator('main').innerText(), /不用再傳邀請連結/);
    assert.equal(await share(a).count(), 0);
    await a.screenshot({ path: join(artifacts, 'friends-wide.png'), fullPage: true });
    await checkAccessibility(a, 'Friends discovery', 'main');
    await button(a, '複製連結').click();
    await button(a, '已複製').waitFor();
    const url = await readLink(a);
    assert.ok(await a.evaluate((expected) => window.copiedLink === expected, url));
    await button(a, 'QR Code').click();
    await a.getByRole('dialog').locator('svg[role="img"]').waitFor();
    await a.getByRole('dialog').screenshot({ path: join(artifacts, 'friends-qr.png') });
    await a.keyboard.press('Escape');
    await a.getByRole('link', { name: '使用說明', exact: true }).click();
    await checkGuide(a);
    await a.goBack();
    await button(a, '顯示連結').waitFor();
    await guest.goto(origin + '/privacy#friends-heading');
    await checkGuide(guest);
    await guest.goto(url);
    await guest.locator('#username').fill(bob);
    assert.equal(await guest.getByText('小莉').count(), 0);
    await guest.locator('#password').fill(password);
    await guest.locator('form button[type=submit]').click();
    await button(guest, '送出好友邀請').waitFor();
    await fit(guest);
    assert.equal(await guest.getByText('小莉').count(), 1);
    await checkAccessibility(guest, 'Friend link after sign-in', 'main');
    await c.goto(url);
    await c.getByRole('tab', { name: '註冊' }).click();
    await c.locator('#username').fill(carol);
    await c.locator('#display_name').fill(profiles.get(carol));
    await c.locator('#email').fill(carol + '@example.test');
    await c.locator('#password').fill(password);
    await c.locator('form button[type=submit]').click();
    await button(c, '送出好友邀請').waitFor();
    assert.ok(c.url() === url);
    await fit(c);
    const organizer = await db.collection('users').findOne({ username: carol });
    assert.equal(
      await db.collection('friendships').countDocuments({ requester: organizer._id }),
      0
    );
    pass(
      'Sign-in and registration preserve the invitation without automatically sending a request'
    );
    await find(a, alice);
    await a.getByText('這是你的帳號').waitFor();
    await find(a, bob);
    await button(a, '送出好友邀請').click();
    await button(a, '收回').waitFor();
    assert.equal(await button(a, '重送').isDisabled(), true);
    const sender = await db.collection('users').findOne({ username: alice });
    const recipient = await db.collection('users').findOne({ username: bob });
    const pair = { requester: sender._id, recipient: recipient._id };
    const request = await db.collection('friendships').findOne(pair);
    assert.equal(request.status, 'pending');
    await db
      .collection('friendships')
      .updateOne(
        { _id: request._id },
        { $set: { createdAt: new Date(Date.now() - 190 * 86400000) } }
      );
    await a.reload();
    await a.getByText(/好友邀請不會自動過期/).waitFor();
    await a.getByRole('region', { name: '送出的邀請' }).screenshot({
      path: join(artifacts, 'friends-outgoing.png'),
    });
    await button(a, '重送').click();
    await a.getByText(/上次重送於/).waitFor();
    assert.equal(await db.collection('friendships').countDocuments(pair), 1);
    await b.goto(origin + '/trips');
    await pendingBadge(b).waitFor();
    await b.getByRole('button', { name: /^通知，\d+ 則未讀$/ }).click();
    await button(b, '全部已讀').click();
    await button(b, '通知').waitFor();
    await b.keyboard.press('Escape');
    await pendingBadge(b).waitFor();
    assert.equal(
      await primaryFriends(b).getAttribute('aria-description'),
      '有 1 則待處理的好友邀請'
    );
    await menu(b).click();
    await b.getByRole('menuitem', { name: /好友.*1/ }).waitFor();
    await b.keyboard.press('Escape');
    await checkFocus(menu(b), 'the avatar before opening the bottom tab');
    await primaryFriends(b).click();
    await button(b, '接受').waitFor();
    assert.equal(await primaryFriends(b).getAttribute('aria-current'), 'page');
    assert.equal(await b.locator('.app-tabs a[aria-current="page"]').count(), 1);
    await button(b, '顯示連結').waitFor();
    await fit(b);
    await b.screenshot({ path: join(artifacts, 'friends-narrow.png'), fullPage: true });
    await checkAccessibility(b, 'Incoming friend request', 'main');
    await b.getByRole('link', { name: '有 1 則待處理的好友邀請' }).click();
    await b.screenshot({ path: join(artifacts, 'friends-incoming.png') });
    await b.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await fit(b);
    await b.evaluate(() => (document.documentElement.style.fontSize = ''));
    await button(b, '接受').click();
    await button(b, '刪除好友「小莉」').waitFor();
    assert.equal(await button(b, '刪除好友「小莉」').innerText(), '刪除好友');
    await checkBadgeCleared(b);
    assert.equal((await db.collection('friendships').findOne(pair)).status, 'accepted');
    assert.equal(await db.collection('trips').countDocuments({ 'members.user': sender._id }), 0);
    await b.locator('.app-tabs a[href="/settings"]').click();
    await button(b, '跨旅行統計').click();
    await b.waitForURL((url) => url.pathname === '/stats');
    assert.equal(
      await b.locator('.app-tabs a[aria-current="page"]').getAttribute('href'),
      '/settings'
    );
    await primaryFriends(b).click();
    await button(b, '刪除好友「小莉」').waitFor();
    await find(b, alice);
    await b.getByText('已是好友').waitFor();
    await button(b, '刪除好友「小莉」').click();
    const removal = b.getByRole('alertdialog');
    await removal.getByText(/不會將對方移出/).waitFor();
    await button(removal, '刪除好友').click();
    await b.getByText(/還沒有好友/).waitFor();
    await b.goto(url);
    await button(b, '送出好友邀請').waitFor();
    assert.equal(await db.collection('friendships').countDocuments(pair), 0);
    await button(b, '送出好友邀請').click();
    await b.getByText('邀請待回覆', { exact: true }).waitFor();
    await a.reload();
    await pendingBadge(a).waitFor();
    await button(a, '拒絕').click();
    await a.getByText('目前沒有收到的好友邀請。').waitFor();
    await checkBadgeCleared(a);
    assert.equal(
      await db
        .collection('friendships')
        .countDocuments({ requester: recipient._id, recipient: sender._id }),
      0
    );
    await a.getByText('連結效期與管理').click();
    await button(a, '重新產生').click();
    await button(a.getByRole('alertdialog'), '取消').click();
    await a.getByRole('alertdialog').waitFor({ state: 'hidden' });
    await button(a, '重新產生').waitFor({ state: 'hidden' });
    await checkFocus(a.getByText('連結效期與管理'), 'the link management disclosure');
    assert.ok((await readLink(a)) === url);
    await a.getByText('連結效期與管理').click();
    await button(a, '撤銷連結').click();
    await button(a.getByRole('alertdialog'), '撤銷連結').click();
    await button(a, '建立邀請連結').waitFor();
    await guest.reload();
    await guest.getByText(/好友連結已失效/).waitFor();
    await button(a, '建立邀請連結').click();
    await button(a, '顯示連結').waitFor();
    const renewed = await readLink(a);
    assert.ok(renewed !== url);
    assert.deepEqual(failures, []);
    pass(
      'Friends from an empty account, exact search, reminders, badge, accept, remove and decline via link'
    );
    await b.goto(renewed);
    await button(b, '送出好友邀請').click();
    await b.getByText('邀請待回覆', { exact: true }).waitFor();
    await a.reload();
    await pendingBadge(a).waitFor();
    await button(a, '封鎖邀請').waitFor();
    await find(a, bob);
    await button(a, '接受好友邀請').waitFor();
    await button(a, '封鎖邀請').click();
    await button(a.getByRole('alertdialog'), '封鎖邀請').click();
    await a.getByText('目前沒有收到的好友邀請。').waitFor();
    await a.getByRole('alertdialog').waitFor({ state: 'hidden' });
    await checkBadgeCleared(a);
    assert.equal(await a.getByLabel('輸入完整帳號').inputValue(), '');
    await find(a, bob);
    await a.getByText(/找不到可邀請的帳號/).waitFor();
    await a.getByText('已封鎖的帳號').click();
    await button(a, '解除封鎖').waitFor();
    await b.reload();
    await b.getByText(/好友連結已失效/).waitFor();
    await checkCache(a, sender, 0);
    await button(a, '解除封鎖').click();
    await a.getByText('目前沒有封鎖的帳號。').waitFor();
    assert.equal(
      await db.collection('friendships').countDocuments({ requester: recipient._id }),
      0
    );
    pass(
      'Blocking clears search results, hides both identities and leaves no private link or block list in the offline cache'
    );
    const fixture = async (name, users) => {
      const hashCode = randomUUID().slice(0, 8);
      const now = new Date();
      const { insertedId } = await db.collection('trips').insertOne({
        name,
        hashCode,
        description: '',
        baseCurrency: 'TWD',
        startDate: now,
        endDate: now,
        createdAt: now,
        currencySettings: null,
        members: users.map((user, index) => ({
          user: user._id,
          role: index ? 'member' : 'admin',
          joinedAt: now,
          archivedAt: null,
          budget: null,
        })),
      });
      return {
        id: String(insertedId),
        hashCode,
        settings: origin + '/trips/' + insertedId + '/settings#members',
      };
    };
    // A member shares the link, while a different account administers the trip.
    const linkTrip = await fixture('淡水小旅行', [organizer, sender]);
    await a.goto(linkTrip.settings);
    await button(a, '邀請成員').click();
    await button(a, '邀請連結').click();
    await button(a, '複製邀請連結').click();
    const invite = await a.evaluate(() => window.copiedLink);
    assert.ok(invite.startsWith(origin + '/join/' + linkTrip.hashCode + '?by='));
    assert.ok(!invite.includes(String(sender._id)));
    // Start from an anonymous browser. Authentication must preserve the member's signed link.
    await b.close();
    b = await makePage(360);
    // Joining uses client navigation. The old document may already have fired
    // networkidle while the new trip is still prefetching its tabs in WebKit.
    const pendingReads = new Set();
    let lastRead = 0;
    b.on('request', (request) => pendingReads.add(request));
    const settled = (request) => {
      pendingReads.delete(request);
      lastRead = Date.now();
    };
    b.on('requestfinished', settled);
    b.on('requestfailed', settled);
    const waitForTrip = async () => {
      await b.getByText('尚未規劃行程', { exact: true }).waitFor();
      await eventually(
        () => !pendingReads.size && Date.now() - lastRead >= 500,
        'The joined trip is still loading before leaving the page'
      );
    };
    await b.goto(invite);
    const hint = b.getByText(/加入旅行不會自動加好友/);
    await hint.waitFor();
    await button(b, '登入後加入').click();
    await b.locator('#username').fill(bob);
    await b.locator('#password').fill(password);
    await b.locator('form button[type=submit]').click();
    await button(b, '加入此旅行').waitFor();
    assert.ok(b.url() === invite);
    await hint.waitFor();
    await fit(b);
    await button(b, '加入此旅行').click();
    await b.waitForURL(origin + '/trips/' + linkTrip.id);
    await b.getByText('要和分享連結的 小莉 成為好友嗎？').waitFor();
    const visiblePrompt = () => onScreen(button(b, '成為好友'));
    await eventually(visiblePrompt, 'The invitation prompt is outside the viewport after joining');
    await fit(b);
    await b.screenshot({ path: join(artifacts, 'friends-joined.png') });
    await button(b, '略過').click();
    await button(b, '成為好友').waitFor({ state: 'hidden' });
    await waitForTrip();
    await b.reload({ waitUntil: 'networkidle' });
    await b.getByText('尚未規劃行程', { exact: true }).waitFor();
    assert.equal(await button(b, '成為好友').count(), 0);
    const repeat = await fixture('金山一日遊', [sender]);
    await b.goto(origin + '/join/' + repeat.hashCode);
    await button(b, '加入此旅行').click();
    await b.waitForURL(origin + '/trips/' + repeat.id);
    await waitForTrip();
    assert.equal(await button(b, '成為好友').count(), 0);
    assert.equal(
      await db.collection('friendships').countDocuments({ requester: recipient._id }),
      0
    );

    const codeTrip = await fixture('北投溫泉', [organizer]);
    await b.goto(origin + '/trips');
    await button(b, '加入旅行').click();
    const joinDialog = b.getByRole('dialog');
    await hint.waitFor();
    await joinDialog.screenshot({ path: join(artifacts, 'friends-join-dialog.png') });
    await joinDialog.getByRole('textbox').fill(codeTrip.hashCode);
    await button(joinDialog, '加入').click();
    await b.waitForURL(origin + '/trips/' + codeTrip.id);
    await b.getByText('要和旅行管理員 阿晴 成為好友嗎？').waitFor();
    await eventually(
      visiblePrompt,
      'The invitation prompt is outside the viewport after entering a code'
    );
    await button(b, '成為好友').click();
    await button(b, '成為好友').waitFor({ state: 'hidden' });
    await c.goto(origin + '/settings/friends');
    await button(c, '接受').click();
    await button(c, '刪除好友「阿波」').waitFor();
    pass('Travel invitation attribution, skip, bare-code join and optional friend request');

    const solo = await fixture('南庄老街', [sender]);
    await a.goto(solo.settings);
    await a.setViewportSize({ width: 360, height: 850 });
    const inviteTrigger = button(a, '邀請成員');
    const picker = a.getByRole('dialog');
    const openPicker = async () => {
      await inviteTrigger.click();
      await button(a, '從好友加入').click();
      await picker.getByText(/成為好友不會自動加入旅行/).waitFor();
    };
    const checkMenuClosed = async () => {
      await picker.waitFor({ state: 'hidden' });
      await checkFocus(inviteTrigger, 'the invite button');
      assert.equal(await inviteTrigger.getAttribute('aria-expanded'), 'false');
      assert.equal(await button(a, '從好友加入').count(), 0);
    };
    await openPicker();
    await checkFocus(picker.getByLabel('輸入完整帳號'), 'friend search when the list is empty');
    await button(picker, '取消').click();
    await checkMenuClosed();
    await inviteTrigger.click();
    await button(a, '邀請連結').click();
    await button(a, '新增虛擬成員').click();
    await picker.getByLabel('成員名稱').waitFor();
    await a.keyboard.press('Escape');
    await checkMenuClosed();
    await openPicker();
    await find(a, carol);
    await button(picker, '送出好友邀請').click();
    await button(picker, '邀請加入這趟旅行').click();
    await button(picker, '複製邀請連結').waitFor();
    await picker.screenshot({ path: join(artifacts, 'friends-invite-to-trip.png') });
    await button(picker, '複製邀請連結').click();
    assert.ok(
      (await a.evaluate(() => window.copiedLink)).startsWith(
        origin + '/join/' + solo.hashCode + '?by='
      )
    );
    await fit(a);
    assert.ok(await picker.evaluate((element) => element.scrollWidth <= element.clientWidth + 1));
    await checkAccessibility(a, 'Adding friends to a trip', '[role="dialog"]');
    assert.equal(
      await db
        .collection('trips')
        .countDocuments({ hashCode: solo.hashCode, 'members.user': organizer._id }),
      0
    );
    await c.reload();
    await button(c, '接受').click();
    await button(c, '刪除好友「小莉」').waitFor();
    await a.reload();
    await openPicker();
    const friendChoice = picker.getByRole('checkbox', { name: /阿晴/ });
    await friendChoice.waitFor();
    await checkFocus(friendChoice, 'the newly accepted friend');
    await picker.screenshot({ path: join(artifacts, 'friends-picker.png') });
    await a.keyboard.press('Escape');
    await checkMenuClosed();
    await a.setViewportSize({ width: 320, height: 760 });
    await a.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await inviteTrigger.press('Enter');
    await button(a, '從好友加入').press('Enter');
    await checkFocus(friendChoice, 'the first available friend');
    await eventually(() => onScreen(friendChoice), 'The focused checkbox is clipped at 200%');
    const friendName = picker.getByText('阿晴', { exact: true });
    assert.ok(await onScreen(friendName));
    assert.ok(
      await friendName.evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1)
    );
    await picker.screenshot({ path: join(artifacts, 'friends-picker-large.png') });
    await a.keyboard.press('Space');
    await button(picker, '加入 1 人').click();
    await checkMenuClosed();
    await a.evaluate(() => (document.documentElement.style.fontSize = ''));
    await a.setViewportSize({ width: 360, height: 850 });
    assert.equal(
      await db
        .collection('trips')
        .countDocuments({ hashCode: solo.hashCode, 'members.user': organizer._id }),
      1
    );
    await a.getByText('已是好友', { exact: true }).waitFor();
    assert.equal(await button(a, '設為管理員').innerText(), '設為管理員');
    assert.equal(await button(a, '移除成員').innerText(), '移除成員');
    await fit(a);
    await a.screenshot({ path: join(artifacts, 'friends-roster.png') });
    await a.waitForLoadState('networkidle');
    pass('Search in trip settings, optional trip link, explicit direct addition after acceptance');
    await fixture('山城步道', [organizer, recipient]);
    await c.reload({ waitUntil: 'networkidle' });
    await c.getByText(/共同旅行 3 趟.*山城步道/).waitFor();
    await c.getByText(/共同旅行 2 趟.*南庄老街/).waitFor();
    await checkCache(c, organizer, 2);
    await fit(c);
    await c.screenshot({ path: join(artifacts, 'friends-shared.png'), fullPage: true });
    await c.goto(origin + '/trips/' + linkTrip.id, { waitUntil: 'networkidle' });
    await button(c, '記支出').click();
    await c.locator('#expense-amount').fill('100');
    const splitButton = c.getByRole('button', { name: /分帳對象/ });
    await splitButton.waitFor();
    if ((await splitButton.getAttribute('aria-expanded')) !== 'true') await splitButton.click();
    const rows = c.locator('[data-split-name]');
    await rows.first().filter({ hasText: '阿波' }).waitFor();
    assert.deepEqual(await rows.allTextContents(), ['阿波', '小莉', '阿晴']);
    const choice = c.locator('#split-' + organizer._id);
    assert.equal(await choice.getAttribute('aria-checked'), 'true');
    const amount = await choice.evaluate((el) => el.closest('div.rounded-lg').innerText);
    assert.match(amount, /33\.34/);
    await choice.scrollIntoViewIfNeeded();
    await fit(c);
    await c.screenshot({ path: join(artifacts, 'friends-split.png') });
    pass(
      'Shared trip names and counts, frequent friends first, unchanged remainder in quick entry'
    );
    assert.deepEqual(failures, []);
  } catch (error) {
    for (const [name, tab] of [
      ['a', a],
      ['b', b],
      ['c', c],
      ['guest', guest],
    ]) {
      await tab
        .screenshot({ path: join(artifacts, 'friends-failure-' + name + '.png'), fullPage: true })
        .catch(() => {});
    }
    throw error;
  } finally {
    await Promise.all([a.close(), b.close(), c.close(), guest.close()]);
  }
}
