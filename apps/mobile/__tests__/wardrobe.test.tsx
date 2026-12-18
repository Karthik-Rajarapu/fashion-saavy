import { Alert, AppState, type AppStateStatus } from 'react-native';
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
import { pickPhoto } from '../src/platform/photos';
import { installFakeApi, type FakeApi } from '../test-support/fake-api';
import { fakeAuth } from '../test-support/fake-auth';

// Real sign-in is covered by auth.test.tsx (app) and the server's auth tests; here the user is signed in.
jest.mock('../src/auth/auth', () => require('../test-support/fake-auth'));

// The native picker is replaced; everything above it (form, upload handshake, API calls) is real.
jest.mock('../src/platform/photos', () => ({ pickPhoto: jest.fn() }));
const mockPickPhoto = jest.mocked(pickPhoto);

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
  // The rest of the app's routes, so the root layout's screen list matches (no extraneous-route warnings).
  'story/[id]': StoryRoute,
  questionnaire: QuestionnaireRoute,
  'dev/api-status': ApiStatusRoute,
  'sign-in': SignInRoute,
};

// RNTL 14 renders asynchronously; renderRouter's result is itself a promise (see navigation.test.tsx).
async function renderApp(initialUrl: string) {
  const result = renderRouter(routes, { initialUrl });
  const rendered = await result;
  return { getPathname: () => result.getPathname(), unmount: () => rendered.unmount() };
}

let api: FakeApi;
beforeEach(() => {
  fakeAuth.reset({ signedInAs: 'alice@example.com' });
  api = installFakeApi();
  mockPickPhoto.mockResolvedValue({ kind: 'picked', photo: { uri: 'file:///photos/shirt.jpg', mimeType: 'image/jpeg' } });
});
afterEach(() => {
  jest.restoreAllMocks();
  mockPickPhoto.mockReset();
});

const field = (label: string) => screen.getByLabelText(label);

async function addGarmentThroughForm({ name, color }: { name: string; color: string }) {
  await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Top' }));
  await fireEvent.changeText(field('Name'), name);
  await fireEvent.changeText(field('Colour'), color);
  await fireEvent.press(screen.getByRole('button', { name: 'College' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Save to wardrobe' }));
}

describe('wardrobe list', () => {
  it('shows saved garments from the API and filters them by category', async () => {
    api.seed({ category: 'top', name: 'White shirt' });
    api.seed({ category: 'bottom', name: 'Indigo jeans' });
    await renderApp('/wardrobe');

    expect(await screen.findByText('White shirt')).toBeTruthy();
    expect(screen.getByText('Indigo jeans')).toBeTruthy();
    expect(screen.getByText('2 pieces · clothing you own')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Bottoms' }));
    expect(screen.getByText('Indigo jeans')).toBeTruthy();
    expect(screen.queryByText('White shirt')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Dresses' }));
    expect(screen.getByText('No dresses yet.')).toBeTruthy();
  });

  it('offers no shoes category', async () => {
    await renderApp('/add-garment');
    expect(screen.queryByRole('button', { name: /shoe/i })).toBeNull();
  });

  it('shows an error with a working retry when the wardrobe cannot load', async () => {
    // The query retries once before reporting an error.
    api.fail('GET', /^\/v1\/garments$/, { times: 2 });
    api.seed({ category: 'layer', name: 'Denim jacket' });
    await renderApp('/wardrobe');

    // One retry with backoff comes first, so allow more than findBy's default second.
    expect(await screen.findByText("Couldn't load your wardrobe.", {}, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByText('Something went wrong on our side.')).toBeTruthy();
    expect(screen.queryByText('Nothing here yet.')).toBeNull(); // never claims an empty wardrobe it couldn't load

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Denim jacket')).toBeTruthy();
  });

  it('explains a network failure without exposing internals', async () => {
    api.fail('GET', /^\/v1\/garments$/, { status: 0, times: 2 });
    await renderApp('/wardrobe');

    expect(
      await screen.findByText("Couldn't reach Fashion Saavy. Check your connection and try again.", {}, { timeout: 5000 }),
    ).toBeTruthy();
  });
});

describe('adding a garment', () => {
  it('uploads the photo, saves the garment, and shows it in the wardrobe', async () => {
    const router = await renderApp('/wardrobe');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a garment' }));
    expect(router.getPathname()).toBe('/add-garment');

    await addGarmentThroughForm({ name: 'White linen shirt', color: 'White' });

    expect(await screen.findByText('White linen shirt')).toBeTruthy();
    expect(router.getPathname()).toBe('/wardrobe');

    // Photo handshake first, then the garment referencing the uploaded image (never the image bytes).
    const [ticket, create] = api.calls.filter((call) => call.method === 'POST');
    expect(ticket).toMatchObject({ method: 'POST', path: '/v1/garment-images' });
    expect(create).toMatchObject({
      method: 'POST',
      path: '/v1/garments',
      body: { category: 'top', name: 'White linen shirt', attributes: { color: 'White', occasions: ['college'] } },
    });
    expect((create?.body as { imageId?: string }).imageId).toMatch(/^[0-9a-f-]{36}$/);
    expect([...api.garments.values()]).toHaveLength(1);
  });

  it('refuses a photo over the size limit before uploading it', async () => {
    mockPickPhoto.mockResolvedValue({
      kind: 'picked',
      photo: { uri: 'file:///photos/huge.jpg', mimeType: 'image/jpeg', fileSize: 12 * 1024 * 1024 },
    });
    await renderApp('/add-garment');
    await addGarmentThroughForm({ name: 'Too big', color: 'Blue' });

    expect(await screen.findByText('This photo is larger than 10 MB. Try a different photo.')).toBeTruthy();
    const uploads = api.fetchMock.mock.calls.filter(([input]) => String(input).includes('/v1/uploads/'));
    expect(uploads).toHaveLength(0);
    expect(api.garments.size).toBe(0);
  });

  it('requires a photo and a category before saving', async () => {
    mockPickPhoto.mockResolvedValue({ kind: 'cancelled' });
    await renderApp('/add-garment');

    await fireEvent.press(screen.getByRole('button', { name: 'Save to wardrobe' }));

    expect(screen.getByText('Add a photo of the garment.')).toBeTruthy();
    expect(screen.getByText('Choose a category.')).toBeTruthy();
    expect(api.calls.filter((call) => call.method !== 'GET')).toHaveLength(0); // nothing was uploaded or saved
  });

  it('keeps the form and shows a safe message when saving fails', async () => {
    api.fail('POST', /^\/v1\/garments$/, { status: 500, message: 'Something went wrong on our side.' });
    const router = await renderApp('/add-garment');

    await addGarmentThroughForm({ name: 'Kurta', color: 'Saffron' });

    expect(await screen.findByText('Something went wrong on our side.')).toBeTruthy();
    expect(router.getPathname()).toBe('/add-garment');
    expect(screen.getByDisplayValue('Kurta')).toBeTruthy(); // nothing typed is lost
    expect(api.garments.size).toBe(0);
  });

  it('explains when camera access is denied and offers the library instead', async () => {
    mockPickPhoto.mockResolvedValue({ kind: 'denied', canAskAgain: false });
    await renderApp('/add-garment');

    await fireEvent.press(screen.getByRole('button', { name: 'Take a photo' }));

    expect(screen.getByText(/Camera access is off/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open settings' })).toBeTruthy();
    expect(mockPickPhoto).toHaveBeenCalledWith('camera');
  });
});

describe('AI suggestions while adding a garment', () => {
  const suggestButton = () => screen.findByRole('button', { name: 'Suggest details from photo' });
  const suggestionCalls = () => api.calls.filter((call) => call.path.endsWith('/suggestions'));
  const uploads = () => api.fetchMock.mock.calls.filter(([input]) => String(input).includes('/v1/uploads/'));

  it('names who processes the photo before anything is sent, and offers suggestions only once there is a photo', async () => {
    await renderApp('/add-garment');
    expect(screen.queryByRole('button', { name: 'Suggest details from photo' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    expect(await screen.findByRole('button', { name: 'Suggest details from photo' })).toBeTruthy();
    // The server says which company processes the photo (here the fake says Google).
    expect(screen.getByText(/sends the photo to Google, the AI service we use/)).toBeTruthy();
    expect(suggestionCalls()).toHaveLength(0);
    expect(uploads()).toHaveLength(0);
  });

  it('offers no suggestions when AI is off on the server, and adding by hand works as before', async () => {
    api.suggestions.availability = { available: false, processor: null };
    const router = await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Top' }));
    await fireEvent.changeText(field('Name'), 'Plain tee');

    expect(screen.queryByRole('button', { name: 'Suggest details from photo' })).toBeNull();
    expect(screen.queryByText(/the AI service we use/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Save to wardrobe' }));
    expect(await screen.findByText('Plain tee')).toBeTruthy();
    expect(router.getPathname()).toBe('/wardrobe');
    expect(suggestionCalls()).toHaveLength(0);
  });

  it('fills empty fields with marked suggestions, and saving uploads the photo only once', async () => {
    const router = await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    await fireEvent.press(await suggestButton());

    expect(await screen.findByText(/Suggestions added and marked below/)).toBeTruthy();
    expect(field('Name').props.value).toBe('White linen shirt');
    expect(field('Colour').props.value).toBe('White');
    expect(field('Pattern').props.value).toBe('Solid');
    expect(field('Material').props.value).toBe('');
    expect(screen.getByRole('button', { name: 'Top' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('button', { name: 'College' }).props.accessibilityState).toMatchObject({ selected: true });
    // Category, name, colour, pattern and occasions are marked until the user reviews them.
    expect(screen.getAllByText('Suggested, check it')).toHaveLength(5);

    // The user corrects one suggestion; its marker goes, the others stay.
    await fireEvent.changeText(field('Colour'), 'Ivory');
    expect(screen.getAllByText('Suggested, check it')).toHaveLength(4);

    await fireEvent.press(screen.getByRole('button', { name: 'Save to wardrobe' }));
    expect(await screen.findByText('White linen shirt')).toBeTruthy();
    expect(router.getPathname()).toBe('/wardrobe');

    const create = api.calls.find((call) => call.method === 'POST' && call.path === '/v1/garments');
    expect(create?.body).toMatchObject({
      category: 'top',
      name: 'White linen shirt',
      attributes: { color: 'Ivory', pattern: 'Solid', occasions: ['college'] },
    });
    // One ticket and one upload, shared by the suggestions and the save.
    expect(api.calls.filter((call) => call.path === '/v1/garment-images')).toHaveLength(1);
    expect(uploads()).toHaveLength(1);
    expect(suggestionCalls()[0]?.path).toBe(`/v1/garment-images/${(create?.body as { imageId: string }).imageId}/suggestions`);
  });

  it("never replaces what the user already entered, even if they type while waiting", async () => {
    let release = () => {};
    api.suggestions.held = new Promise((resolve) => (release = resolve));
    await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Bottom' }));
    await fireEvent.changeText(field('Name'), 'My favourite shirt');

    await fireEvent.press(await suggestButton());
    expect(await screen.findByRole('button', { name: 'Looking at your photo…' })).toBeTruthy();
    await fireEvent.changeText(field('Colour'), 'Sky blue');
    await act(async () => release());

    expect(await screen.findByText(/Suggestions added/)).toBeTruthy();
    expect(field('Name').props.value).toBe('My favourite shirt');
    expect(field('Colour').props.value).toBe('Sky blue');
    expect(field('Pattern').props.value).toBe('Solid'); // still empty, so it was filled
    expect(screen.getByRole('button', { name: 'Bottom' }).props.accessibilityState).toMatchObject({ selected: true });
    expect(screen.getByRole('button', { name: 'Top' }).props.accessibilityState).toMatchObject({ selected: false });
  });

  it('sends one request however often the button is tapped', async () => {
    let release = () => {};
    api.suggestions.held = new Promise((resolve) => (release = resolve));
    await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));

    await fireEvent.press(await suggestButton());
    const busy = await screen.findByRole('button', { name: 'Looking at your photo…' });
    await fireEvent.press(busy);
    await fireEvent.press(busy);
    await act(async () => release());

    expect(await screen.findByText(/Suggestions added/)).toBeTruthy();
    expect(suggestionCalls()).toHaveLength(1);
  });

  it.each([
    ['AI is unavailable', 503, 'unavailable', "Suggestions aren't available right now. You can fill in the details yourself."],
    ['the user asked too often', 429, 'rate_limited', "You've asked for a lot of suggestions recently. Try again later."],
    ['the server fails unexpectedly', 500, 'internal', "Couldn't suggest details right now. You can fill them in yourself."],
  ] as const)('explains when %s, and saving by hand still works', async (_case, status, code, shown) => {
    api.fail('POST', /\/suggestions$/, { status, code, message: status === 500 ? 'Internal details' : shown });
    const router = await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    await fireEvent.press(await suggestButton());

    expect(await screen.findByText(shown)).toBeTruthy();
    expect(screen.queryByText('Internal details')).toBeNull();
    expect(field('Name').props.value).toBe('');

    await fireEvent.press(screen.getByRole('button', { name: 'Dress' }));
    await fireEvent.changeText(field('Name'), 'Green midi dress');
    await fireEvent.press(screen.getByRole('button', { name: 'Save to wardrobe' }));
    expect(await screen.findByText('Green midi dress')).toBeTruthy();
    expect(router.getPathname()).toBe('/wardrobe');
    expect(uploads()).toHaveLength(1);
  });

  it('explains when the photo shows shoes, and fills nothing', async () => {
    api.suggestions.response = { suggestions: {}, unsupported: 'shoes' };
    await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    await fireEvent.press(await suggestButton());

    expect(await screen.findByText('This looks like shoes. Fashion Saavy covers clothing only for now.')).toBeTruthy();
    expect(field('Name').props.value).toBe('');
    expect(screen.queryByText('Suggested, check it')).toBeNull();
  });

  it('clears unreviewed suggestions when the photo is replaced, keeping what the user entered', async () => {
    await renderApp('/add-garment');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose from library' }));
    await fireEvent.press(await suggestButton());
    await screen.findByText(/Suggestions added/);
    await fireEvent.changeText(field('Colour'), 'Cream');

    mockPickPhoto.mockResolvedValue({ kind: 'picked', photo: { uri: 'file:///photos/other.jpg', mimeType: 'image/jpeg' } });
    await fireEvent.press(screen.getByRole('button', { name: 'Choose another' }));

    expect(field('Name').props.value).toBe('');
    expect(field('Colour').props.value).toBe('Cream');
    expect(screen.getByRole('button', { name: 'Top' }).props.accessibilityState).toMatchObject({ selected: false });
    expect(screen.queryByText('Suggested, check it')).toBeNull();
    expect(screen.queryByText(/Suggestions added/)).toBeNull();
  });
});

describe('editing and deleting', () => {
  it('edits a garment and clears a removed attribute', async () => {
    const saved = api.seed({ category: 'top', name: 'Old name', attributes: { color: 'Blue', pattern: 'Striped' } });
    const router = await renderApp('/wardrobe');

    await fireEvent.press(await screen.findByRole('button', { name: 'Old name, Top' }));
    expect(router.getPathname()).toBe(`/garment/${saved.id}`);
    await fireEvent.press(screen.getByRole('button', { name: 'Edit details' }));

    await fireEvent.changeText(field('Name'), 'New name');
    await fireEvent.changeText(field('Pattern'), '');
    await fireEvent.press(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('New name')).toBeTruthy();
    expect(router.getPathname()).toBe(`/garment/${saved.id}`);
    expect(api.garments.get(saved.id)).toMatchObject({ name: 'New name', attributes: { color: 'Blue' } });
    expect(api.garments.get(saved.id)?.attributes.pattern).toBeUndefined();
  });

  it('deletes a garment only after confirmation', async () => {
    const saved = api.seed({ category: 'dress', name: 'Silk dress' });
    const alert = jest.spyOn(Alert, 'alert');
    const router = await renderApp(`/garment/${saved.id}`);

    // First, cancel.
    alert.mockImplementationOnce((_title, _message, buttons) => buttons?.find((b) => b.style === 'cancel')?.onPress?.());
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete garment' }));
    expect(api.garments.has(saved.id)).toBe(true);

    // Then confirm.
    alert.mockImplementationOnce((_title, _message, buttons) => buttons?.find((b) => b.style === 'destructive')?.onPress?.());
    await fireEvent.press(screen.getByRole('button', { name: 'Delete garment' }));

    expect(await screen.findByText('Nothing here yet.')).toBeTruthy();
    expect(router.getPathname()).toBe('/wardrobe');
    expect(api.garments.has(saved.id)).toBe(false);
  });

  it('says so when a garment no longer exists', async () => {
    await renderApp('/garment/00000000-0000-4000-8000-999999999999');
    expect(await screen.findByText('This garment is no longer in your wardrobe.')).toBeTruthy();
  });
});

describe('photo links', () => {
  it('refreshes the wardrobe when the app returns to the foreground, so signed photo links are renewed', async () => {
    const appState = jest.spyOn(AppState, 'addEventListener');
    api.seed({ category: 'top', name: 'White shirt' });
    await renderApp('/wardrobe');
    expect(await screen.findByText('White shirt')).toBeTruthy();
    const listCalls = () => api.calls.filter((call) => call.method === 'GET' && call.path === '/v1/garments').length;
    expect(listCalls()).toBe(1);

    const onAppStateChange = appState.mock.calls.at(-1)![1] as (state: AppStateStatus) => void;
    await act(async () => onAppStateChange('background'));
    await act(async () => {
      jest.advanceTimersByTime(60 * 60 * 1000); // long enough for the photo links to expire
    });
    await act(async () => onAppStateChange('active'));

    expect(listCalls()).toBe(2);
    expect(screen.getByText('White shirt')).toBeTruthy();
  });
});

describe('persistence', () => {
  it('still shows a saved garment after the app restarts', async () => {
    const first = await renderApp('/add-garment');
    await addGarmentThroughForm({ name: 'Survives restarts', color: 'Green' });
    expect(await screen.findByText('Survives restarts')).toBeTruthy();
    await first.unmount();

    // A fresh app: new component tree and a new, empty query cache. Only the API still holds the garment.
    await renderApp('/wardrobe');
    expect(await screen.findByText('Survives restarts')).toBeTruthy();
    expect(screen.getByText('1 piece · clothing you own')).toBeTruthy();
  });

  it('feeds the real garment count to Home and the Stylist', async () => {
    api.seed({ category: 'top', name: 'Tee' });
    await renderApp('/stylist');
    expect(await screen.findByText('1 piece to choose from')).toBeTruthy();
  });
});
