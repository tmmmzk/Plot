const { test } = require('node:test');
const assert = require('node:assert/strict');
const React = require('react');
const { act, create } = require('react-test-renderer');
const { loadSource } = require('./load-source.cjs');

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
    '../../components/artwork/imageProcessing': {
      useObjectUrl: file => file ? `preview:${file.name}` : ''
    },
    '../../components/dialog/DialogFrame': {
      DialogFrame: props => React.createElement('dialog-frame', props, props.children)
    },
    '../../components/feedback/Toast': { useToast: () => ({ showToast() {} }) },
    '../../components/ui': { ActionButton: 'button', Notice: 'notice' },
    '../../lib/artwork': {
      artworkConfig: { poster: { label: '포스터' }, backdrop: { label: '배경' } },
      artworkFocusCoordinate: value => value ?? 0.5,
      artworkSelectionError: () => '',
      defaultArtworkFocus: { x: 0.5, y: 0.5 }
    },
    '../../lib/trackingCache': { invalidateTrackingQueries: async () => {} },
    '../../lib/orderedSave': ordered,
    '../../lib/queryKeys': { queryKeys: { library: { detail: id => ['detail', id] } } }
  });
  const original = { name: 'original.png' };
  const cropped = { name: 'cropped.webp' };
  const replacement = { name: 'replacement.png' };
  const item = {
    id: 1, media_id: 2, poster_url: '/poster', backdrop_url: '/backdrop',
    default_poster_url: '/default-poster', default_backdrop_url: '/default-backdrop',
    has_custom_poster: false, has_custom_backdrop: false,
    backdrop_focus_x: 0.5, backdrop_focus_y: 0.5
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
