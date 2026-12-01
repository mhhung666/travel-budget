import type { PropsWithChildren, ReactNode } from 'react';
import { InputAccessoryView, Keyboard, Platform, Pressable, Text, View } from 'react-native';
import { sizing, spacing, typography } from '@/theme/tokens';

export interface KeyboardAccessoryPalette {
  surface: string;
  border: string;
  primary: string;
  onDisabled?: string;
}

export interface IosKeyboardAccessoryOptions {
  nativeID: string;
  testID: string;
  label: string;
  palette: KeyboardAccessoryPalette;
  onPress?: () => void;
  disabled?: boolean;
  fallback?: ReactNode;
}

export const keyboardAccessoryButtonStyle = {
  minHeight: sizing.touch,
  justifyContent: 'center' as const,
  paddingVertical: spacing.small,
  paddingHorizontal: spacing.medium,
};

export function keyboardAccessoryLabelStyle(palette: KeyboardAccessoryPalette, disabled?: boolean) {
  return [
    typography.body,
    {
      color: disabled ? (palette.onDisabled ?? palette.primary) : palette.primary,
      fontWeight: '600' as const,
    },
  ];
}

/**
 * JSX frame for iOS InputAccessoryView toolbars whose button callback closes over component refs.
 * Passing the interactive child via JSX children preserves both React Compiler ref rules and
 * shallow JSX tree inspection in unit tests.
 */
export function KeyboardAccessoryFrame({
  nativeID,
  palette,
  children,
}: PropsWithChildren<{ nativeID: string; palette: KeyboardAccessoryPalette }>) {
  if (Platform.OS !== 'ios') return null;
  return (
    <InputAccessoryView nativeID={nativeID}>
      <View
        style={{
          backgroundColor: palette.surface,
          alignItems: 'flex-end',
          borderTopWidth: 1,
          borderColor: palette.border,
          padding: spacing.small,
        }}
      >
        {children}
      </View>
    </InputAccessoryView>
  );
}

/**
 * Renders the shared iOS decimal/number-pad InputAccessoryView Done toolbar (or an optional
 * non-iOS fallback).
 */
export function iosKeyboardAccessory({
  nativeID,
  testID,
  label,
  palette,
  onPress = Keyboard.dismiss,
  disabled,
  fallback = null,
}: IosKeyboardAccessoryOptions): ReactNode {
  if (Platform.OS !== 'ios') return fallback;
  return (
    <InputAccessoryView nativeID={nativeID}>
      <View
        style={{
          backgroundColor: palette.surface,
          alignItems: 'flex-end',
          borderTopWidth: 1,
          borderColor: palette.border,
          padding: spacing.small,
        }}
      >
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={label}
          {...(disabled !== undefined ? { disabled, accessibilityState: { disabled } } : {})}
          onPress={onPress}
          hitSlop={8}
          style={keyboardAccessoryButtonStyle}
        >
          <Text style={keyboardAccessoryLabelStyle(palette, disabled)}>{label}</Text>
        </Pressable>
      </View>
    </InputAccessoryView>
  );
}
