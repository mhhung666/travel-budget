import { describe, expect, it, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getRoutes } from 'expo-router/build/getRoutes';
import {
  StackActions,
  StackRouter,
  TabRouter,
  isActionHandled,
} from 'expo-router/build/react-navigation/routers/index';
import { handled, initialStack, initialTabs } from '../../test/routerState';
import type { RouteNode } from 'expo-router/build/Route';
import type { RequireContext } from 'expo-router/build/types';
import { selectTab } from './tabNavigation';
import { goBack } from './navigation';

const navigation = vi.hoisted(() => ({ canGoBack: vi.fn(), back: vi.fn(), replace: vi.fn() }));
vi.mock('expo-router', () => ({ router: navigation }));

it('preserves every existing public URL and keeps forms outside both sets of tabs', () => {
  const files = readdirSync(fileURLToPath(new URL('../app', import.meta.url)), { recursive: true })
    .filter((file): file is string => typeof file === 'string' && file.endsWith('.tsx'))
    .map((file) => `./${file}`);
  const context = Object.assign(<T>() => ({ default: () => null }) as T, {
    keys: () => files,
    resolve: (key: string) => key,
    id: 'test-routes',
  }) satisfies RequireContext;
  const root = getRoutes(context, { importMode: 'lazy', ignoreEntryPoints: true })!;
  const leaves = new Map<string, string[]>();
  function collect(node: RouteNode, ancestors: string[] = []) {
    const path = [...ancestors, node.route];
    if (node.type === 'route' && !node.generated) {
      const url =
        '/' +
        path
          .flatMap((part) => part.split('/'))
          .filter((part) => part && !part.startsWith('(') && part !== 'index')
          .join('/');
      expect(leaves.has(url), `duplicate URL ${url}`).toBe(false);
      leaves.set(url, path);
    }
    node.children.forEach((child) => collect(child, path));
  }
  collect(root);
  for (const url of [
    '/trips',
    '/trips/[id]',
    '/trips/[id]/expenses',
    '/trips/[id]/settlement',
    '/me',
  ]) {
    expect(leaves.get(url), url).toContain('(tabs)');
  }
  for (const url of [
    '/trips/create',
    '/trips/join',
    '/trips/operations',
    '/trips/[id]/invitation',
    '/trips/[id]/expenses/new',
    '/trips/[id]/expenses/edit',
    '/trips/[id]/expenses/[expenseId]',
    '/trips/[id]/payments/edit',
    '/record',
    '/drafts/[id]',
    '/queue',
    '/work',
  ]) {
    expect(leaves.get(url), url).toBeDefined();
    expect(leaves.get(url), url).not.toContain('(tabs)');
  }
});

describe('stable sibling navigation with the installed native routers', () => {
  it('switches without duplicating routes or losing the trip stack, and ignores the active tab', () => {
    const options = { routeNames: ['trips', 'me'], routeGetIdList: {} };
    const tabs = TabRouter({ backBehavior: 'history', initialRouteName: 'trips' });
    let state = initialTabs(options.routeNames);
    const childRouter = StackRouter({ initialRouteName: 'index' });
    const childOptions = { routeNames: ['index', '[id]'], routeGetIdList: {} };
    const child = handled(
      childRouter.getStateForAction(
        initialStack(childOptions.routeNames),
        StackActions.push('[id]', { id: 'TEST-trip' }),
        childOptions
      )
    );
    state = {
      ...state,
      routes: state.routes.map((route) =>
        route.name === 'trips' ? { ...route, state: child } : route
      ),
    };
    const tripsKey = state.routes[0].key;
    const emit = vi.fn(() => ({ defaultPrevented: false }));
    const navigate = vi.fn((name: string) => {
      state = handled(
        tabs.getStateForAction(state, { type: 'NAVIGATE', payload: { name } }, options)
      );
    });
    const props = () =>
      ({ state, navigation: { emit, navigate } }) as unknown as Parameters<typeof selectTab>[0];
    selectTab(props(), 'trips');
    selectTab(props(), 'unknown');
    expect(navigate).not.toHaveBeenCalled();
    selectTab(props(), 'me');
    expect(state.index).toBe(1);
    expect(emit).not.toHaveBeenCalled();
    const keys = state.routes.map((route) => route.key);
    expect(keys[0]).toBe(tripsKey);
    selectTab(props(), 'trips');
    for (let i = 0; i < 8; i++) {
      selectTab(props(), 'me');
      selectTab(props(), 'trips');
    }
    expect(state.routes.map((route) => route.key)).toEqual(keys);
    expect(state.routes).toHaveLength(2);
    expect(state.routes[0]).toMatchObject({ state: child });
    expect(emit).toHaveBeenCalledWith({
      type: 'tabPress',
      target: keys[1],
      canPreventDefault: true,
    });
    emit.mockReturnValue({ defaultPrevented: true });
    selectTab(props(), 'me');
    expect(state.index).toBe(0);
  });
  it('switches the SDK 58 bottom bar by route key and honors a prevented tab press', () => {
    const emit = vi.fn(() => ({ defaultPrevented: false }));
    const navigateToTab = vi.fn();
    const bar = {
      state: {
        index: 0,
        routes: [
          { name: 'trips', key: 't-0' },
          { name: 'me', key: 'm-1' },
        ],
      },
      emitter: { emit },
      navigateToTab,
    } as unknown as Parameters<typeof selectTab>[0];
    selectTab(bar, 'trips');
    selectTab(bar, 'unknown');
    expect(emit).not.toHaveBeenCalled();
    selectTab(bar, 'me');
    expect(emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'm-1', canPreventDefault: true });
    expect(navigateToTab).toHaveBeenCalledExactlyOnceWith('m-1');
    emit.mockReturnValue({ defaultPrevented: true });
    selectTab(bar, 'me');
    expect(navigateToTab).toHaveBeenCalledTimes(1);
  });
  it.each(['trips', '(local)'])(
    'replaces the picker with %s, then cancels to the original mounted tab screen',
    (target) => {
      const stack = StackRouter({ initialRouteName: '(tabs)' });
      const options = {
        routeNames: ['(tabs)', 'trips', '(local)', 'record'],

        routeGetIdList: {},
      };
      let state = initialStack(options.routeNames);
      const origin = state.routes[0].key;
      state = handled(stack.getStateForAction(state, StackActions.push('record'), options));
      state = handled(stack.getStateForAction(state, StackActions.replace(target), options));
      expect(state.routes.map((route) => route.name)).toEqual(['(tabs)', target]);
      state = handled(stack.getStateForAction(state, { type: 'GO_BACK' }, options));
      expect(state.routes).toHaveLength(1);
      expect(state.routes[0].key).toBe(origin);
    }
  );
  it('does not visit earlier trip tabs on Back, while global tabs keep history', () => {
    const trip = TabRouter({ backBehavior: 'none' });
    const options = {
      routeNames: ['index', 'expenses', 'settlement'],

      routeGetIdList: {},
    };
    const state = handled(
      trip.getStateForAction(
        initialTabs(options.routeNames),
        { type: 'NAVIGATE', payload: { name: 'expenses' } },
        options
      )
    );
    expect(isActionHandled(trip.getStateForAction(state, { type: 'GO_BACK' }, options))).toBe(
      false
    );
  });
});

it('backs out to the existing origin, and uses the declared parent for a direct entry', () => {
  navigation.canGoBack.mockReturnValue(true);
  goBack('/trips');
  expect(navigation.back).toHaveBeenCalledOnce();
  expect(navigation.replace).not.toHaveBeenCalled();
  navigation.canGoBack.mockReturnValue(false);
  goBack('/trips');
  expect(navigation.replace).toHaveBeenCalledWith('/trips');
});
