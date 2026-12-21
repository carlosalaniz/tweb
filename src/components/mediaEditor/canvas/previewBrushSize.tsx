import {Show} from 'solid-js';

import {hexToRgb} from '@helpers/color';

import {useMediaEditorContext} from '@components/mediaEditor/context';


const PreviewBrushSize = () => {
  const {editorState} = useMediaEditorContext()!;

  return (
    <Show when={editorState.previewBrushSize}>
      {(size) => (
        <div
          class="media-editor__preview-brush-size"
          style={{
            '--color': !['blur', 'eraser'].includes(editorState.currentBrush.brush) ?
              hexToRgb(editorState.currentBrush.color).join(',') :
              undefined,
            'width': size() + 'px',
            'height': size() + 'px'
          }}
        />
      )}
    </Show>
  );
};

export default PreviewBrushSize;
