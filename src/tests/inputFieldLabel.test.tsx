// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorUi';
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import InputField, {InputState} from '@components/inputField';
import {InputFieldTsx} from '@components/inputFieldTsx';

vi.mock('@lib/customEmoji/element', () => ({default: {create: vi.fn()}}));
vi.mock('@lib/customEmoji/renderer', () => ({CustomEmojiRendererElement: {create: vi.fn()}}));

describe('an input field\'s label', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  test('a label given as text is still there once the field is mounted', async() => {
    let inputField!: InputField;
    const dispose = render(() => (
      <InputFieldTsx labelText="Recording Title" instanceRef={(value) => inputField = value} />
    ), document.body);

    await Promise.resolve();
    expect(inputField.label.textContent).toBe('Recording Title');
    dispose();
  });

  test('a field with a placeholder and no label takes an error and a label reset', () => {
    const inputField = new InputField({placeholder: 'Search'});
    document.body.append(inputField.container);
    expect(inputField.label).toBeUndefined();

    expect(() => {
      inputField.setState(InputState.Error, 'Error.AnError');
      inputField.setState(InputState.Neutral);
      inputField.setLabel();
    }).not.toThrow();
    expect(inputField.input.classList.contains('error')).toBe(false);
  });
});
