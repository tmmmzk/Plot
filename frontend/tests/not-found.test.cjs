const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadSource } = require('./load-source.cjs');
const { queryKeys } = loadSource('src/lib/queryKeys.ts');

const libraryItem = (id, score = null) => ({
  id, score, item: {
    title: `Library ${id}`, media_type: 'movie', source: { provider: 'tmdb', id: String(id), url: '' },
    images: { poster: { url: `/images/media/${id}/poster/revision` } },
  },
});
const authItem = (id, media_type = 'movie') => ({
  tmdb_id: id, media_type, title: `Catalog ${id}`, year: 2025, image_url: `/images/auth-posters/${media_type}-${id}`,
});

function harness(items = []) {
  const slots = [];
  let cursor = 0, query;
  const details = [], catalogs = [];
  const jsx = (type, props) => ({ type, props });
  const react = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useMemo(factory, deps) {
      const index = cursor++, previous = slots[index];
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous.deps[i]))) {
        slots[index] = { deps, value: factory() };
      }
      return slots[index].value;
    },
    useEffect() {},
  };
  const { NotFoundScreen } = loadSource('src/features/errors/NotFoundScreen.tsx', {}, {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx },
    '@tanstack/react-query': { useQuery: (options) => { query = options; return { data: { items } }; } },
    '../../lib/mediaDefinitions': loadSource('src/lib/mediaDefinitions.ts'),
    '../../lib/queryKeys': { queryKeys },
    '../../api/admin': { getAuthPosterManifest() {} },
    '../../components/ui': { ActionButton: 'ActionButton' },
    '../../components/ui/FontAwesomeIcon': { FontAwesomeIcon: 'FontAwesomeIcon' },
  });
  function walk(node, out = []) {
    if (Array.isArray(node)) node.forEach((child) => walk(child, out));
    else if (node && typeof node === 'object') {
      if (typeof node.type === 'function') walk(node.type(node.props), out);
      else { out.push(node); walk(node.props?.children, out); }
    }
    return out;
  }
  return {
    details, catalogs,
    render(posterItems = []) {
      cursor = 0;
      const nodes = walk(NotFoundScreen({ posterItems, onOpenDetail: (id) => details.push(id),
        onOpenCatalog: (result) => catalogs.push(result), onBack() {}, onGoHome() {} }));
      return { buttons: nodes.filter((node) => node.type === 'button'),
        images: nodes.filter((node) => node.type === 'img' && node.props.onError), query };
    },
  };
}

test('404 selects eight only from the highest twenty scored works', () => {
  const view = harness().render(Array.from({ length: 30 }, (_, i) => libraryItem(i + 1, i + 1)));
  assert.equal(view.buttons.length, 8);
  assert.equal(view.query.enabled, false);
  assert.ok(view.buttons.every((button) => Number(button.props.title.split(' ')[1]) >= 11));
});

test('404 fills rated, then library, then catalog posters and preserves click identities', () => {
  const app = harness([authItem(90)]);
  const view = app.render([libraryItem(1, 9), libraryItem(2)]);
  assert.deepEqual(view.buttons.map((button) => button.props.title), ['Library 1', 'Library 2', 'Catalog 90']);
  view.buttons[0].props.onClick();
  view.buttons[2].props.onClick();
  assert.deepEqual(app.details, [1]);
  assert.deepEqual({ ...app.catalogs[0].source }, { provider: 'tmdb', id: '90', url: 'https://www.themoviedb.org/movie/90' });
  assert.equal(app.catalogs[0].media_type, 'movie');
  assert.equal(app.catalogs[0].progress_unit, 'item');
});

test('404 deduplicates works across different image URLs without merging movies and TV', () => {
  const view = harness([authItem(1), authItem(1, 'tv')]).render([libraryItem(1)]);
  assert.equal(view.buttons.length, 2);
  assert.ok(view.images.some((image) => image.props.src.endsWith('tv-1')));
  assert.ok(!view.images.some((image) => image.props.src.endsWith('movie-1')));
});

test('404 replaces failed library and catalog images without reshuffling survivors', () => {
  const app = harness([authItem(90), authItem(91)]);
  const library = Array.from({ length: 8 }, (_, i) => libraryItem(i + 1, 10));
  const before = app.render(library);
  before.images[0].props.onError();
  const after = app.render(library);
  assert.equal(after.query.enabled, true);
  assert.equal(after.buttons.length, 8);
  assert.deepEqual(after.buttons.slice(0, 7).map((b) => b.props.title), before.buttons.slice(1).map((b) => b.props.title));
  const failedCatalog = after.images[7].props.src;
  after.images[7].props.onError();
  const replaced = app.render(library);
  assert.equal(replaced.buttons.length, 8);
  assert.ok(replaced.images.every((image) => image.props.src !== failedCatalog));
});

test('404 uses a remaining library poster before requesting catalog replacements', () => {
  const app = harness();
  const library = Array.from({ length: 9 }, (_, i) => libraryItem(i + 1, 10));
  app.render(library).images[0].props.onError();
  const view = app.render(library);
  assert.equal(view.buttons.length, 8);
  assert.equal(view.query.enabled, false);
});

test('404 refreshes tooltip and accessible label when only the title changes', () => {
  const app = harness();
  app.render([libraryItem(1)]);
  const row = libraryItem(1);
  const view = app.render([{ ...row, item: { ...row.item, title: 'Updated title' } }]);
  assert.equal(view.buttons[0].props.title, 'Updated title');
  assert.equal(view.buttons[0].props['aria-label'], 'Updated title 상세 보기');
});
