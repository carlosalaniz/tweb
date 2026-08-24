import type {StateSettings} from '@config/state';
import {DEFAULT_TRANSLATE_PROMPT} from './prompt';

export async function translateText(options: {
  text: string,
  targetLanguage: string,
  context: {sender: string, text: string}[],
  settings: StateSettings['aiTranslate']
}): Promise<string> {
  const {text, targetLanguage, context, settings} = options;

  if(!settings.apiKey) {
    throw new Error('NO_API_KEY');
  }

  const prompt = settings.prompt || DEFAULT_TRANSLATE_PROMPT;

  // Build context block
  let contextBlock = '';
  if(context.length) {
    contextBlock = context.map((c) => `[${c.sender}]: ${c.text}`).join('\n');
  }

  // Replace placeholders
  const fullPrompt = prompt
    .replace(/\{\{source_language\}\}/g, 'auto')
    .replace(/\{\{target_language\}\}/g, targetLanguage)
    .replace(/\{\{context_message_count\}\}/g, '' + context.length)
    .replace(/\{\{context_messages\}\}/g, contextBlock);

  const finalContent = fullPrompt + '\n\n---\n' + text;

  console.log('[translateText] === AI TRANSLATION REQUEST ===');
  console.log('[translateText] Model:', settings.model);
  console.log('[translateText] Target language:', targetLanguage);
  console.log('[translateText] Context messages:', context.length);
  console.log('[translateText] Input text:', text.substring(0, 200));
  console.log('[translateText] Prompt preview (first 300 chars):', finalContent.substring(0, 300));
  console.log('[translateText] Full prompt length:', finalContent.length);

  const body = JSON.stringify({
    model: settings.model,
    messages: [{
      role: 'user',
      content: finalContent
    }]
  });

  console.log('[translateText] POST https://openrouter.ai/api/v1/chat/completions');
  console.log('[translateText] Request body size:', body.length, 'bytes');

  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${settings.apiKey}`,
      'Content-Type': 'application/json',
      'HTTP-Referer': 'https://web.telegram.org/k/'
    },
    body
  });

  console.log('[translateText] Response status:', response.status);

  if(!response.ok) {
    const err = await response.json().catch(() => ({}));
    console.log('[translateText] Error response:', err);
    throw new Error(err.error?.message || `HTTP ${response.status}`);
  }

  const data = await response.json();
  const translated = data.choices?.[0]?.message?.content?.trim();

  console.log('[translateText] Translation result:', translated?.substring(0, 200));

  if(!translated) {
    throw new Error('EMPTY_RESPONSE');
  }

  return translated;
}
