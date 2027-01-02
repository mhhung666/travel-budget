/** Run only with the disposable accounts and local MongoDB of the browser harness. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { checkAccessibility } from './browser-accessibility.mjs';

export async function verifyFriendsBrowser({ db, browser, origin, artifacts, pass }) {
  const id = randomUUID().slice(0, 8);
  const password = randomUUID();
  const alice = 'alice-' + id;
  const bob = 'bob-' + id;
  const profiles = new Map([
    [alice, '小莉'],
    [bob, '阿波'],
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
  const menu = (page) => button(page, '開啟使用者選單');
  const share = (page) => page.getByRole('textbox', { name: '我的好友邀請連結' });
  const find = async (page, user) => {
    await page.getByLabel('輸入完整帳號').fill('@' + user);
    await button(page, '搜尋').click();
  };
  const a = await makePage(1280, alice);
  const b = await makePage(360, bob);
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
    await a.goto(origin + '/trips');
    await button(a, '建立第一趟旅行').waitFor();
    await menu(a).click();
    await a.getByRole('menuitem', { name: '好友', exact: true }).click();
    await share(a).waitFor();
    await a.getByText('目前沒有收到的好友邀請。').waitFor();
    assert.match(await a.locator('main').innerText(), /不用再傳邀請連結/);
    const url = await share(a).inputValue();
    assert.ok(url.startsWith(origin + '/friend-invite#'));
    await a.screenshot({ path: join(artifacts, 'friends-wide.png'), fullPage: true });
    await checkAccessibility(a, 'Friends discovery', 'main');
    await button(a, '複製連結').click();
    await button(a, '已複製').waitFor();
    assert.ok(await a.evaluate((expected) => window.copiedLink === expected, url));
    await button(a, 'QR Code').click();
    await a.getByRole('dialog').locator('svg[role="img"]').waitFor();
    await a.getByRole('dialog').screenshot({ path: join(artifacts, 'friends-qr.png') });
    await a.keyboard.press('Escape');
    await guest.goto(url);
    await guest.locator('#username').fill(bob);
    assert.equal(await guest.getByText('小莉').count(), 0);
    await guest.locator('#password').fill(password);
    await guest.locator('form button[type=submit]').click();
    await button(guest, '送出好友邀請').waitFor();
    await fit(guest);
    assert.equal(await guest.getByText('小莉').count(), 1);
    await checkAccessibility(guest, 'Friend link after sign-in', 'main');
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
        { $set: { createdAt: new Date(Date.now() - 25 * 3600000) } }
      );
    await a.reload();
    await button(a, '重送').click();
    await a.getByText(/上次重送於/).waitFor();
    assert.equal(await db.collection('friendships').countDocuments(pair), 1);
    await b.goto(origin + '/trips');
    await b.locator('[aria-description="有 1 則待處理的好友邀請"]').waitFor();
    await menu(b).click();
    await b.getByRole('menuitem', { name: /好友.*1/ }).click();
    await button(b, '接受').waitFor();
    await share(b).waitFor();
    await fit(b);
    await b.screenshot({ path: join(artifacts, 'friends-narrow.png'), fullPage: true });
    await checkAccessibility(b, 'Incoming friend request', 'main');
    await b.getByRole('link', { name: '有 1 則待處理的好友邀請' }).click();
    await b.evaluate(() => (document.documentElement.style.fontSize = '200%'));
    await fit(b);
    await b.evaluate(() => (document.documentElement.style.fontSize = ''));
    await button(b, '接受').click();
    await button(b, '刪除好友「小莉」').waitFor();
    assert.equal((await db.collection('friendships').findOne(pair)).status, 'accepted');
    assert.equal(await db.collection('trips').countDocuments({ 'members.user': sender._id }), 0);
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
    await button(a, '拒絕').click();
    await a.getByText('目前沒有收到的好友邀請。').waitFor();
    assert.equal(
      await db
        .collection('friendships')
        .countDocuments({ requester: recipient._id, recipient: sender._id }),
      0
    );
    await a.getByText('連結效期與管理').click();
    await button(a, '撤銷連結').click();
    await button(a.getByRole('alertdialog'), '撤銷連結').click();
    await button(a, '建立邀請連結').waitFor();
    await guest.reload();
    await guest.getByText(/好友連結已失效/).waitFor();
    await button(a, '建立邀請連結').click();
    await share(a).waitFor();
    assert.notEqual(await share(a).inputValue(), url);
    assert.deepEqual(failures, []);
    pass(
      'Friends from an empty account, exact search, reminders, badge, accept, remove and decline via link'
    );
  } catch (error) {
    for (const [name, tab] of [
      ['a', a],
      ['b', b],
      ['guest', guest],
    ]) {
      await tab
        .screenshot({ path: join(artifacts, 'friends-failure-' + name + '.png'), fullPage: true })
        .catch(() => {});
    }
    throw error;
  } finally {
    await Promise.all([a.close(), b.close(), guest.close()]);
  }
}
