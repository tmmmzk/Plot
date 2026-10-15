const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

const focusDraftHook = () => loadSource('src/components/artwork/useArtworkFocusDraft.ts', {}, {
  react: React,
  '../../lib/artwork': loadSource('src/lib/artwork.ts')
});

test('작품 이미지 단계는 뒤로가기와 파일 교체 취소 때 적용 전 값을 보존한다', async () => {
  const ordered = loadSource('src/lib/orderedSave.ts');
  const { MediaArtworkDialog } = loadSource('src/features/detail/MediaArtworkDialog.tsx', {}, {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': {
      useQueryClient: () => ({ setQueryData() {}, invalidateQueries() {} }),
      useMutation: config => ({ error: null, isPending: false, mutate() {}, reset() {}, config })
    },
    '../../api/library': {},
    '../../components/artwork/ArtworkOption': {
      ArtworkOption: props => React.createElement('artwork-option', props)
    },
    '../../components/artwork/ArtworkCropStage': {
      ArtworkCropStage: props => React.createElement('crop-stage', props)
    },
    '../../components/artwork/ArtworkFocusStage': {
      ArtworkFocusStage: props => React.createElement('focus-stage', props)
    },
    '../../components/artwork/useArtworkFocusDraft': focusDraftHook(),
    '../../components/artwork/imageProcessing': {
      useObjectUrl: file => file ? `preview:${file.name}` : ''
    },
    '../../components/dialog/DialogFrame': {
      DialogFrame: props => React.createElement('dialog-frame', props, props.children)
    },
    '../../components/dialog/DialogActions': { DialogActions: 'dialog-actions' },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../components/ui': { ActionButton: 'button', Notice: 'notice' },
    '../../lib/artwork': {
      artworkConfig: { poster: { label: '포스터' }, backdrop: { label: '배경' } },
      artworkFocusCoordinate: value => value ?? 0.5,
      artworkSelectionError: () => '',
      defaultArtworkFocus: { x: 0.5, y: 0.5 }
    },
    '../../lib/trackingCache': { applyItemChange: async () => {} },
    '../../lib/orderedSave': ordered,
    '../../lib/queryKeys': { queryKeys: { library: { item: id => ['media-item', id] } } }
  });
  const original = { name: 'original.png' };
  const cropped = { name: 'cropped.webp' };
  const replacement = { name: 'replacement.png' };
  const item = {
    id: 2, images: {
      poster: { url: '/poster', default_url: '/default-poster', custom: false },
      backdrop: { url: '/backdrop', default_url: '/default-backdrop', custom: false, focus: { x: 0.5, y: 0.5 } },
      point_color: ''
    }
  };
  let renderer;
  await act(async () => { renderer = create(React.createElement(MediaArtworkDialog, { item, onClose() {} })); });

  const backdropOption = () => renderer.root.findAllByType('artwork-option').find(node => node.props.kind === 'backdrop');
  await act(async () => backdropOption().props.onSelect(original));
  assert.equal(renderer.root.findByType('crop-stage').props.file, original);

  await act(async () => renderer.root.findByType('crop-stage').props.onSave(cropped));
  assert.equal(renderer.root.findByType('focus-stage').props.file, cropped);
  await act(async () => renderer.root.findByType('dialog-frame').props.onBack());
  assert.equal(renderer.root.findByType('crop-stage').props.file, original);

  await act(async () => renderer.root.findByType('crop-stage').props.onSave(cropped));
  await act(async () => renderer.root.findByType('focus-stage').props.onSave({ x: 0.2, y: 0.7 }));
  assert.equal(backdropOption().props.imageUrl, 'preview:cropped.webp');
  assert.deepEqual(backdropOption().props.focus, { x: 0.2, y: 0.7 });

  await act(async () => backdropOption().props.onSelect(replacement));
  assert.equal(renderer.root.findByType('crop-stage').props.file, replacement);
  await act(async () => renderer.root.findByType('crop-stage').props.onCancel());
  assert.equal(backdropOption().props.imageUrl, 'preview:cropped.webp');
  assert.deepEqual(backdropOption().props.focus, { x: 0.2, y: 0.7 });
  await act(async () => renderer.unmount());
});

test('작품 이미지는 적용 전에 고른 파일과 옮긴 배경 위치도 저장하지 않은 변경으로 본다', async () => {
  const { MediaArtworkDialog } = loadSource('src/features/detail/MediaArtworkDialog.tsx', {}, {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': {
      useQueryClient: () => ({ setQueryData() {}, invalidateQueries() {} }),
      useMutation: config => ({ error: null, isPending: false, mutate() {}, reset() {}, config })
    },
    '../../components/artwork/ArtworkOption': { ArtworkOption: props => React.createElement('artwork-option', props) },
    '../../components/artwork/ArtworkCropStage': { ArtworkCropStage: props => React.createElement('crop-stage', props) },
    '../../components/artwork/ArtworkFocusStage': { ArtworkFocusStage: props => React.createElement('focus-stage', props) },
    '../../components/artwork/useArtworkFocusDraft': focusDraftHook(),
    '../../components/artwork/imageProcessing': { useObjectUrl: file => file ? `preview:${file.name}` : '' },
    '../../components/dialog/DialogFrame': { DialogFrame: props => React.createElement('dialog-frame', props, props.children) },
    '../../components/dialog/DialogActions': { DialogActions: 'dialog-actions' },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../components/ui': { ActionButton: 'button', Notice: 'notice' },
    '../../lib/artwork': loadSource('src/lib/artwork.ts'),
    '../../lib/trackingCache': { applyItemChange: async () => {} },
    '../../lib/orderedSave': loadSource('src/lib/orderedSave.ts'),
    '../../lib/queryKeys': { queryKeys: { library: { item: id => ['media-item', id] } } }
  });
  const item = {
    id: 2, images: {
      poster: { url: '/poster', default_url: '/default-poster', custom: false },
      backdrop: { url: '/backdrop', default_url: '/default-backdrop', custom: true, focus: { x: 0.5, y: 0.5 } },
      point_color: ''
    }
  };
  let renderer;
  await act(async () => { renderer = create(React.createElement(MediaArtworkDialog, { item, onClose() {} })); });
  const frame = () => renderer.root.findByType('dialog-frame').props;
  const option = kind => renderer.root.findAllByType('artwork-option').find(node => node.props.kind === kind);
  assert.equal(frame().dirty, false);

  await act(async () => option('poster').props.onSelect({ name: 'poster.png', type: 'image/png', size: 1 }));
  assert.equal(frame().dirty, true, '자르기 중인 새 포스터는 적용 전에도 변경이다');
  assert.equal(frame().discardDescription, '포스터 변경은 저장되지 않습니다.');
  await act(async () => renderer.root.findByType('crop-stage').props.onCancel());
  assert.equal(frame().dirty, false, '자르기를 취소하면 고른 파일도 버린다');

  await act(async () => option('backdrop').props.onAdjustFocus());
  const focusStage = () => renderer.root.findByType('focus-stage').props;
  await act(async () => focusStage().onFocusChange({ x: 0.5, y: 0.5 }));
  assert.equal(frame().dirty, false, '처음 위치 그대로면 변경이 아니다');
  await act(async () => focusStage().onFocusChange({ x: 0.3, y: 0.5 }));
  assert.equal(frame().dirty, true);
  assert.equal(frame().discardDescription, '배경 변경은 저장되지 않습니다.');
  await act(async () => focusStage().onCancel());
  assert.equal(frame().dirty, false, '위치 조정을 취소하면 옮긴 위치도 버린다');

  await act(async () => option('poster').props.onReset());
  await act(async () => option('backdrop').props.onReset());
  assert.equal(frame().discardDescription, '포스터·배경 변경은 저장되지 않습니다.');
  await act(async () => renderer.unmount());
});
