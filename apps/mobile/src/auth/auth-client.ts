import { createAuthClient } from 'better-auth/react';
import { emailOTPClient } from 'better-auth/client/plugins';
import { expoClient } from '@better-auth/expo/client';
import * as SecureStore from 'expo-secure-store';
import { getApiBaseUrl } from '../platform/config';

/**
 * Better Auth's client for the API's /v1/auth endpoints. The Expo plugin keeps the session cookie (and a cached
 * copy of the session) in expo-secure-store, i.e. the iOS Keychain / Android Keystore, never in AsyncStorage,
 * and sends it with auth requests. Use it only through ./auth.ts.
 */
export const authClient = createAuthClient({
  baseURL: `${getApiBaseUrl()}/v1/auth`,
  plugins: [
    expoClient({
      // apps/mobile/app.config.ts `scheme`; the server trusts it as the app's origin.
      scheme: 'fashionsaavy',
      storagePrefix: 'fashionsaavy',
      storage: SecureStore,
    }),
    emailOTPClient(),
  ],
});
