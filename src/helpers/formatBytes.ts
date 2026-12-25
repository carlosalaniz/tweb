import {i18n_, LangPackKey} from '@lib/langPack';

function wrapSize(key: LangPackKey, value: number | string) {
  // <bdi> isolates number+unit from surrounding punctuation (" / ") while letting the unit's script
  // decide direction: Latin units (B/KB/MB) run LTR and Arabic-script units (م.ب) run RTL.
  return i18n_({
    element: document.createElement('bdi'),
    key,
    args: [value]
  });
}

export default function formatBytes(bytes: number, decimals: number | 'auto' = 'auto') {
  if(bytes === 0) return wrapSize('FileSize.B', 0);

  const strictDecimals = decimals === 'auto';

  const k = 1024;
  const sizes: LangPackKey[] = ['FileSize.B', 'FileSize.KB', 'FileSize.MB', 'FileSize.GB', 'FileSize.TB', 'FileSize.PB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  const _decimals = decimals === 'auto' ? Math.max(0, i - 1) : decimals;

  const dm = Math.max(0, _decimals);

  const fixed = (bytes / Math.pow(k, i)).toFixed(dm);
  return wrapSize(sizes[i], strictDecimals ? fixed : parseFloat(fixed));
}
