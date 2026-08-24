const LANGUAGE_NAMES: Record<string, string> = {
  'zh-hans': 'Chinese (Simplified)',
  'es': 'Spanish',
  'fr': 'French'
};

export function getLanguageName(iso2: string): string {
  return LANGUAGE_NAMES[iso2] || iso2;
}
