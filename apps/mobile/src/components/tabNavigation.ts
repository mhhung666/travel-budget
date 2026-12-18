import type { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';

type TabsProps = ComponentProps<typeof Tabs>;
type Bar = Parameters<NonNullable<TabsProps['tabBar']>>[0];
type Layout = Parameters<NonNullable<TabsProps['layout']>>[0];
export type TabBarProps =
  Pick<Bar, 'state' | 'emitter' | 'navigateToTab'> | Pick<Layout, 'state' | 'navigation'>;

/** Switch within the mounted navigator, preserving each tab's nested history. */
export function selectTab(props: TabBarProps, name: string, parentParams?: Record<string, string>) {
  const { routes, index } = props.state;
  if (routes[index]?.name === name) return;
  const route = routes.find((item) => item.name === name);

  // SDK 58's bar includes placeholder routes and switches by key. The layout
  // (compact menu and trip tabs) only exposes keys for visited screens.
  if (route) {
    const emitter: Bar['emitter'] = 'emitter' in props ? props.emitter : props.navigation;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return;
  }
  if ('navigateToTab' in props) {
    if (route) props.navigateToTab(route.key);
    return;
  }
  // A first visit must supply the parent trip id even if the child has no params yet.
  if (!route && !props.state.routeNames.includes(name)) return;
  props.navigation.navigate(
    name,
    parentParams ? { ...route?.params, ...parentParams } : route?.params
  );
}
