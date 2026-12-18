// Use Expo Router's installed state machine without loading the React Native renderer in Node.
import { createInitialState } from 'expo-router/build/react-navigation/core/createInitialState';
import {
  isActionHandled,
  type NavigationState,
  type ParamListBase,
  type RouterActionHandling,
  type RouterActionResult,
  type StackNavigationState,
  type TabNavigationState,
} from 'expo-router/build/react-navigation/routers/index';

export function initialTabs(routeNames: string[], initialRouteName = routeNames[0]) {
  return createInitialState<TabNavigationState<ParamListBase>>({
    routeNames,
    initialRouteName,
    parentChain: 'tabs',
  });
}

export function initialStack(routeNames: string[]) {
  return createInitialState<StackNavigationState<ParamListBase>>({
    routeNames,
    parentChain: 'stack',
  });
}

export function handled<S extends NavigationState>(
  result: RouterActionResult<S> | RouterActionHandling.Unhandled | null
): S {
  if (!isActionHandled(result)) throw new Error('Expected the navigator to handle the action');
  return result.state;
}
