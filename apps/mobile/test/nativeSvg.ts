import { vi } from 'vitest';

// Node cannot load the platform-specific native SVG view managers.
// Keep the app's actual paths, props and accessibility markup visible in component tests.
vi.mock('react-native-svg', () => ({ default: 'Svg', Path: 'Path', G: 'G' }));
