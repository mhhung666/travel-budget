/* global __dirname */
const fs = require('node:fs');
const path = require('node:path');
const {
  withMainActivity,
  withInfoPlist,
  withEntitlementsPlist,
  withXcodeProject,
} = require('expo/config-plugins');

const targetName = 'TravelDay';
const groupsKey = 'com.apple.security.application-groups';
function identifiers(config) {
  const bundle = config.ios?.bundleIdentifier;
  if (!bundle || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundle))
    throw new Error('Set a valid iOS bundleIdentifier before generating TravelDay.');
  return { bundle: bundle + '.' + targetName, group: 'group.' + bundle + '.travelday' };
}

// Keep the host and extension on the same attributes, deployment floor and application version.
// Generated iOS projects are disposable. Repeated prebuilds update the existing target in place.
function addTarget(config) {
  const project = config.modResults;
  const objects = project.hash.project.objects;
  const dir = path.join(config.modRequest.platformProjectRoot, targetName);
  const { bundle, group } = identifiers(config);
  fs.mkdirSync(dir, { recursive: true });
  for (const [subdir, name] of [
    ['ios', 'JourneyPlan.swift'],
    ['widget', 'TravelDay.swift'],
    ['widget', 'TravelDay-Info.plist'],
    ['widget', 'TravelDay.entitlements'],
  ]) {
    const source = fs.readFileSync(path.join(__dirname, subdir, name), 'utf8');
    fs.writeFileSync(path.join(dir, name), source.replaceAll('__TRAVEL_DAY_GROUP__', group));
  }
  let target = Object.values(project.pbxNativeTargetSection()).find(
    (entry) => entry.isa === 'PBXNativeTarget' && entry.name.replaceAll('"', '') === targetName
  );
  if (!target) {
    objects.PBXTargetDependency ??= {};
    objects.PBXContainerItemProxy ??= {};
    const created = project.addTarget(targetName, 'app_extension', targetName, bundle);
    target = created.pbxNativeTarget;
    const key = project.addPbxGroup([], targetName, targetName).uuid;
    project.addToPbxGroup(key, project.getFirstProject().firstProject.mainGroup);
    project.addBuildPhase([], 'PBXSourcesBuildPhase', 'Sources', created.uuid);
    project.addBuildPhase([], 'PBXFrameworksBuildPhase', 'Frameworks', created.uuid);
    for (const file of ['TravelDay.swift', 'JourneyPlan.swift']) {
      project.addSourceFile(file, { target: created.uuid }, key);
    }
    // Embed before CocoaPods scripts so their input lists cannot form a build cycle.
    const phases = project.getFirstTarget().firstTarget.buildPhases;
    const index = phases.findIndex((phase) => phase.comment === 'Copy Files');
    const sources = phases.findIndex((phase) => phase.comment === 'Sources');
    if (index > sources && sources >= 0) phases.splice(sources + 1, 0, ...phases.splice(index, 1));
  }
  const list = objects.XCConfigurationList[target.buildConfigurationList];
  for (const entry of list.buildConfigurations) {
    Object.assign(objects.XCBuildConfiguration[entry.value].buildSettings, {
      PRODUCT_BUNDLE_IDENTIFIER: '"' + bundle + '"',
      CODE_SIGN_ENTITLEMENTS: targetName + '/' + targetName + '.entitlements',
      CURRENT_PROJECT_VERSION: config.ios?.buildNumber ?? '1',
      MARKETING_VERSION: config.version,
      IPHONEOS_DEPLOYMENT_TARGET: '16.4',
      SWIFT_VERSION: '5.0',
      APPLICATION_EXTENSION_API_ONLY: 'YES',
      TARGETED_DEVICE_FAMILY: config.ios?.supportsTablet ? '"1,2"' : '1',
    });
  }
  return config;
}

// A restored singleTask can receive the widget tap before React subscribes.
// Android keeps the original launcher intent unless onNewIntent calls setIntent.
function keepTodayLink(mod) {
  const source = mod.modResults;
  const marker = '// TravelDay widget handoff';
  if (source.contents.includes(marker)) return mod;
  const declaration = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
  if (
    source.language !== 'kt' ||
    !declaration.test(source.contents) ||
    /fun onNewIntent\(/.test(source.contents)
  ) {
    throw new Error('Review the generated MainActivity before integrating TravelDay links.');
  }
  source.contents = source.contents.replace(
    declaration,
    (header) =>
      header +
      `
  ${marker}
  override fun onNewIntent(intent: android.content.Intent) {
    if (intent.dataString == "travelbudget:///today" || getIntent()?.dataString == "travelbudget:///today") {
      setIntent(intent)
    }
    super.onNewIntent(intent)
  }
`
  );
  return mod;
}

module.exports = function withTravelDay(config) {
  config = withMainActivity(config, keepTodayLink);
  // Expo Go, the browser export and Android-only builds need no iOS identifier.
  if (!config.ios?.bundleIdentifier) return config;
  const { group } = identifiers(config);
  config = withEntitlementsPlist(config, (mod) => {
    mod.modResults[groupsKey] = [...new Set([...(mod.modResults[groupsKey] ?? []), group])];
    return mod;
  });
  config = withInfoPlist(config, (mod) => {
    mod.modResults.TravelDayGroup = group;
    mod.modResults.NSSupportsLiveActivities = true;
    return mod;
  });
  return withXcodeProject(config, addTarget);
};
