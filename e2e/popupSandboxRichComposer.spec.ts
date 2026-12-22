import {expect, type Locator, type Page} from '@playwright/test';
import path from 'node:path';
import {PNG} from 'pngjs';
import {test} from './workerContext';
import {preparePopupSandbox, trackBrowserErrors} from './popupSandbox.helpers';
import type {JSONContent} from '@tiptap/core';
import type {ChatInputMapOptions} from '@components/chat/inputEditor/types';
import type {CreateLinkPopupResult} from '@components/popups/createLink';
import type {RichMediaComposerHarness} from './fixtures/richMediaComposer';

declare global {
  interface Window {
    richMediaComposerHarness: RichMediaComposerHarness,
    secondRichMediaComposerHarness: RichMediaComposerHarness,
    mapPickerResult: ChatInputMapOptions | 'cancelled',
    linkPickerResult: {text: string, url: string} | 'cancelled' | undefined
  }
}

test.describe('rich block menu', () => {
  async function openPlusMenu(page: Page) {
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const path = '/e2e/fixtures/richMediaComposer.ts';
      const {mountRichMediaComposerHarness} = await window.e2eImport(path);
      mountRichMediaComposerHarness({premiumRequired: true});
    });
    await page.getByRole('button', {name: 'More actions', exact: true}).click();
    const menu = page.getByRole('menu').filter({has: page.getByRole('menuitem', {name: 'Body text'})});
    await expect(menu).toBeVisible();
    return menu;
  }

  test('Quote in the block menu has the outline quote icon', async({page}) => {
    const menu = await openPlusMenu(page);
    const glyphs = await page.evaluate(async() => {
      const path = '/src/icons.ts';
      const {default: icons} = await window.e2eImport(path);
      return {quote: String.fromCharCode(parseInt(icons.quote, 16)), filled: String.fromCharCode(parseInt(icons.quote_filled, 16))};
    });
    const icon = menu.getByRole('menuitem', {name: 'Quote', exact: true}).locator('.btn-menu-item-icon');
    await expect(icon).toHaveText(glyphs.quote);
    await expect(icon).not.toHaveText(glyphs.filled);
  });

  test('the premium star on Heading looks as on every other item of the block menu', async({page}) => {
    const menu = await openPlusMenu(page);
    const stars = menu.locator('.message-input-editor-premium-star:not([hidden])');
    await expect.poll(() => stars.count()).toBeGreaterThan(1);
    // the menu's opening animation scales it: measured at rest
    await expect.poll(() => menu.evaluate((element) => element.getAnimations({subtree: true}).length)).toBe(0);
    const measured = await stars.evaluateAll((elements) => elements.map((star) => {
      const style = getComputedStyle(star);
      const label = star.parentElement!;
      const range = document.createRange();
      range.selectNodeContents(label);
      range.setEndBefore(star);
      const text = range.getBoundingClientRect();
      const bounds = star.getBoundingClientRect();
      return {
        item: label.textContent.replace(star.textContent, '').trim(),
        style: Object.fromEntries(['font-size', 'color', 'transform', 'vertical-align', 'margin-inline-start']
        .map((property) => [property, style.getPropertyValue(property)])),
        width: bounds.width,
        height: bounds.height,
        gap: bounds.left - text.right,
        top: bounds.top - text.top
      };
    }));
    const heading = measured.find(({item}) => item === 'Heading');
    const footer = measured.find(({item}) => item === 'Footer');
    expect(heading, 'Heading has a star').toBeTruthy();
    expect(footer, 'Footer has a star').toBeTruthy();
    if(!footer) throw new Error('Footer star not found');
    for(const star of measured) {
      expect.soft(star.style, star.item).toEqual(footer.style);
      expect.soft(star.width, `${star.item} width`).toBeCloseTo(footer.width, 1);
      expect.soft(star.height, `${star.item} height`).toBeCloseTo(footer.height, 1);
      expect.soft(star.gap, `${star.item} gap`).toBeCloseTo(footer.gap, 0);
      expect.soft(star.top, `${star.item} top`).toBeCloseTo(footer.top, 0);
    }
    expect(footer.gap, 'the star keeps off the text').toBeGreaterThan(0);
  });
});

test.describe('rich buttons and quote toggle', () => {
  async function open(page: Page, content: JSONContent[]) {
    await preparePopupSandbox(page, false, {a11y: true});
    await page.evaluate(async(content) => {
      const path = '/e2e/fixtures/richMediaComposer.ts';
      const {mountRichMediaComposerHarness} = await window.e2eImport(path);
      window.richMediaComposerHarness = mountRichMediaComposerHarness();
      window.richMediaComposerHarness.setDocument({type: 'doc', content});
    }, content);
  }

  const documentOf = (page: Page) => page.evaluate(() => window.richMediaComposerHarness.state().document);

  test('a button in the composer opens its box from the keyboard and gets the focus back', async({page}) => {
    await open(page, [{type: 'paragraph', content: [
      {type: 'text', text: 'Take '},
      {type: 'richButton', attrs: {action: 'copy', copyText: 'TELEGRAM', label: [{type: 'text', text: 'Copy'}]}}
    ]}]);
    const before = await documentOf(page);

    const chip = page.getByRole('button', {name: 'Copy', exact: true});
    await chip.focus();
    await page.keyboard.press('Enter');
    const box = page.locator('.popup-rich-button');
    await expect(box).toBeVisible();
    await expect(box.locator('.input-field-input').first()).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(box).toHaveCount(0);
    await expect(chip).toBeFocused();
    expect(await documentOf(page)).toEqual(before);
  });

  test('arrows walk a button\'s actions past Mention without opening the user picker', async({page}) => {
    await open(page, [{type: 'paragraph', content: [
      {type: 'richButton', attrs: {action: 'copy', copyText: 'TELEGRAM', label: [{type: 'text', text: 'Copy'}]}}
    ]}]);
    await page.getByRole('button', {name: 'Copy', exact: true}).focus();
    await page.keyboard.press('Enter');
    const box = page.locator('.popup-rich-button');
    await expect(box).toBeVisible();
    const popups = page.locator('.popup.active');
    await expect(popups).toHaveCount(1);

    await box.getByRole('radio', {name: 'Copy', exact: true}).focus();
    await page.keyboard.press('ArrowDown');
    await expect(box.getByRole('radio', {name: 'Mention', exact: true})).toBeChecked();
    await page.keyboard.press('ArrowDown');
    await expect(box.getByRole('radio', {name: 'Disabled', exact: true})).toBeChecked();
    await expect(popups).toHaveCount(1);

    await box.locator('label', {has: page.getByText('Mention', {exact: true})}).click();
    await expect(popups).toHaveCount(2);
  });

  test('a long quote folds from the keyboard with its switch', async({page}) => {
    const lines = ['One', 'Two', 'Three', 'Four', 'Five'];
    await open(page, [{
      type: 'blockquote',
      attrs: {collapsed: false},
      content: lines.map((text) => ({type: 'paragraph', content: [{type: 'text', text}]}))
    }]);

    await page.getByText('Five', {exact: true}).click();
    await page.keyboard.press('End');
    await page.keyboard.type('!');

    const toggle = page.getByRole('button', {name: 'Send quote collapsed'});
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.focus();
    await page.keyboard.press('Space');

    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toBeFocused();
    expect((await documentOf(page)).content?.[0].attrs).toMatchObject({collapsed: true});

    await page.keyboard.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect((await documentOf(page)).content?.[0].attrs).toMatchObject({collapsed: false});
  });
});

test.describe('rich media composer', () => {
  const photoPath = path.resolve('public/assets/img/camomile.jpg');
  const animationPath = path.resolve('src/tests/fixtures/animation.webp');

  async function open(page: Page) {
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const path = '/e2e/fixtures/richMediaComposer.ts';
      const {mountRichMediaComposerHarness} = await window.e2eImport(path);
      window.richMediaComposerHarness = mountRichMediaComposerHarness();
    });
  }

  async function pick(page: Page, button: string, file = photoPath) {
    if(button !== 'Choose media') await page.locator('.chat-input-rich-media-preview').hover();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', {name: button, exact: true}).click();
    await (await chooser).setFiles(file);
  }

  async function finishUpload(page: Page, index: number) {
    await expect.poll(async() => (await page.evaluate(() => window.richMediaComposerHarness.state())).uploads).toBe(index + 1);
    await page.evaluate(index => window.richMediaComposerHarness.finish(index), index);
    await expect(page.locator('[data-upload-id]')).toHaveCount(0);
  }

  test('native media controls insert, add and replace through the standalone field', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await open(page);
    for(const [index, button] of ['Choose media', 'Add media', 'Replace media'].entries()) {
      await pick(page, button);
      await expect.poll(async() => (await page.evaluate(() => window.richMediaComposerHarness.state())).uploads).toBe(index + 1);
      await expect(page.locator('[data-upload-id]')).toHaveCount(1);
      await page.evaluate(index => window.richMediaComposerHarness.finish(index), index);
      await expect(page.locator('[data-upload-id]')).toHaveCount(0);
      await expect.poll(async() => (await page.evaluate(() => window.richMediaComposerHarness.state())).tasks).toBe(0);
      const state = await page.evaluate(() => window.richMediaComposerHarness.state());
      expect(state.document.content?.[0].type).toBe('richMedia');
      const block = state.document.content?.[0].attrs?.block;
      expect(block._).toBe(index === 0 ? 'pageBlockPhoto' : 'pageBlockCollage');
      if(index) expect(block.items).toHaveLength(2);
      expect(state.sends).toBe(0);
    }
    await page.evaluate(() => window.richMediaComposerHarness.destroy());
    expect(pageErrors).toEqual([]);
  });

  test('an animated WebP goes in as a file block, and into a collage as a picture', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await open(page);
    const state = () => page.evaluate(() => window.richMediaComposerHarness.state());
    const blocks = () => page.evaluate(() => window.richMediaComposerHarness.mediaBlocks());

    await pick(page, 'Choose media', photoPath);
    await finishUpload(page, 0);

    await pick(page, 'Add media', animationPath);
    await finishUpload(page, 1);
    expect((await state()).asFileRequests).toEqual([false, false]);
    await expect.poll(blocks).toEqual([['pageBlockCollage', 'pageBlockPhoto', 'pageBlockPhoto']]);

    await page.evaluate(() => window.richMediaComposerHarness.setText(''));
    await pick(page, 'Choose media', animationPath);
    await expect.poll(blocks).toEqual([['pageBlockDocument']]);
    await expect(page.locator('.chat-input-rich-media-item-row')).toContainText('animation.webp');
    await expect.poll(async() => (await state()).asFileRequests).toEqual([false, false, true]);
    expect((await state()).authorizeRequests).toEqual([[false], [false], [true]]);

    await page.evaluate(() => window.richMediaComposerHarness.destroy());
    expect(pageErrors).toEqual([]);
  });

  test('standalone field owns its toolbar, table history, expansion and math popup', async({page}) => {
    await open(page);
    const field = page.locator('.rich-message-input');
    await expect(field.locator('.message-input-editor-toolbar-bottom')).toBeVisible();
    await field.getByRole('button', {name: 'Insert table', exact: true}).click();
    await expect(field.locator('table')).toHaveCount(1);
    await field.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(field.locator('table')).toHaveCount(0);
    await field.getByRole('button', {name: 'Redo', exact: true}).click();
    await expect(field.locator('table')).toHaveCount(1);
    await page.evaluate(() => window.richMediaComposerHarness.setText('Formula '));
    await field.getByRole('button', {name: 'Math formula', exact: true}).click();
    await page.locator('.popup-rich-math .input-field-input').fill('x^2');
    await page.getByRole('button', {name: 'Create', exact: true}).click();
    await expect(field.locator('[data-inline-math]')).toHaveCount(1);
    await page.evaluate(() => window.richMediaComposerHarness.setExpanded(false));
    await expect(field.locator('.message-input-editor-toolbar-bottom')).toBeHidden();
    await page.evaluate(() => window.richMediaComposerHarness.setExpanded(true));
    await expect(field.locator('.message-input-editor-toolbar-bottom')).toBeVisible();
    await expect(field.locator('[data-inline-math]')).toHaveCount(1);
  });

  test('two standalone fields keep independent documents and disposal', async({page}) => {
    await open(page);
    await page.evaluate(async() => {
      window.richMediaComposerHarness.setText('First');
      const path = '/e2e/fixtures/richMediaComposer.ts';
      const {mountRichMediaComposerHarness} = await window.e2eImport(path);
      window.secondRichMediaComposerHarness = mountRichMediaComposerHarness();
      window.secondRichMediaComposerHarness.setText('Second');
    });
    await expect(page.locator('.rich-message-input')).toHaveCount(2);
    await page.evaluate(() => window.richMediaComposerHarness.destroy());
    const remaining = page.locator('.rich-message-input');
    await expect(remaining).toHaveCount(1);
    await expect(remaining.locator('.input-message-input')).toContainText('Second');
    await remaining.getByRole('button', {name: 'Insert table', exact: true}).click();
    await expect(remaining.locator('table')).toHaveCount(1);
    await remaining.getByRole('button', {name: 'Undo', exact: true}).click();
    await expect(remaining.locator('.input-message-input')).toContainText('Second');
    await expect(remaining.locator('table')).toHaveCount(0);
    await page.evaluate(() => window.secondRichMediaComposerHarness.destroy());
    await expect(page.locator('.rich-message-input')).toHaveCount(0);
  });

  test('standalone expansion owns placeholder visibility and control geometry without chat classes', async({page}) => {
    await open(page);
    const field = page.locator('.rich-message-input');
    await field.getByRole('button', {name: 'Insert table', exact: true}).click();
    const placeholder = field.locator('.chat-input-trailing-placeholder').last();
    await expect(placeholder).toBeVisible();
    await expect(field.locator('.input-message-input')).toHaveClass(/chat-input-editor-expanded/);
    const expandedHeight = (await field.boundingBox())!.height;
    await field.getByRole('button', {name: 'Collapse message editor', exact: true}).click();
    await expect(placeholder).toBeHidden();
    await expect(field.locator('.input-message-input')).not.toHaveClass(/chat-input-editor-expanded/);
    await expect(field.locator('.message-input-editor-toolbar-bottom')).toBeHidden();
    await expect.poll(async() => (await field.boundingBox())!.height).toBeLessThan(expandedHeight);
    await field.getByRole('button', {name: 'Expand message editor', exact: true}).click();
    await expect(placeholder).toBeVisible();
    await expect(field.locator('.message-input-editor-toolbar-bottom')).toBeVisible();
    await expect(field).not.toHaveClass(/chat-input-main/);
  });

  test('upload error offers retry and remove without losing another media item', async({page}) => {
    await open(page);
    await pick(page, 'Choose media');
    await finishUpload(page, 0);
    const before = (await page.evaluate(() => window.richMediaComposerHarness.state())).document;
    await pick(page, 'Replace media');
    await expect.poll(async() => (await page.evaluate(() => window.richMediaComposerHarness.state())).uploads).toBe(2);
    await page.evaluate(() => window.richMediaComposerHarness.finish(1, false));
    await page.getByRole('button', {name: 'Try Again', exact: true}).click();
    await expect.poll(async() => (await page.evaluate(() => window.richMediaComposerHarness.state())).uploads).toBe(3);
    await page.evaluate(() => window.richMediaComposerHarness.finish(2, false));
    await page.getByRole('button', {name: 'Remove', exact: true}).click();
    await expect(page.locator('[data-upload-id]')).toHaveCount(0);
    expect((await page.evaluate(() => window.richMediaComposerHarness.state())).document).toEqual(before);
    await page.evaluate(() => window.richMediaComposerHarness.destroy());
  });

  test('cancel from the upload control ignores a late upload result and Undo starts the upload over', async({page}) => {
    await open(page);
    const before = (await page.evaluate(() => window.richMediaComposerHarness.state())).document;
    await pick(page, 'Choose media');
    await expect.poll(async() => (await page.evaluate(() => window.richMediaComposerHarness.state())).uploads).toBe(1);
    await page.getByRole('progressbar').click();
    await expect(page.locator('[data-upload-id]')).toHaveCount(0);
    await page.evaluate(() => window.richMediaComposerHarness.finish(0));
    let state = await page.evaluate(() => window.richMediaComposerHarness.state());
    expect(state.document).toEqual(before);
    expect(state.cancelRequests).toBe(1);
    expect(state.sends).toBe(0);
    expect(state.tasks).toBe(1);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('[data-upload-id]')).toHaveCount(1);
    await finishUpload(page, 1);
    state = await page.evaluate(() => window.richMediaComposerHarness.state());
    expect(state.tasks).toBe(0);
    expect(JSON.stringify(state.document)).toContain('9101');
    await page.evaluate(() => window.richMediaComposerHarness.destroy());
  });

  test('the media item Edit control opens the real image editor and cancelling preserves the document', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await open(page);
    await pick(page, 'Choose media');
    await finishUpload(page, 0);
    const before = (await page.evaluate(() => window.richMediaComposerHarness.state())).document;
    await page.locator('.chat-input-rich-media-preview').hover();
    await page.locator('.chat-input-rich-media-more').click();
    await page.getByRole('menuitem', {name: /Edit Media/}).click();
    await expect(page.locator('.media-editor__container')).toBeVisible();
    await page.locator('.media-editor__topbar button').first().click();
    await expect(page.locator('.media-editor__container')).toHaveCount(0);
    expect((await page.evaluate(() => window.richMediaComposerHarness.state())).document).toEqual(before);
    expect((await page.evaluate(() => window.richMediaComposerHarness.state())).uploads).toBe(1);
    await page.evaluate(() => window.richMediaComposerHarness.destroy());
    expect(pageErrors).toEqual([]);
  });
});

test.describe('rich text markup tooltip', () => {
  type Block = {path: string, code: boolean, bold: boolean, italic: boolean, left: number, right: number, y: number};

  async function open(page: Page) {
    await page.setViewportSize({width: 1000, height: 900});
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const fixture = '/e2e/fixtures/richMediaComposer.ts';
      const testData = '/src/components/chat/inputEditor/testData.ts';
      const [{mountRichMediaComposerHarness}, {createChatInputEditorTestData}] = await Promise.all([
        window.e2eImport(fixture),
        window.e2eImport(testData)
      ]);
      const harness = mountRichMediaComposerHarness();
      harness.setExpanded(true);
      harness.setDocument(createChatInputEditorTestData({includeLocalMediaPreview: false}));
    });
    // the field holds the focus before the first double click: one that is also the click focusing the
    // field was seen to leave a bare caret in Firefox under load
    await page.locator('.input-message-input').focus();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }

  const measure = (page: Page, index: number) => page.evaluate(async(index): Promise<Block | 'none' | 'end'> => {
    const registry = '/src/components/chat/inputEditor/registry.ts';
    const {getChatInputEditor} = await window.e2eImport(registry);
    const input = document.querySelector<HTMLElement>('.input-message-input')!;
    const {view} = getChatInputEditor(input).editor;
    const blocks: {node: any, position: number}[] = [];
    view.state.doc.descendants((node: any, position: number) => {
      if(node.isTextblock && node.textContent.trim()) blocks.push({node, position});
    });
    const block = blocks[index];
    if(!block) return 'end';

    const content = view.domAtPos(block.position + 1).node as HTMLElement;
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT, {
      acceptNode: (text) => /\p{L}{2}/u.test(text.textContent!) && !text.parentElement!.closest('a, [contenteditable="false"]') ?
        NodeFilter.FILTER_ACCEPT :
        NodeFilter.FILTER_REJECT
    });
    const text = walker.nextNode();
    if(!text) return 'none';
    content.scrollIntoView({block: 'center'});
    const word = /\p{L}+/u.exec(text.textContent!)!;
    const range = document.createRange();
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    const rect = range.getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    if(!rect.width || !content.contains(document.elementFromPoint(rect.left + 1, y))) return 'none';

    const style = getComputedStyle(content);
    const $inside = view.state.doc.resolve(block.position + 1);
    const boldWeight = parseFloat(getComputedStyle(input).getPropertyValue('--font-weight-bold'));
    return {
      path: Array.from({length: $inside.depth}, (_, depth) => $inside.node(depth + 1).type.name).join(' > '),
      code: !!block.node.type.spec.code,
      bold: parseFloat(style.fontWeight) >= boldWeight,
      italic: style.fontStyle === 'italic',
      left: rect.left,
      right: rect.right,
      y
    };
  }, index);

  const tooltipOffers = (page: Page) => page.evaluate(() => Object.fromEntries(['Bold', 'Italic', 'Quote'].map((label) => {
    const button = document.querySelector<HTMLButtonElement>(`.markup-tooltip.is-visible button[aria-label="${label}"]`);
    return [label, !!button && !button.disabled && !button.classList.contains('is-disabled')];
  })));

  const editorState = (page: Page) => page.evaluate(async() => {
    const registry = '/src/components/chat/inputEditor/registry.ts';
    const {getChatInputEditor} = await window.e2eImport(registry);
    const editor = getChatInputEditor(document.querySelector<HTMLElement>('.input-message-input')!);
    const {$from, empty} = editor.editor.state.selection;
    return {
      document: JSON.stringify(editor.getDocument()),
      selected: empty ? '' : Array.from({length: $from.depth}, (_, depth) => $from.node(depth + 1).type.name).join(' > ')
    };
  });

  test('no text block offers a mark its style draws already, from the tooltip or the keyboard', async({page}) => {
    test.setTimeout(180_000);
    await open(page);
    const wrong: string[] = [];
    const seen = new Set<string>();
    for(let index = 0; ; ++index) {
      // where it is once nothing moves any more: a block above may still be settling
      let block = await measure(page, index), previous: typeof block | undefined;
      while(JSON.stringify(block) !== JSON.stringify(previous)) {
        previous = block;
        block = await measure(page, index);
      }
      if(block === 'end') break;
      if(block === 'none') continue;

      seen.add(block.path);
      await page.mouse.dblclick((block.left + block.right) / 2, block.y);
      // the editor learns of the selection from `selectionchange`, which WebKit sends a moment later
      let selected = '';
      try {
        await expect.poll(async() => selected = (await editorState(page)).selected, {timeout: 2000}).toBe(block.path);
      } catch{
        wrong.push(`${block.path}: a double click selected in ${selected || 'nothing'}`);
        continue;
      }

      const expected = {Bold: !block.code && !block.bold, Italic: !block.code && !block.italic};
      try {
        await expect.poll(() => tooltipOffers(page), {timeout: 3000}).toMatchObject(block.code ? {...expected, Quote: false} : expected);
      } catch{
        wrong.push(`${block.path}${block.bold ? ' (bold)' : ''}${block.italic ? ' (italic)' : ''}: offers ${JSON.stringify(await tooltipOffers(page))}`);
      }

      for(const [key, drawn] of [['b', block.bold], ['i', block.italic]] as const) {
        if(!drawn && !block.code) continue;
        const before = (await editorState(page)).document;
        await page.keyboard.press(`ControlOrMeta+${key}`);
        if((await editorState(page)).document !== before) wrong.push(`${block.path}: Ctrl+${key.toUpperCase()} changed the text`);
      }
    }

    expect(wrong, `\n${wrong.join('\n')}\n`).toEqual([]);
    expect(seen.size).toBeGreaterThan(12);
  });

  test('the tooltip quotes with the plain icon in a collapsed field and with the block one otherwise', async({page}) => {
    await page.setViewportSize({width: 1000, height: 900});
    await preparePopupSandbox(page, false);
    const glyphs = await page.evaluate(async() => {
      const fixture = '/e2e/fixtures/richMediaComposer.ts';
      const iconsPath = '/src/icons.ts';
      const [{mountRichMediaComposerHarness}, {default: icons}] = await Promise.all([
        window.e2eImport(fixture),
        window.e2eImport(iconsPath)
      ]);
      window.richMediaComposerHarness = mountRichMediaComposerHarness();
      const glyph = (icon: string) => String.fromCharCode(parseInt(icons[icon], 16));
      return {[glyph('quote')]: 'quote', [glyph('blockquote')]: 'blockquote'};
    });

    const text = (value: string): JSONContent => ({type: 'text', text: value});
    const paragraph = (value: string): JSONContent => ({type: 'paragraph', content: [text(value)]});
    const cases: {name: string, expanded: boolean, block: JSONContent, icon: string}[] = [
      {name: 'text, collapsed', expanded: false, block: paragraph('Plain words'), icon: 'quote'},
      {name: 'a quote, collapsed', expanded: false, block: {type: 'blockquote', content: [paragraph('Plain words')]}, icon: 'quote'},
      {name: 'a quote with an author, collapsed', expanded: false, block: {type: 'blockquote', content: [
        paragraph('Plain words'),
        {type: 'blockquoteCaption', content: [text('Author')]}
      ]}, icon: 'blockquote'},
      {name: 'a pullquote, collapsed', expanded: false, block: {type: 'pullquote', content: [
        {type: 'pullquoteText', content: [text('Plain words')]},
        {type: 'pullquoteCaption', content: [text('Author')]}
      ]}, icon: 'blockquote'},
      {name: 'text, expanded', expanded: true, block: paragraph('Plain words'), icon: 'blockquote'},
      {name: 'a quote, expanded', expanded: true, block: {type: 'blockquote', content: [paragraph('Plain words')]}, icon: 'blockquote'}
    ];

    const wrong: string[] = [];
    for(const {name, expanded, block, icon} of cases) {
      await page.keyboard.press('Escape');
      await expect(page.locator('.markup-tooltip.is-visible')).toHaveCount(0);
      await page.evaluate(({expanded, block}) => {
        const harness = window.richMediaComposerHarness;
        harness.setExpanded(expanded);
        harness.setDocument({type: 'doc', content: [block]});
      }, {expanded, block});
      // where the word is once nothing moves any more: a block's node view may still be settling
      const measureWord = () => page.evaluate(() => {
        const input = document.querySelector<HTMLElement>('.input-message-input')!;
        const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
        for(let node = walker.nextNode(); node; node = walker.nextNode()) {
          const index = node.textContent!.indexOf('Plain');
          if(index === -1) continue;
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 5);
          const rect = range.getBoundingClientRect();
          return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
        }
      });
      let word = await measureWord(), previous: typeof word;
      while(JSON.stringify(word) !== JSON.stringify(previous)) {
        previous = word;
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        word = await measureWord();
      }
      if(!word) {
        wrong.push(`${name}: the text is not drawn`);
        continue;
      }

      // a caret first: the word the last case selected sits where this one's does, and selecting it
      // again would change no selection to show the tooltip for
      await page.mouse.click(word.x, word.y);
      await expect(page.locator('.markup-tooltip.is-visible')).toHaveCount(0);
      await page.mouse.dblclick(word.x, word.y);
      const shown = () => page.evaluate(() => document.querySelector(
        '.markup-tooltip.is-visible button[aria-label="Quote"] .button-icon'
      )?.textContent ?? '');
      try {
        await expect.poll(async() => glyphs[await shown()], {timeout: 3000}).toBe(icon);
      } catch{
        wrong.push(`${name}: ${glyphs[await shown()] || 'no tooltip'} instead of ${icon}`);
      }
    }

    expect(wrong, `\n${wrong.join('\n')}\n`).toEqual([]);
  });
});

test.describe('rich map picker', () => {
  for(const action of ['preserve', 'edit', 'cancel'] as const) test(`map picker ${action} preserves the selected content contract`, async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await preparePopupSandbox(page, true);
    await page.evaluate(async() => {
      const path = '/src/components/popups/richMessageLocation.tsx';
      const {default: showPicker} = await window.e2eImport(path);
      void showPicker({editing: true, map: {
        latitude: 20, longitude: 0, zoom: 2, width: 400, height: 200,
        accuracyRadius: 50, caption: 'Original place\nOriginal address',
        captionEntities: [{_: 'messageEntityBold', offset: 0, length: 14}]
      }}).then((result: ChatInputMapOptions) => window.mapPickerResult = result, () => window.mapPickerResult = 'cancelled');
    });
    const popup = page.locator('.popup-rich-map.active');
    await expect(popup).toBeVisible();
    if(action === 'cancel') {
      await page.keyboard.press('Escape');
      await expect.poll(() => page.evaluate(() => window.mapPickerResult)).toBe('cancelled');
    } else {
      if(action === 'edit') {
        await popup.getByRole('textbox', {name: 'Title', exact: true}).fill('New place');
        await popup.getByRole('textbox', {name: 'Address', exact: true}).fill('New address');
        const map = popup.locator('.popup-rich-map-preview');
        await map.press('ArrowRight');
        await map.press('+');
        const box = (await map.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20, {steps: 4});
        await page.mouse.up();
      }
      await popup.getByRole('button', {name: 'Save', exact: true}).click();
      await expect.poll(() => page.evaluate(() => window.mapPickerResult)).toBeTruthy();
      const result = await page.evaluate(() => window.mapPickerResult) as ChatInputMapOptions;
      expect(result).toMatchObject({width: 400, height: 200});
      if(action === 'preserve') {
        expect(result).toMatchObject({
          latitude: 20, longitude: 0, zoom: 2, accuracyRadius: 50,
          caption: 'Original place\nOriginal address',
          captionEntities: [{_: 'messageEntityBold', offset: 0, length: 14}]
        });
      } else {
        expect(result).toMatchObject({zoom: 3, caption: 'New place\nNew address', captionEntities: []});
        expect(result.accuracyRadius).toBeUndefined();
        expect(result.latitude).not.toBe(20);
        expect(result.longitude).not.toBe(0);
      }
    }
    await expect(popup).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

test.describe('editor link popup, captions and tooltip', () => {
  test('link popup validates, moves focus with Enter, submits and cancels through the Solid shell', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await preparePopupSandbox(page, true);
    const open = (editing: boolean) => page.evaluate(async editing => {
      const path = '/src/components/popups/createLink.tsx';
      const {default: showPicker} = await window.e2eImport(path);
      window.linkPickerResult = undefined;
      void showPicker(editing ? {editing: true, text: 'Link', url: 'https://example.com'} : {})
      .then((result: CreateLinkPopupResult) => window.linkPickerResult = result, () => window.linkPickerResult = 'cancelled');
    }, editing);
    await open(false);
    const popup = page.locator('.popup-create-link.active');
    const text = popup.getByRole('textbox', {name: 'Text', exact: true});
    const url = popup.getByRole('textbox', {name: 'URL', exact: true});
    await expect(text).toBeFocused();
    await text.fill('Link');
    await text.press('Enter');
    await expect(url).toBeFocused();
    for(const invalid of ['two words', '/help']) {
      await url.fill(invalid);
      await expect(popup.getByRole('button', {name: 'Create', exact: true})).toBeDisabled();
    }
    await url.fill('example.com');
    await url.press('Enter');
    await expect.poll(() => page.evaluate(() => window.linkPickerResult)).toEqual({text: 'Link', url: 'https://example.com'});
    await expect(popup).toHaveCount(0);
    await open(true);
    await expect(url).toBeFocused();
    await url.press('Escape');
    await expect.poll(() => page.evaluate(() => window.linkPickerResult)).toBe('cancelled');
    await expect(popup).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('media caption keyboard formatting preserves text and does not submit the popup', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);
    await page.goto('/?popups=1&a11y=1#newMedia');
    await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
    await page.evaluate(() => window.popupSandbox.ready());
    const popup = page.locator('.popup-new-media.active');
    const input = popup.locator('.input-message-input');
    await expect(input).toBeVisible();
    await expect(popup.locator('img').first()).toBeVisible();
    await expect(input).toHaveAttribute('data-chat-input-editor', 'tiptap');
    await expect(input).toHaveAttribute('data-chat-input-editor-mode', 'plain');
    const type = async(text: string) => {
      await input.click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(text);
    };
    await type('Caption');
    await expect(popup.locator('.simple-message-input-limit')).toHaveText('(3)');
    await type('12345678901');
    await expect(input).toHaveClass(/error/);
    await expect(popup.locator('.simple-message-input-limit')).toHaveText('(-1)');
    await type('Caption');
    await expect(input).not.toHaveClass(/error/);
    await input.press('ControlOrMeta+a');
    const tooltip = page.locator('.markup-tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip.getByRole('button', {name: 'Highlight', exact: true})).toHaveCount(0);
    await tooltip.getByRole('button', {name: 'Bold', exact: true}).press('Enter');
    await expect(popup).toBeVisible();
    const richValue = () => input.evaluate(async(element) => {
      const path = '/src/helpers/dom/getRichValueWithCaret.ts';
      const {default: getValue} = await window.e2eImport(path);
      return getValue(element, true, false);
    });
    await expect.poll(async() => (await richValue()).entities).toEqual([{_: 'messageEntityBold', offset: 0, length: 7}]);
    await tooltip.getByRole('button', {name: 'Quote', exact: true}).press('Space');
    await expect(popup).toBeVisible();
    expect((await richValue()).value).toBe('Caption');
    expect((await richValue()).entities).toEqual(expect.arrayContaining([
      expect.objectContaining({_: 'messageEntityBold', offset: 0, length: 7}),
      expect.objectContaining({_: 'messageEntityBlockquote', offset: 0, length: 7})
    ]));
    expect(pageErrors).toEqual([]);
  });

  const CAPTION_PASTE_CASES = [
    {
      name: 'inline marks',
      html: '<p><b>bold</b> <i>it</i> <s>st</s> <u>un</u> <code>mono</code> <a href="https://t.me/x">link</a></p>',
      value: 'bold it st un mono link',
      entities: [
        'messageEntityBold', 'messageEntityItalic', 'messageEntityStrike',
        'messageEntityUnderline', 'messageEntityCode', 'messageEntityTextUrl'
      ]
    },
    {name: 'a quote', html: '<blockquote>quoted</blockquote>', value: 'quoted', entities: ['messageEntityBlockquote']},
    {name: 'a list', html: '<ul><li>one</li><li>two</li></ul>', value: '- one\n- two', entities: []},
    {name: 'a heading', html: '<h2>Title</h2><p>body</p>', value: 'Title\nbody', entities: []},
    {name: 'a table', html: '<table><tr><td>a</td><td>b</td></tr></table>', value: 'ab', entities: []},
    {name: 'a script URL', html: '<p><a href="javascript:alert(1)">probe</a></p>', value: 'probe', entities: []}
  ];

  for(const {name, html, value, entities} of CAPTION_PASTE_CASES) {
    test(`pasting ${name} into a caption keeps it sendable`, async({page}) => {
      await page.goto('/?popups=1#newMedia');
      await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
      await page.evaluate(() => window.popupSandbox.ready());
      const input = page.locator('.popup-new-media.active .input-message-input');
      await expect(input).toBeVisible();
      await input.click();

      const pasted = await input.evaluate(async(element, html) => {
        const registryPath = '/src/components/chat/inputEditor/registry.ts';
        const {getChatInputEditor} = await window.e2eImport(registryPath);
        const editor = getChatInputEditor(element as HTMLElement);
        editor.setTextWithEntities('');
        (editor as unknown as {editor: {view: {pasteHTML(html: string): void}}}).editor.view.pasteHTML(html);
        const read = editor.getRichValue(true);
        return {
          mode: editor.getMode(),
          value: read.value,
          entities: (read.entities || []).map((entity: {_: string}) => entity._)
        };
      }, html);

      expect(pasted.value).toBe(value);
      expect(pasted.entities).toEqual(entities);
      expect(pasted.mode).toBe('plain');
    });
  }

  test('an empty or explicitly disabled first selection does not poison the next field', async({page}) => {
    await preparePopupSandbox(page, true);
    await page.evaluate(async() => {
      const plainFieldPath = '/src/components/chat/inputEditor/plainField.ts';
      const {default: attachPlainMessageEditor} = await window.e2eImport(plainFieldPath);
      for(const id of ['first', 'second']) {
        const input = document.createElement('div');
        input.id = `qa-${id}`;
        input.className = 'input-message-input';
        input.contentEditable = 'true';
        input.style.cssText = 'position: fixed; left: 350px; width: 300px; min-height: 30px;';
        input.style.top = id === 'first' ? '40px' : '100px';
        document.body.append(input);
        attachPlainMessageEditor(input);
      }
    });

    const type = async(id: string, text: string) => {
      await page.locator(id).click();
      await page.keyboard.press('ControlOrMeta+a');
      await page.keyboard.type(text);
    };
    const selectAll = async(id: string) => {
      await page.locator(id).click();
      await page.keyboard.press('ControlOrMeta+a');
    };

    await type('#qa-first', '   ');
    await selectAll('#qa-first');
    await expect(page.locator('.markup-tooltip.is-visible')).toHaveCount(0);

    await type('#qa-second', 'Second');
    await selectAll('#qa-second');
    await expect(page.locator('.markup-tooltip')).toBeVisible();

    await page.locator('#qa-first').evaluate(element => element.setAttribute('can-format', ''));
    await type('#qa-first', 'Disabled');
    await selectAll('#qa-first');
    await expect(page.locator('.markup-tooltip.is-visible')).toHaveCount(0);

    await selectAll('#qa-second');
    await expect(page.locator('.markup-tooltip')).toBeVisible();
  });

  test('the selection tooltip stands over the text of a Select All, not over the blocks it spans', async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const path = '/e2e/fixtures/richMediaComposer.ts';
      const {mountRichMediaComposerHarness} = await window.e2eImport(path);
      const paragraph = (text?: string) => ({type: 'paragraph', content: text ? [{type: 'text', text}] : undefined});
      mountRichMediaComposerHarness().setDocument({type: 'doc', content: [paragraph('hello'), paragraph('world'), paragraph()]});
    });
    await page.getByText('world', {exact: true}).click();
    await page.keyboard.press('ControlOrMeta+a');
    const tooltip = page.locator('.markup-tooltip');
    await expect(tooltip).toBeVisible();

    const text = await page.locator('.input-message-container').evaluate((field) => {
      const rects = [...field.querySelectorAll('[data-chat-input-paragraph]')]
      .filter((paragraph) => paragraph.firstChild?.nodeType === Node.TEXT_NODE)
      .map((paragraph) => {
        const range = document.createRange();
        range.selectNodeContents(paragraph.firstChild!);
        return range.getBoundingClientRect();
      });
      return {
        left: Math.min(...rects.map(({left}) => left)),
        right: Math.max(...rects.map(({right}) => right)),
        field: field.getBoundingClientRect().left
      };
    });
    const center = (text.left + text.right) / 2;
    await expect.poll(async() => {
      const box = (await tooltip.boundingBox())!;
      return box.x >= text.field - 1 && box.x <= center && center <= box.x + box.width;
    }).toBe(true);
  });

  const mountFoldedComposer = async(page: Page, sendsRich: boolean) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(async(sendsRich) => {
      const path = '/e2e/fixtures/richMediaComposer.ts';
      const {mountRichMediaComposerHarness} = await window.e2eImport(path);
      const harness = window.richMediaComposerHarness = mountRichMediaComposerHarness({sendsRich});
      await harness.ready();
      harness.setExpanded(false);
    }, sendsRich);
    return page.locator('.input-message-input');
  };

  for(const {name, rtl, width, sendsRich} of [
    {name: 'a wide field', rtl: false, width: 1280, sendsRich: true},
    {name: 'a narrow field', rtl: false, width: 400, sendsRich: true},
    {name: 'the folded field', rtl: false, width: 1280, sendsRich: false},
    {name: 'right to left', rtl: true, width: 1280, sendsRich: true}
  ]) {
    test(`the selection tooltip cuts the next button in half in ${name}`, async({page}) => {
      await page.setViewportSize({width, height: 720});
      const input = await mountFoldedComposer(page, sendsRich);
      if(rtl) await page.evaluate(() => window.popupSandbox.setDirection('rtl'));
      await page.evaluate(() => window.richMediaComposerHarness.setText('formatted words'));
      await input.click();
      await page.keyboard.press('ControlOrMeta+a');
      const tooltip = page.locator('.markup-tooltip.is-visible');
      await expect(tooltip).toBeVisible();

      const cut = () => tooltip.evaluate((tooltip) => {
        const box = tooltip.getBoundingClientRect();
        const rtl = getComputedStyle(tooltip).direction === 'rtl';
        const buttons = [...tooltip.querySelectorAll('.markup-tooltip-row > .btn-icon')].map((button) => {
          const rect = button.getBoundingClientRect();
          return {start: rtl ? box.right - rect.right : rect.left - box.left, width: rect.width};
        }).filter(({width}) => width);
        const index = buttons.findIndex(({start, width}) => start + width > box.width + .5);
        const button = buttons[index];
        return {
          rtl,
          index,
          shown: button && box.width - button.start,
          half: button && button.width / 2
        };
      });
      await expect.poll(async() => (await cut()).index).toBeGreaterThan(0);
      const {rtl: laidOutRtl, shown, half} = await cut();
      expect(laidOutRtl).toBe(rtl);
      expect(Math.abs(shown - half)).toBeLessThanOrEqual(1);
    });
  }

  test('without Premium the folded field types a list as text, the expanded editor makes one', async({page}) => {
    const input = await mountFoldedComposer(page, false);
    const tooltip = page.locator('.markup-tooltip');

    await input.click();
    await page.keyboard.type('1. one');
    await expect(input).toHaveText('1. one');
    await expect(input.locator('ol')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+a');
    await expect(tooltip).toBeVisible();
    await expect(tooltip.getByRole('button', {name: 'Bold', exact: true})).toBeVisible();
    await expect(tooltip.getByRole('button', {name: 'Highlight', exact: true})).toHaveCount(0);

    await page.evaluate(() => {
      window.richMediaComposerHarness.setText('');
      window.richMediaComposerHarness.setExpanded(true);
    });
    await input.click();
    await page.keyboard.type('1. one');
    await expect(input.locator('ol')).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+a');
    await expect(tooltip.getByRole('button', {name: 'Highlight', exact: true})).toBeVisible();

    await page.evaluate(() => window.richMediaComposerHarness.setExpanded(false));
    await expect(input.locator('ol')).toHaveCount(1);
    await expect(input).toHaveAttribute('data-chat-input-editor-mode', 'rich');

    await page.evaluate(() => {
      window.richMediaComposerHarness.setText('');
      window.richMediaComposerHarness.setExpanded(false);
    });
    await input.click();
    await page.keyboard.type('- two');
    await expect(input).toHaveText('- two');
    await expect(input.locator('ul')).toHaveCount(0);
  });

  test('with Premium the folded field makes a list of a typed `1. `', async({page}) => {
    const input = await mountFoldedComposer(page, true);
    await input.click();
    await page.keyboard.type('1. one');
    await expect(input.locator('ol')).toHaveCount(1);
  });
});

test.describe('plain fields', () => {
  async function openPlainStory(page: Page, story: string) {
    // the query differs per story: a change of the hash alone keeps the document and the popup before
    await page.goto(`/?popups=1&story=${story}#${story}`);
    // the sandbox can reload itself once while it starts (master does it too): wait that out
    await expect(async() => {
      await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 30_000});
      await page.evaluate(() => window.popupSandbox.ready());
    }).toPass({timeout: 60_000});
    await expect(page.locator('.popup.active').locator('[data-chat-input-editor], .input-field-input').first()).toBeVisible();
  }

  // a field filled while its popup still sets it up loses what was typed: type once it holds it
  async function typeInto(page: Page, field: Locator, text: string) {
    await expect(async() => {
      await field.click();
      await page.keyboard.press('ControlOrMeta+A');
      await page.keyboard.press('Delete');
      await page.keyboard.type(text);
      await expect(field).toHaveText(text, {timeout: 500});
    }).toPass();
  }

  function readField(page: Page, selector: string) {
    return page.locator(selector).evaluate(async(element) => {
      const registryPath = '/src/components/chat/inputEditor/registry.ts';
      const {getChatInputEditor} = await window.e2eImport(registryPath);
      const {value, entities} = getChatInputEditor(element as HTMLElement).getRichValue(true, false);
      return {value, entities: entities.map((entity: {_: string}) => entity._)};
    });
  }

  // An arrow pressed right after select-all can lose to the selection being put back (seen on
  // master before these fields' changes too): put the caret at the end through the editor instead.
  function caretToEnd(field: Locator) {
    return field.evaluate(async(element) => {
      const registryPath = '/src/components/chat/inputEditor/registry.ts';
      const {getChatInputEditor} = await window.e2eImport(registryPath);
      getChatInputEditor(element as HTMLElement).focusAtEnd();
    });
  }

  const CHECKLIST_TITLE = '.popup [data-chat-input-editor] >> nth=0';

  test('an empty caption shows its own placeholder, and its text takes no extra line', async({page}) => {
    await openPlainStory(page, 'newMedia');
    const input = page.locator('.popup-new-media.active .input-message-input');
    await expect(input).toBeVisible();
    await expect(input.locator('.chat-input-trailing-placeholder')).toBeHidden();
    // the layout height: the popup's opening scale would change a measured box
    const height = () => input.evaluate((element) => (element as HTMLElement).offsetHeight);
    const empty = await height();

    for(const key of ['ArrowRight', 'ArrowDown']) {
      await typeInto(page, input, 'caption');
      await page.keyboard.press(key);
      expect(await input.evaluate(async(element) => {
        const registryPath = '/src/components/chat/inputEditor/registry.ts';
        const {getChatInputEditor} = await window.e2eImport(registryPath);
        const editor = getChatInputEditor(element as HTMLElement);
        editor.replaceSelection('!');
        return editor.getRichValue(false).value;
      }), key).toBe('caption!');
    }
    await typeInto(page, input, '');
    await page.keyboard.press('Backspace');

    await input.click();
    await page.keyboard.press('Shift+Enter');
    await expect(input.locator('br:not(.ProseMirror-trailingBreak)')).toHaveCount(0);
    expect(await height()).toBe(empty);

    await typeInto(page, input, 'caption');
    await expect(input.locator('[data-chat-input-paragraph]:visible')).toHaveCount(1);
    await expect(input.locator('.chat-input-trailing-placeholder')).toBeHidden();
    expect(await height()).toBe(empty);
  });

  test('a field carries the formatting it declares and nothing else', async({page}) => {
    const {pageErrors} = trackBrowserErrors(page);

    await openPlainStory(page, 'checklist');
    const title = page.locator(CHECKLIST_TITLE);
    await typeInto(page, title, 'word');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+B');
    await page.keyboard.press('ControlOrMeta+I');
    await expect.poll(() => readField(page, CHECKLIST_TITLE)).toEqual({value: 'word', entities: []});
    await caretToEnd(title);
    await page.keyboard.type(' **md** ');
    await expect.poll(() => readField(page, CHECKLIST_TITLE)).toEqual({value: 'word **md** ', entities: []});

    await openPlainStory(page, 'createPoll');
    const description = page.locator('.popup [data-chat-input-editor] >> nth=1');
    await typeInto(page, description, 'word');
    await page.keyboard.press('ControlOrMeta+A');
    await page.keyboard.press('ControlOrMeta+B');
    await expect.poll(() => readField(page, '.popup [data-chat-input-editor] >> nth=1'))
    .toEqual({value: 'word', entities: ['messageEntityBold']});
    await caretToEnd(description);
    await page.keyboard.type('\n> quote');
    await expect(description.locator('blockquote')).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('Enter in a one-line field reaches the popup it sits in', async({page}) => {
    await openPlainStory(page, 'checklist');
    const fields = page.locator('.popup [data-chat-input-editor]');
    await typeInto(page, fields.nth(0), 'Groceries');
    await typeInto(page, fields.nth(1), 'Milk');
    await page.keyboard.press('Enter');
    await expect(page.locator('.popup.active')).toHaveCount(0);
  });

  test('an emoji is drawn the way a message draws it, and selected with the text around it', async({page}) => {
    await openPlainStory(page, 'checklist');
    const title = page.locator(CHECKLIST_TITLE);
    await typeInto(page, title, 'List \u{1F603} done');

    const native = await page.evaluate(async() => {
      const path = '/src/lib/richTextProcessor/emojiImage.ts';
      const {isEmojiNative} = await window.e2eImport(path);
      return isEmojiNative('1f603');
    });
    const image = title.locator('.chat-input-emoji-image');
    if(native) {
      await expect(image).toHaveCount(0);
      return;
    }

    await expect(image).toHaveText('\u{1F603}');
    const drawn = await image.evaluate((element) => {
      const style = getComputedStyle(element);
      const {width, height} = element.getBoundingClientRect();
      return {width, height, color: style.color, background: style.backgroundImage};
    });
    expect(drawn).toEqual({
      width: 18,
      height: 18,
      color: 'rgba(0, 0, 0, 0)',
      background: expect.stringContaining('assets/img/emoji/1f603.png')
    });
    expect(await readField(page, CHECKLIST_TITLE)).toEqual({value: 'List \u{1F603} done', entities: []});

    await page.keyboard.press('ControlOrMeta+A');
    await expect(image).toHaveClass(/chat-input-emoji-image-selected/);
    const box = (await image.boundingBox())!;
    const shot = PNG.sync.read(await page.screenshot({
      clip: {x: box.x - 6, y: box.y, width: box.width + 6, height: box.height}
    }));
    const scale = shot.width / (box.width + 6);
    const pixel = (x: number, y: number) => {
      const offset = (Math.round(y * scale) * shot.width + Math.round(x * scale)) * 4;
      return [...shot.data.subarray(offset, offset + 3)];
    };
    const space = pixel(2, box.height / 2);
    const corner = pixel(7, 1);
    expect(Math.max(...space.map((channel, index) => Math.abs(channel - corner[index])))).toBeLessThan(40);
  });

  test('a plain field\'s text starts where its placeholder does, in a field of the usual height', async({page}) => {
    const textStart = (field: Locator, which: 'placeholder' | 'text') => field.evaluate((input, which) => {
      const container = (input.closest('.input-field, .simple-message-input-container, [class*="formField"]') || input.parentElement)!;
      const target = (which === 'text' ?
        input.querySelector('[data-chat-input-paragraph]') :
        container.querySelector('.input-field-placeholder, .input-message-placeholder'))!;
      const range = document.createRange();
      range.selectNodeContents(target);
      return Math.round([...range.getClientRects()].find((rect) => rect.width)!.x - input.getBoundingClientRect().x);
    }, which);
    // the popup scales in: measure once it stands still
    const settled = (field: Locator) => expect.poll(async() => {
      const before = await field.boundingBox();
      await page.waitForTimeout(100);
      return JSON.stringify(before) === JSON.stringify(await field.boundingBox());
    }).toBe(true);

    const cases: Array<[string, number]> = [['newMedia', 0], ['checklist', 0], ['createPoll', 2]];
    for(const [story, index] of cases) {
      await openPlainStory(page, story);
      const field = page.locator('.popup [data-chat-input-editor]').nth(index);
      await settled(field);
      const placeholder = await textStart(field, 'placeholder');
      await typeInto(page, field, 'Wg');
      expect(await textStart(field, 'text'), story).toBe(placeholder);
    }

    await openPlainStory(page, 'checklist');
    const title = await page.locator(CHECKLIST_TITLE).evaluate((element) => (element as HTMLElement).offsetHeight);
    await openPlainStory(page, 'createContact');
    const name = page.locator('.popup.active .input-field-input').first();
    expect(title).toBe(await name.evaluate((element) => (element as HTMLElement).offsetHeight));
  });
});
