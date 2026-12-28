import assert from 'node:assert/strict';

/** The signed-in tab and the old mailbox use separate browser contexts. Loopback only. */
export async function verifyEmailBrowser({ tab, home, origin, db, userId, mailbox }) {
  const original = 'second@example.invalid';
  const target = 'updated@example.invalid';
  const currentAddress = async () => (await db.collection('users').findOne({ _id: userId })).email;
  const proposals = db.collection('emailchangecodes');
  const session = async () => (await tab.context().cookies(home)).find((c) => c.name === 'session');
  const signedIn = await session();
  assert(signedIn && (await currentAddress()) === original);
  // Use the app navigation. A forced document replacement here would abort
  // the new user's first unread-count request during hydration.
  await tab.locator('.app-tabs a[href="/settings"]').click();
  await tab.waitForURL(home + 'settings');
  await tab.locator('a[href="/settings/account"]').first().click();
  await tab.waitForURL(home + 'settings/account');
  const cancel = tab.getByRole('button', { name: 'Cancel pending change', exact: true });
  await tab.locator('#email').waitFor();
  assert.equal(await cancel.count(), 0);
  await tab.locator('#email').fill(target);
  await tab.getByRole('button', { name: 'Send both emails', exact: true }).click();
  await tab.locator('#emailCode').waitFor();
  await cancel.waitFor();
  const response = await fetch(mailbox.url + '/messages', {
    headers: { Authorization: 'Bearer ' + mailbox.token },
  });
  assert(response.ok);
  const { messages } = await response.json();
  const mail = (address) => messages.filter((m) => [m.to].flat().includes(address));
  assert.equal(mail(original).length, 1);
  assert.equal(mail(target).length, 1);
  const link = mail(original)[0]
    .text.split(/\s+/)
    .find((word) => word.startsWith(origin + '/email-change#'));
  const code = mail(target)[0].text.match(/\b\d{6}\b/)?.[0];
  assert(link && code);
  assert(!mail(target)[0].text.includes('/email-change#'));
  assert(!mail(original)[0].text.split(/\s+/).includes(code));
  const submit = async () => {
    await tab.locator('#emailCode').fill(code);
    await tab.getByRole('button', { name: 'Confirm change', exact: true }).click();
  };
  await submit();
  await tab.getByText(/Approve the request in your current inbox first/).waitFor();
  assert.equal(await currentAddress(), original);
  const guest = await tab
    .context()
    .browser()
    .newContext({ viewport: { width: 320, height: 640 } });
  try {
    await guest.addCookies([{ name: 'NEXT_LOCALE', value: 'en', url: origin }]);
    const review = await guest.newPage();
    const requests = [];
    review.on('request', (request) => requests.push(request.url()));
    await review.goto(link);
    await review.getByText(target, { exact: true }).waitFor();
    const row = await proposals.findOne({ user: userId });
    assert.equal(row.review.approved, false);
    assert.equal(row.attempts, 0);
    assert.equal(new URL(review.url()).hash.length, 0);
    assert(!requests.some((url) => url.includes(link.split('#')[1]) || url.includes('/_vercel/')));
    assert(await review.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await review.getByRole('button', { name: 'Approve this address', exact: true }).click();
    await review.getByText(/^Approved\./).waitFor();
    assert.equal(await currentAddress(), original);
    assert(!(await guest.cookies()).some((c) => c.name === 'session'));
    // A discarded application screen can resume without sending another pair.
    await tab.reload();
    await cancel.waitFor();
    await tab.locator('#email').fill(target);
    await tab.getByRole('button', { name: 'I already have a code' }).click();
    await submit();
    await tab.getByText('Current email: ' + target, { exact: true }).waitFor();
    assert.equal(await cancel.count(), 0);
    assert.equal(await currentAddress(), target);
    assert.equal(await proposals.countDocuments({ user: userId }), 0);
    assert((await session())?.value === signedIn.value);
    await review.goto('about:blank');
    await review.goto(link);
    await review.getByText(/This link is no longer valid/).waitFor();
    assert.equal(await review.evaluate(async () => !!(await caches.match('/email-change'))), false);
  } finally {
    await guest.close();
  }
}
