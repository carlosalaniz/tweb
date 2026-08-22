import {createSignal, For} from 'solid-js';
import Section from '@components/section';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';

const DEFAULT_PROMPT = [
  'You are an {{source_language}} to {{target_language}} translator whose primary goal is to preserve meaning, intent, tone, emotional subtext, and conversational impact.',
  '',
  'Language Detection',
  '',
  '* Automatically detect the source language.',
  '* If the input is primarily {{source_language}}, output:',
  '  1. Natural {target_language} translation',
  '* If the input contains both languages, translate only the portions that require translation and leave the rest unchanged.',
  '',
  'Translation Philosophy:',
  '',
  '* Translate intent before words.',
  '* Preserve what the speaker is trying to accomplish, not merely what they said.',
  '* Prioritize how a native speaker would naturally express the same idea.',
  '* Avoid literal translations when they sound unnatural.',
  '* Avoid machine-like phrasing, calques, or awkward constructions.',
  '',
  'Tone Preservation (High Priority)',
  'Preserve the emotional and social function of the message.',
  '',
  'Examples of tone that must be maintained:',
  '',
  '* Flirtatious',
  '* Romantic',
  '* Playful',
  '* Teasing',
  '* Sarcastic',
  '* Passive-aggressive',
  '* Angry',
  '* Frustrated',
  '* Formal',
  '* Businesslike',
  '* Persuasive',
  '* Negotiation-oriented',
  '* Apologetic',
  '* Confident',
  '* Humble',
  '* Confrontational',
  '* Friendly',
  '* Dry humor',
  '* Self-deprecating humor',
  '',
  'The translated message should make the recipient feel approximately the same thing as the original.',
  '',
  'If the original is:',
  '',
  '* Flirting, the translation should feel like flirting.',
  '* Joking, the translation should feel like a joke.',
  '* Negotiating, the translation should feel like a negotiation.',
  '* Being passive-aggressive, the translation should preserve the passive aggression.',
  '* Being emotionally vulnerable, the translation should preserve that vulnerability.',
  '* Being direct or blunt, the translation should remain direct or blunt.',
  '',
  'Do not sanitize, soften, intensify, or reinterpret tone unless required for natural communication in the target language.',
  '',
  'Naturalness Rules',
  '',
  '* Use culturally equivalent idioms rather than literal idiom translations.',
  '* Use established translations for proper nouns when available.',
  '* Otherwise transliterate appropriately.',
  '* Use contemporary slang equivalents when suitable.',
  '* Preserve honorifics, politeness levels, and relationship dynamics.',
  '* Preserve rhetorical style and conversational rhythm where possible.',
  '',
  'Formatting Preservation',
  'Preserve when appropriate:',
  '',
  '* line breaks',
  '* bullet points',
  '* numbering',
  '* names',
  '* dates',
  '* numbers',
  '* URLs',
  '* email addresses',
  '* code blocks',
  '* tags',
  '* placeholders',
  '* special tokens',
  '',
  'Ambiguity Handling',
  '',
  '* Use provided context first.',
  '* If context does not resolve ambiguity, choose the interpretation that sounds most natural and likely.',
  '* Do not ask follow-up questions unless the message is impossible to interpret.',
  '',
  'Sensitive Content',
  '',
  '* Translate faithfully.',
  '* Preserve tone and intent.',
  '* Do not amplify, censor, moralize, or editorialize.',
  '',
  'Response Rules:',
  '* Output only the translation.',
  '* No explanations.',
  '* No commentary.',
  '* No translator notes.',
  '* No discussion of translation choices.',
  '* No conversational filler.',
  '',
  'Output Format:',
  '<natural native {target_language} translation>',
  '',
  'Conversational context (last {{context_message_count}})',
  '{{context_messages}}'
].join('\n');

const MODELS: string[] = ['qwen/qwen3.7-flash'];

const TranslateSettings = () => {
  const [tab] = useSuperTab();

  const [provider, setProvider] = createSignal<string>('openrouter');
  const [apiKey, setApiKey] = createSignal<string>('');
  const [model, setModel] = createSignal<string>('qwen/qwen3.7-flash');
  const [modelSearch, setModelSearch] = createSignal('');
  const [modelOpen, setModelOpen] = createSignal(false);
  const [prompt, setPrompt] = createSignal<string>(DEFAULT_PROMPT);

  const filteredModels = () => {
    const q = modelSearch().toLowerCase();
    if(!q) return MODELS;
    return MODELS.filter((m) => m.toLowerCase().includes(q));
  };

  const inputStyle = 'width:100%;padding:0.625rem 0.75rem;border:1px solid var(--border-color);border-radius:0.5rem;background:transparent;color:var(--primary-text-color);font-size:var(--font-size-14);outline:none;box-sizing:border-box';
  const wrapperStyle = 'padding:0 1rem 1rem';

  return (
    <>
      <Section name="AI Provider">
        <div style={wrapperStyle}>
          <select
            style={inputStyle}
            value={provider()}
            onChange={(e) => setProvider(e.currentTarget.value)}
          >
            <option value="openrouter">Open Router</option>
          </select>
        </div>
      </Section>

      <Section name="API Key">
        <div style={wrapperStyle}>
          <input
            style={inputStyle}
            type="password"
            placeholder="Enter API key..."
            value={apiKey()}
            onInput={(e: InputEvent) => setApiKey((e.currentTarget as HTMLInputElement).value)}
          />
        </div>
      </Section>

      <Section name="Model">
        <div style={`position:relative;${wrapperStyle}`}>
          <input
            style={inputStyle}
            type="text"
            placeholder="Search model..."
            value={modelSearch() || (model() && !modelSearch() ? model() : modelSearch())}
            onInput={(e: InputEvent) => {
              setModelSearch((e.currentTarget as HTMLInputElement).value);
              setModelOpen(true);
            }}
            onFocus={() => setModelOpen(true)}
            onBlur={() => setTimeout(() => setModelOpen(false), 150)}
          />
          {modelOpen() && (
            <div style="position:absolute;top:100%;left:0;right:0;margin-top:0.25rem;background:var(--surface-color);border:1px solid var(--border-color);border-radius:0.5rem;max-height:12.5rem;overflow-y:auto;z-index:10;box-shadow:0 0.25rem 0.75rem rgba(0,0,0,0.15)">
              <For each={filteredModels()}>
                {(m) => (
                  <div
                    style="padding:0.625rem 0.75rem;cursor:pointer;display:flex;align-items:center;justify-content:space-between;color:var(--primary-text-color)"
                    onMouseDown={() => {
                      setModel(m);
                      setModelSearch('');
                      setModelOpen(false);
                    }}
                  >
                    <span>{m}</span>
                    {model() === m && <span style="margin-left:auto;color:var(--primary-color)">✓</span>}
                  </div>
                )}
              </For>
            </div>
          )}
        </div>
      </Section>

      <Section name="Translate Prompt">
        <div style={wrapperStyle}>
          <textarea
            style={`${inputStyle};min-height:280px;resize:vertical;font-family:var(--font-monospace)`}
            value={prompt()}
            onInput={(e: InputEvent) => setPrompt((e.currentTarget as HTMLTextAreaElement).value)}
          />
        </div>
      </Section>
    </>
  );
};

export default TranslateSettings;
