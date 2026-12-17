import { Redirect, Stack } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
export default function AppLayout() {
  const { status } = useAuth();
  if (status !== 'signedIn' && status !== 'local') return <Redirect href="/" />;
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Protected guard={status === 'signedIn'}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="trips" />
        <Stack.Screen name="record" />
        <Stack.Screen name="profile" />
        <Stack.Screen name="avatar" />
        <Stack.Screen name="password" />
        <Stack.Screen name="email" />
        <Stack.Screen name="inbox" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="stats" />
        <Stack.Screen name="display-currency" />
        <Stack.Screen name="friends" />
      </Stack.Protected>
      <Stack.Screen name="(local)" />
    </Stack>
  );
}
