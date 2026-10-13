import { Alert } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import RootLayout from '../app/_layout';
import TabsLayout from '../app/(tabs)/_layout';
import HomeRoute from '../app/(tabs)/index';
import ProfileRoute from '../app/(tabs)/profile';
import StylistRoute from '../app/(tabs)/stylist';
import WardrobeRoute from '../app/(tabs)/wardrobe';
import AddGarmentRoute from '../app/add-garment';
import ApiStatusRoute from '../app/dev/api-status';
import EditGarmentRoute from '../app/garment/[id]/edit';
import GarmentRoute from '../app/garment/[id]/index';
import QuestionnaireRoute from '../app/questionnaire';
import SignInRoute from '../app/sign-in';
import StoryRoute from '../app/story/[id]';
import { installFakeApi, type FakeApi } from '../test-support/fake-api';
import { fakeAuth } from '../test-support/fake-auth';

jest.mock('../src/auth/auth', () => require('../test-support/fake-auth'));

const routes = {
  _layout: RootLayout,
  '(tabs)/_layout': TabsLayout,
  '(tabs)/index': HomeRoute,
  '(tabs)/wardrobe': WardrobeRoute,
  '(tabs)/stylist': StylistRoute,
  '(tabs)/profile': ProfileRoute,
  'add-garment': AddGarmentRoute,
  'garment/[id]/index': GarmentRoute,
  'garment/[id]/edit': EditGarmentRoute,
  'story/[id]': StoryRoute,
  questionnaire: QuestionnaireRoute,
  'dev/api-status': ApiStatusRoute,
  'sign-in': SignInRoute,
};

// RNTL 14 renders asynchronously; renderRouter's result is itself a promise (see navigation.test.tsx).
async function renderApp(initialUrl = '/') {
  const result = renderRouter(routes, { initialUrl });
  await result;
  return { getPathname: () => result.getPathname() };
}

let api: FakeApi;
beforeEach(() => {
  fakeAuth.reset(); // signed out
  api = installFakeApi();
});
afterEach(() => {
  jest.restoreAllMocks();
});

async function enterEmailAndSend(email = 'alice@example.com') {
  await fireEvent.changeText(screen.getByLabelText('Email'), email);
  await fireEvent.press(screen.getByRole('button', { name: 'Send code' }));
}

async function enterCodeAndSignIn(code = '123456') {
  await fireEvent.changeText(screen.getByLabelText('Code'), code);
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

describe('session gate', () => {
  it('shows a restoring state while the stored session is being checked', async () => {
    fakeAuth.setLoading();
    await renderApp();
    expect(screen.getByText('Restoring your session…')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Wardrobe' })).toBeNull();
  });

  it('sends a signed-out user to sign-in, even from a deep link into the wardrobe', async () => {
    const router = await renderApp('/wardrobe');
    expect(router.getPathname()).toBe('/sign-in');
    expect(screen.getByText('Sign in with your email.')).toBeTruthy();
    expect(api.calls).toHaveLength(0); // no wardrobe request without a session
  });

  it('opens straight into the app when a valid session is restored', async () => {
    fakeAuth.reset({ signedInAs: 'alice@example.com' });
    const router = await renderApp('/wardrobe');
    expect(router.getPathname()).toBe('/wardrobe');
    expect(await screen.findByText('Nothing here yet.')).toBeTruthy();
  });
});

describe('signing in with an email code', () => {
  it('requests a code, verifies it, and lands in the app', async () => {
    const router = await renderApp();

    await enterEmailAndSend('  Alice@Example.com ');
    expect(fakeAuth.calls.request).toEqual(['  Alice@Example.com ']);
    expect(screen.getByText('Check your inbox.')).toBeTruthy();
    expect(screen.getByText(/We sent a code to Alice@Example.com\. It works once and expires in 5 minutes\./)).toBeTruthy();

    await enterCodeAndSignIn('482913');
    expect(fakeAuth.calls.verify).toEqual([{ email: '  Alice@Example.com ', code: '482913' }]);
    expect(await screen.findByRole('tab', { name: 'Home' })).toBeTruthy();
    expect(router.getPathname()).toBe('/');
  });

  it('checks the email format before asking the server', async () => {
    await renderApp();
    await enterEmailAndSend('not-an-email');

    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(fakeAuth.calls.request).toHaveLength(0);
  });

  it('only accepts digits, and asks for all six', async () => {
    await renderApp();
    await enterEmailAndSend();
    await fireEvent.changeText(screen.getByLabelText('Code'), '12a3');

    expect(screen.getByDisplayValue('123')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByText('Enter the 6-digit code from the email.')).toBeTruthy();
    expect(fakeAuth.calls.verify).toHaveLength(0);
  });

  it.each([
    [{ ok: false, reason: 'invalid-code' } as const, "That code isn't right. Check it and try again."],
    [{ ok: false, reason: 'expired-code' } as const, 'That code has expired. Send a new one.'],
    [{ ok: false, reason: 'too-many-attempts' } as const, 'Too many tries with that code. Send a new one.'],
    [{ ok: false, reason: 'network' } as const, "Couldn't reach Fashion Saavy. Check your connection and try again."],
  ])('explains a failed verification (%o) and stays on the code step', async (result, message) => {
    fakeAuth.nextVerify(result);
    const router = await renderApp();
    await enterEmailAndSend();
    await enterCodeAndSignIn();

    expect(screen.getByText(message)).toBeTruthy();
    expect(router.getPathname()).toBe('/sign-in');
    expect(screen.getByLabelText('Code')).toBeTruthy();
  });

  it('explains throttling, with the wait the server asked for', async () => {
    fakeAuth.nextRequest({ ok: false, reason: 'rate-limited', retryAfterSeconds: 42 });
    await renderApp();
    await enterEmailAndSend();

    expect(screen.getByText('Too many requests. Try again in 42 seconds.')).toBeTruthy();
    expect(screen.getByText('Sign in with your email.')).toBeTruthy(); // still on the email step
  });

  it('lets the user resend only after a cooldown, and says earlier codes stop working', async () => {
    await renderApp();
    await enterEmailAndSend();

    const resend = () => screen.getByRole('button', { name: /Send a new code/ });
    expect(resend().props.accessibilityState?.disabled).toBe(true);
    expect(screen.getByText('Send a new code in 30s')).toBeTruthy();

    for (let i = 0; i < 30; i++) {
      await act(async () => {
        jest.advanceTimersByTime(1000);
      });
    }
    expect(screen.getByText('Send a new code')).toBeTruthy();
    await fireEvent.press(resend());

    expect(fakeAuth.calls.request).toHaveLength(2);
    expect(screen.getByText('A new code is on its way. Earlier codes no longer work.')).toBeTruthy();
  });

  it('can go back and use a different email', async () => {
    await renderApp();
    await enterEmailAndSend('first@example.com');
    await fireEvent.press(screen.getByRole('button', { name: 'Use a different email' }));

    expect(screen.getByText('Sign in with your email.')).toBeTruthy();
    expect(screen.getByDisplayValue('first@example.com')).toBeTruthy();
  });
});

describe('signing out and session changes', () => {
  it('shows who is signed in, and signs out after confirmation', async () => {
    fakeAuth.reset({ signedInAs: 'alice@example.com' });
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.style === 'destructive')?.onPress?.());
    const router = await renderApp('/profile');

    expect(screen.getByText('Signed in as alice@example.com')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));

    expect(alert).toHaveBeenCalled();
    expect(fakeAuth.calls.signOut).toBe(1);
    expect(await screen.findByText('Sign in with your email.')).toBeTruthy();
    expect(router.getPathname()).toBe('/sign-in');
  });

  it("never shows the previous user's cached wardrobe to the next person who signs in", async () => {
    fakeAuth.reset({ signedInAs: 'alice@example.com' });
    api.seed({ category: 'top', name: "Alice's shirt" });
    jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.find((b) => b.style === 'destructive')?.onPress?.());
    await renderApp('/wardrobe');
    expect(await screen.findByText("Alice's shirt")).toBeTruthy();

    await fireEvent.press(screen.getByRole('tab', { name: 'Profile' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Sign out' }));
    api.garments.clear(); // the next person's wardrobe is empty on the server

    await enterEmailAndSend('bob@example.com');
    await enterCodeAndSignIn();
    await fireEvent.press(await screen.findByRole('tab', { name: 'Wardrobe' }));

    expect(await screen.findByText('Nothing here yet.')).toBeTruthy();
    expect(screen.queryByText("Alice's shirt")).toBeNull();
  });

  it('returns to sign-in when the server no longer accepts the session', async () => {
    fakeAuth.reset({ signedInAs: 'alice@example.com' });
    api.revokeSession();
    fakeAuth.serverRevoked = true;
    const router = await renderApp('/wardrobe');

    expect(await screen.findByText('Sign in with your email.')).toBeTruthy();
    expect(router.getPathname()).toBe('/sign-in');
  });
});
