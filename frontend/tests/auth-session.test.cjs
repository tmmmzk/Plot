const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { queryKeys } = loadSource('src/lib/queryKeys.ts');

function setup(storageAvailable = true) {
  const navigations = [], markers = [], listeners = {};
  const window = {
    localStorage: { setItem: (...args) => {
      if (!storageAvailable) throw new Error('Storage blocked');
      markers.push(args);
    } },
    location: { replace: path => navigations.push(path), reload: () => navigations.push('reload') },
    addEventListener: (name, listener) => { listeners[name] = listener; },
  };
  const session = loadSource('src/lib/authSession.ts', { window });
  return { session, navigations, markers, listeners };
}

const jsx = (type, props) => ({ type, props });
const runtime = {
  'react/jsx-runtime': { jsx, jsxs: jsx },
  react: {
    useState: initial => [typeof initial === 'function' ? initial() : initial, () => {}],
    useRef: current => ({ current }),
    useEffect: () => {},
    useCallback: callback => callback,
    lazy: () => () => null,
  },
};

test('logout and every completed login start a new document even with storage blocked', () => {
  for (const storageAvailable of [true, false]) {
    const { session, navigations } = setup(storageAvailable);
    const mutations = [];
    const imports = {
      ...runtime,
      '../../lib/authSession': session,
      '@tanstack/react-query': {
        useMutation: options => { mutations.push(options); return {}; },
        useQuery: () => ({ data: { registration_open: true } }),
      },
      '../../app/routing': { authModeFromLocation: () => 'login' },
      '../../lib/queryKeys': { queryKeys },
      '../../api/auth': { completeTwoFactorLogin() {}, login() {}, loginWithPasskey() {}, logout() {}, register() {} },
      '../../api/admin': { getAuthPosterManifest() {} },
      '../../lib/cache': loadSource('src/lib/cache.ts'),
      '../ui': { OverflowText: 'OverflowText' },
      '../ui/FontAwesomeIcon': { FontAwesomeIcon: 'FontAwesomeIcon' },
      '../../components/ui': { ActionButton: 'ActionButton', FormField: 'FormField', PasswordField: 'PasswordField', TextInput: 'input' },
      '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: 'FontAwesomeIcon' },
    };
    loadSource('src/components/layout/AppChrome.tsx', {}, imports).SidebarProfile({ username: 'A', avatar: '' });
    mutations.shift().onSuccess();
    loadSource('src/features/auth/AuthScreen.tsx', {}, imports).AuthScreen();
    mutations[0].onSuccess({ requires_two_factor: true });
    assert.deepEqual(navigations, ['/login']);
    for (const mutation of mutations) mutation.onSuccess({ id: 2, username: 'B' });
    assert.deepEqual(navigations, ['/login', '/', '/', '/']);
  }
});

test('other tabs and restored documents reload without broadcasting again', () => {
  const { session, navigations, markers, listeners } = setup();
  session.installAuthSessionSync();
  session.completeAuthTransition('/login');
  listeners.storage({ key: 'unrelated-setting' });
  listeners.pageshow({ persisted: false });
  assert.deepEqual(navigations, ['/login']);
  listeners.storage({ key: markers[0][0] });
  listeners.pageshow({ persisted: true });
  assert.deepEqual(navigations, ['/login', 'reload', 'reload']);
  assert.equal(markers.length, 1);
});

test('an unauthorized bootstrap cannot render cached account data', () => {
  class ApiError extends Error { constructor(status) { super(); this.status = status; } }
  const AuthScreen = () => null;
  const App = loadSource('src/app/App.tsx', {}, {
    ...runtime,
    '../api/client': { ApiError },
    '../lib/theme': { useTheme: () => {} },
    '../features/auth/AuthScreen': { AuthScreen },
    './useAppData': {
      useAppBootstrap: () => ({
        data: { user: { id: 1 } }, error: new ApiError(401),
        isPending: false, isFetching: false
      })
    },
  }).default;
  assert.equal(App().type, AuthScreen);
});

test('a bootstrap refused for an older release reloads the page instead of asking the same again', () => {
  class ApiError extends Error { constructor(status, code) { super('새 버전'); this.status = status; this.code = code; } }
  const ServiceErrorScreen = () => null;
  const reloads = [], refetches = [];
  const render = (error) => loadSource('src/app/App.tsx', { window: { location: { reload: () => reloads.push(true) } } }, {
    ...runtime,
    '../api/client': { ApiError },
    '../lib/theme': { useTheme: () => {} },
    '../features/auth/AuthScreen': { AuthScreen: () => null, ServiceErrorScreen },
    './useAppData': {
      useAppBootstrap: () => ({ data: { user: { id: 1 } }, error, isPending: false, isFetching: false, refetch: () => refetches.push(true) })
    },
  }).default();
  const outdated = render(new ApiError(409, 'contract_mismatch'));
  assert.equal(outdated.type, ServiceErrorScreen);
  outdated.props.onRetry();
  assert.deepEqual([reloads.length, refetches.length], [1, 0]);
  render(new ApiError(503)).props.onRetry();
  assert.deepEqual([reloads.length, refetches.length], [1, 1]);
});
