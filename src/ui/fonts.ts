// Loads only the Noto family the clue's script needs, subset to the clue's own characters
// via the Google Fonts `text=` parameter, so a Georgian sentence costs a few KB.

const FAMILIES: Record<string, string[]> = {
  Latn: ['Noto Sans'], Cyrl: ['Noto Sans'], Grek: ['Noto Sans'],
  Armn: ['Noto Sans Armenian'], Geor: ['Noto Sans Georgian'], Ethi: ['Noto Sans Ethiopic'],
  Hebr: ['Noto Sans Hebrew'], Arab: ['Noto Naskh Arabic'], Thaa: ['Noto Sans Thaana'],
  Deva: ['Noto Sans Devanagari'], Beng: ['Noto Sans Bengali'], Gujr: ['Noto Sans Gujarati'],
  Guru: ['Noto Sans Gurmukhi'], Taml: ['Noto Sans Tamil'], Telu: ['Noto Sans Telugu'],
  Knda: ['Noto Sans Kannada'], Mlym: ['Noto Sans Malayalam'], Sinh: ['Noto Sans Sinhala'],
  Thai: ['Noto Sans Thai'], Laoo: ['Noto Sans Lao'], Khmr: ['Noto Sans Khmer'],
  Mymr: ['Noto Sans Myanmar'], Kore: ['Noto Sans KR'], Jpan: ['Noto Sans JP'],
  Hani: ['Noto Sans SC', 'Noto Sans TC'],
  Tfng: ['Noto Sans Tifinagh'],
};

/** Starts loading the font and returns a CSS font-family value to use for the text. */
export function loadScriptFont(script: string, text: string): string {
  const families = FAMILIES[script] ?? ['Noto Sans'];
  const chars = [...new Set(text)].join('');
  const params = families.map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;500`);
  const href = `https://fonts.googleapis.com/css2?${params.join('&')}&text=${encodeURIComponent(chars)}&display=swap`;
  if (!document.querySelector(`link[href="${CSS.escape(href)}"]`)) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.append(link);
  }
  return [...families.map((f) => `'${f}'`), 'system-ui', 'sans-serif'].join(', ');
}
