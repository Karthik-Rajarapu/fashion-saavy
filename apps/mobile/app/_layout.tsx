import { useMemo } from 'react';
import { ActivityIndicator, StatusBar, StyleSheet, View } from 'react-native';
import { Stack } from 'expo-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../src/api/query-client';
import { useAuthSession } from '../src/auth/auth';
import { AppText } from '../src/ui/AppText';
import { colors, fonts, space } from '../src/ui/tokens';

export default function RootLayout() {
  const session = useAuthSession();
  const userId = session.user?.id ?? null;
  // A fresh cache per signed-in user: after sign-out or a different sign-in, nothing from the previous
  // user's wardrobe can be shown. The cache is only a cache; garments persist on the server.
  const queryClient = useMemo(() => createQueryClient(), [userId]);

  if (session.status === 'loading') {
    return (
      <View style={styles.restoring}>
        <StatusBar barStyle="dark-content" />
        <ActivityIndicator color={colors.ink} />
        <AppText tone="muted">Restoring your session…</AppText>
      </View>
    );
  }

  const signedIn = session.status === 'signed-in';
  return (
    <QueryClientProvider client={queryClient}>
      <StatusBar barStyle="dark-content" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.paper },
          headerTintColor: colors.ink,
          headerTitleStyle: { fontFamily: fonts.sans, fontWeight: '600' },
          headerShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.paper },
        }}>
        {/* Everything personal requires a verified session. */}
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="story/[id]" options={{ title: '' }} />
          <Stack.Screen name="add-garment" options={{ presentation: 'modal', title: 'Add a garment' }} />
          <Stack.Screen name="garment/[id]/index" options={{ title: '' }} />
          <Stack.Screen name="garment/[id]/edit" options={{ presentation: 'modal', title: 'Edit garment' }} />
          <Stack.Screen name="questionnaire" options={{ presentation: 'modal', title: 'Style questionnaire' }} />
          <Stack.Screen name="dev/api-status" options={{ title: 'API connection' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </QueryClientProvider>
  );
}

const styles = StyleSheet.create({
  restoring: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, backgroundColor: colors.paper },
});
