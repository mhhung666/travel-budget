import assert from 'node:assert/strict';
import { test } from 'node:test';
import withTravelDay from '../modules/travel-companion/app.plugin.js';

async function run(mod, modResults) {
  const result = await mod({ modRequest: {}, modResults });
  return result.modResults;
}

test('Android hands a restored activity the generic widget URL once before React starts', async () => {
  const { mods } = withTravelDay({});
  assert.equal(mods.ios, undefined);
  const generated = await run(mods.android.mainActivity, {
    language: 'kt',
    contents: 'class MainActivity : ReactActivity() {\n}',
  });
  const repeated = await run(mods.android.mainActivity, { ...generated });
  assert.equal(repeated.contents, generated.contents);
  assert.match(repeated.contents, /intent\.dataString == "travelbudget:\/\/\/today"/);
  assert.match(repeated.contents, /setIntent\(intent\)[\s\S]*super\.onNewIntent\(intent\)/);
  assert.equal(repeated.contents.match(/override fun onNewIntent/g)?.length, 1);
  await assert.rejects(
    run(mods.android.mainActivity, {
      language: 'kt',
      contents:
        'class MainActivity : ReactActivity() { override fun onNewIntent(intent: Intent) {} }',
    })
  );
});

test('iOS groups follow the supplied host bundle and preserve other entitlements', async () => {
  const { mods } = withTravelDay({ ios: { bundleIdentifier: 'example.travel.debug' } });
  const key = 'com.apple.security.application-groups';
  const group = 'group.example.travel.debug.travelday';
  const first = await run(mods.ios.entitlements, { [key]: ['group.other'], other: true });
  const second = await run(mods.ios.entitlements, first);
  assert.deepEqual(second, { [key]: ['group.other', group], other: true });
  const plist = await run(mods.ios.infoPlist, {});
  assert.equal(plist.TravelDayGroup, group);
  assert.equal(plist.NSSupportsLiveActivities, true);
  assert.throws(() => withTravelDay({ ios: { bundleIdentifier: 'invalid/../id' } }));
});
