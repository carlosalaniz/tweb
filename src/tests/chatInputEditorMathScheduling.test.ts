// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@/tests/mocks/chatInputEditorNodes';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import EditorToolbar from '@components/richMessageInput/toolbar';
import {renderLatexInto} from '@components/instantViewMath';
import type InputField from '@components/inputField';
import {freshFrame, thousandNodes, useMathMLStyle} from '@/tests/helpers/temml';

// Real Temml typesetting for frame-budget and cancellation scheduling tests (helpers/temml).
vi.mock('@helpers/math/loadTemml', async() => ({default: (await import('@/tests/helpers/temml')).loadRealTemml}));
const dialog = vi.hoisted(() => ({open: undefined as {content: Node[], inputField: InputField} | undefined, close: undefined as (() => void) | undefined}));
vi.mock('@components/confirmationPopup', () => ({default: (options: typeof dialog.open) => new Promise<void>((_, reject) => {
  dialog.open = options;
  dialog.close = () => reject(new Error('closed'));
})}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

describe('chat input editor math typesetting scheduling', () => {
  const mountEditor = useMountedChatInputEditors();
  useMathMLStyle();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const formulas = (input: HTMLElement) => Array.from(
    input.querySelectorAll<HTMLElement>('.chat-input-math-content')
  );
  const typeset = (input: HTMLElement) => formulas(input).filter((element) => element.querySelector('math'));

  async function mountWithFormulas() {
    // Freeze performance.now so node-count budgets deterministically split work across frames.
    vi.spyOn(performance, 'now').mockReturnValue(0);
    await freshFrame();
    const {editor, input} = mountEditor();
    expect(editor.setDocument({
      type: 'doc',
      content: Array.from({length: 6}, () => ({type: 'blockMath', attrs: {source: thousandNodes}}))
    })).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    return {editor, input};
  }

  test('a set of formulas put in at once is typeset over frames, not in one task', async() => {
    const {input} = await mountWithFormulas();
    expect(formulas(input).length).toBe(6);
    expect(typeset(input).length).toBe(2);

    await vi.waitFor(() => expect(typeset(input).length).toBe(6));
  });

  test('formulas still waiting for their turn when they leave the field are not typeset', async() => {
    const {editor, input} = await mountWithFormulas();
    const waiting = formulas(input).slice(2);
    expect(waiting.some((element) => element.querySelector('math'))).toBe(false);

    editor.setDocument({type: 'doc', content: [{type: 'paragraph'}]});
    expect(formulas(input).length).toBe(0);
    await freshFrame();
    await freshFrame();
    await freshFrame();
    expect(waiting.some((element) => element.querySelector('math'))).toBe(false);
  });

  test('a preview still waiting for its turn is not typeset once another replaced it or the dialog closed', async() => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    await freshFrame();
    const {editor} = mountEditor();
    for(let i = 0; i < 2; i++) renderLatexInto(document.body.appendChild(document.createElement('div')), thousandNodes, true, undefined, true);
    await Promise.resolve();

    const toolbar = new EditorToolbar({getEditor: () => editor, captureContext: () => () => true});
    const inserted = toolbar.insertMath();
    await vi.waitFor(() => expect(dialog.open).toBeTruthy());
    const preview = (dialog.open!.content[1] as HTMLElement).lastElementChild as HTMLElement;
    const shown = [preview.firstElementChild];
    const input = dialog.open!.inputField.input;
    for(const source of ['a^2', 'b^2']) {
      input.textContent = source;
      input.dispatchEvent(new Event('input'));
      shown.push(preview.firstElementChild);
    }
    dialog.close!();
    await inserted;
    await freshFrame();
    await freshFrame();
    expect(shown.filter((element) => element!.querySelector('math'))).toEqual([]);
  });
});
