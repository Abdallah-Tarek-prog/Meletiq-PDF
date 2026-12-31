// Turns English text into the phonemes the natural voice was trained on.
// A port of the parts of misaki (Apache 2.0, github.com/hexgrad/misaki) that matter for reading
// documents: its American pronunciation lists, word endings, stress, numbers, and its small network
// for words no list has. Light rules stand in for its grammar tagger.

export interface VoiceData { gold: Record<string, Entry>; silver: Record<string, string>; net: Fallback | null }
type Entry = string | Record<string, string | null>;
interface Ctx { vowel: boolean | null; to: boolean }

const PRIMARY = 'ˈ', SECONDARY = 'ˌ';
const VOWELS = new Set('AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ');
const CONSONANTS = new Set('bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ');
const PAUSES = new Set(';:,.!?—…');
const FLAP_AFTER = new Set('AIOWYiuæɑəɛɪɹʊʌ');
const DIPHTHONGS = new Set('AIOQWYʤʧ');

/** The voice model's own numbering of sounds. */
const VOCAB: Record<string, number> = { ';': 1, ':': 2, ',': 3, '.': 4, '!': 5, '?': 6, '—': 9, '…': 10, '"': 11, '(': 12, ')': 13, '“': 14, '”': 15, ' ': 16,
  A: 24, I: 25, O: 31, Q: 33, S: 35, T: 36, W: 39, Y: 41, 'ᵊ': 42, a: 43, b: 44, c: 45, d: 46, e: 47, f: 48, h: 50, i: 51, j: 52, k: 53, l: 54, m: 55, n: 56, o: 57, p: 58, q: 59, r: 60, s: 61, t: 62, u: 63, v: 64, w: 65, x: 66, y: 67, z: 68,
  'ɑ': 69, 'ɐ': 70, 'ɒ': 71, 'æ': 72, 'ɔ': 76, 'ð': 81, 'ʤ': 82, 'ə': 83, 'ɚ': 85, 'ɛ': 86, 'ɜ': 87, 'ɡ': 92, 'ɪ': 102, 'ŋ': 112, 'ɹ': 123, 'ɾ': 125, 'ʃ': 131, 'ʧ': 133, 'ʊ': 135, 'ʌ': 138, 'ʒ': 147, 'ʔ': 148, 'ˈ': 156, 'ˌ': 157, 'ː': 158, 'θ': 119, 'ᵻ': 177 };

export const MAX_TOKENS = 510;
export const encode = (phonemes: string): number[] => [...phonemes].map(c => VOCAB[c]).filter(n => n !== undefined);

function applyStress(ps: string, stress: number | null): string {
  const restress = (s: string) => {
    // A stress mark belongs directly before the vowel it stresses.
    const chars = [...s];
    const at = chars.map((c, i) => ({ c, i }));
    for (const p of at) if (p.c === PRIMARY || p.c === SECONDARY) { const v = chars.findIndex((c, j) => j >= p.i && VOWELS.has(c)); if (v >= 0) p.i = v - 0.5; }
    return at.sort((a, b) => a.i - b.i).map(p => p.c).join('');
  };
  if (stress === null) return ps;
  const has1 = ps.includes(PRIMARY), has2 = ps.includes(SECONDARY), vowel = [...ps].some(c => VOWELS.has(c));
  if (stress < -1) return ps.replaceAll(PRIMARY, '').replaceAll(SECONDARY, '');
  if (stress === -1 || ((stress === 0 || stress === -0.5) && has1)) return ps.replaceAll(SECONDARY, '').replaceAll(PRIMARY, SECONDARY);
  if ([0, 0.5, 1].includes(stress) && !has1 && !has2) return vowel ? restress(SECONDARY + ps) : ps;
  if (stress >= 1 && !has1 && has2) return ps.replaceAll(SECONDARY, PRIMARY);
  if (stress > 1 && !has1 && !has2) return vowel ? restress(PRIMARY + ps) : ps;
  return ps;
}

// ---- Numbers ----

const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = '  twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion'];
const ORDINAL: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

export function numberWords(digits: string): string {
  const d = digits.replace(/^0+(?=\d)/, '');
  if (d.length > 18) return [...digits].map(c => ONES[+c]).join(' ');
  const under1000 = (n: number): string => [n >= 100 ? `${ONES[Math.floor(n / 100)]} hundred` : '', n % 100 >= 20 ? TENS[Math.floor(n % 100 / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '') : n % 100 ? ONES[n % 100] : ''].filter(Boolean).join(' ');
  if (d === '0') return 'zero';
  const groups = d.replace(/\B(?=(\d{3})+$)/g, ',').split(',').map(Number);
  return groups.map((g, i) => g ? `${under1000(g)} ${SCALES[groups.length - 1 - i]}`.trim() : '').filter(Boolean).join(' ');
}

const ordinalWords = (digits: string) => numberWords(digits).replace(/\w+$/, w => ORDINAL[w] ?? (w.endsWith('y') ? `${w.slice(0, -1)}ieth` : `${w}th`));

function yearWords(y: string): string {
  const hi = +y.slice(0, 2), lo = +y.slice(2);
  if (hi % 10 === 0 && lo < 10) return numberWords(y);
  return `${numberWords(String(hi))} ${lo === 0 ? 'hundred' : lo < 10 ? `oh ${ONES[lo]}` : numberWords(String(lo))}`;
}

/** "1,250.75", "3rd", "1990s", "2024": the words for a number as it is written. */
export function sayNumber(text: string): string | null {
  const m = /^(-|−)?(\d[\d,]*)?((?:\.\d+)*)(st|nd|rd|th|'?s)?$/i.exec(text);
  if (!m || (!m[2] && !m[3])) return null;
  const [, minus, whole = '', rest, suffix = ''] = m;
  const digits = whole.replaceAll(',', '');
  const parts = rest ? rest.slice(1).split('.') : [];
  let out: string;
  if (/^(st|nd|rd|th)$/i.test(suffix)) out = ordinalWords(digits);
  // A plain four-digit number is read as a year, 1984 or 2026; 5000 stays five thousand.
  else if (!parts.length && !whole.includes(',') && /^(1[1-9]|20)\d\d$/.test(digits)) out = yearWords(digits);
  else if (!parts.length && digits.length > 1 && digits[0] === '0') out = [...digits].map(c => ONES[+c]).join(' ');
  else out = digits ? numberWords(digits) : '';
  if (parts.length === 1) out += ` point ${[...parts[0]].map(c => ONES[+c]).join(' ')}`;
  else if (parts.length) out += parts.map(p => ` point ${numberWords(p)}`).join('');
  if (/s$/i.test(suffix)) out = out.replace(/y$/, 'ie').replace(/six$/, 'sixe') + 's';
  return `${minus ? 'minus ' : ''}${out.trim()}`;
}

// ---- Written forms that are not said as written ----

const UNITS: Record<string, string> = {
  mg: 'milligram', kg: 'kilogram', g: 'gram', 'µg': 'microgram', 'μg': 'microgram', mcg: 'microgram', lb: 'pound', lbs: 'pound', km: 'kilometer', cm: 'centimeter', mm: 'millimeter', nm: 'nanometer', 'µm': 'micrometer', 'μm': 'micrometer', m: 'meter', ft: 'foot',
  ml: 'milliliter', mL: 'milliliter', L: 'liter', dL: 'deciliter', ms: 'millisecond', 'µs': 'microsecond', 'μs': 'microsecond', ns: 'nanosecond', sec: 'second', min: 'minute', hr: 'hour', hrs: 'hour',
  Hz: 'hertz', kHz: 'kilohertz', MHz: 'megahertz', GHz: 'gigahertz', KB: 'kilobyte', kB: 'kilobyte', MB: 'megabyte', GB: 'gigabyte', TB: 'terabyte', V: 'volt', mV: 'millivolt', kV: 'kilovolt', W: 'watt', kW: 'kilowatt', MW: 'megawatt', mA: 'milliamp',
  N: 'newton', J: 'joule', kJ: 'kilojoule', kcal: 'kilocalorie', Pa: 'pascal', kPa: 'kilopascal', MPa: 'megapascal', mmol: 'millimole', mol: 'mole', bpm: 'beats per minute', mph: 'miles per hour',
};
const SAME_PLURAL = new Set(['hertz', 'kilohertz', 'megahertz', 'gigahertz', 'beats per minute', 'miles per hour']);
const PER: Record<string, string> = { s: 'second', sec: 'second', min: 'minute', h: 'hour', hr: 'hour', day: 'day', kg: 'kilogram', L: 'liter', dL: 'deciliter', ml: 'milliliter', mL: 'milliliter', m2: 'square meter', 'm²': 'square meter', m3: 'cubic meter', 'm³': 'cubic meter' };
const GREEK: Record<string, string> = { 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'Γ': 'gamma', 'δ': 'delta', 'Δ': 'delta', 'ε': 'epsilon', 'ϵ': 'epsilon', 'ζ': 'zeta', 'η': 'eta', 'θ': 'theta', 'Θ': 'theta', 'κ': 'kappa', 'λ': 'lambda', 'Λ': 'lambda', 'μ': 'mu', 'µ': 'mu', 'ν': 'nu', 'ξ': 'xi', 'π': 'pi', 'Π': 'pi', 'ρ': 'rho', 'σ': 'sigma', 'Σ': 'sigma', 'τ': 'tau', 'φ': 'phi', 'ϕ': 'phi', 'Φ': 'phi', 'χ': 'chi', 'ψ': 'psi', 'Ψ': 'psi', 'ω': 'omega', 'Ω': 'omega' };
const SIGNS: Record<string, string> = { '=': 'equals', '≠': 'is not equal to', '≈': 'is about', '≤': 'is at most', '≥': 'is at least', '<': 'is less than', '>': 'is greater than', '×': 'times', '÷': 'divided by', '±': 'plus or minus', '+': 'plus', '→': 'to', '⇒': 'means', '∞': 'infinity', '√': 'the square root of', '∑': 'the sum of', '∫': 'the integral of', '∂': 'partial', '∈': 'in', '&': 'and', '@': 'at', '%': 'percent', '‰': 'per thousand', '§': 'section', '©': 'copyright', '™': '', '®': '', '~': 'about', '#': 'number' };
const SHORT: [RegExp, string][] = [
  [/\be\.\s?g\.,?/gi, 'for example,'], [/\bi\.\s?e\.,?/gi, 'that is,'], [/\betc\.(?=\s+[a-z(]|\s*[,;)])/g, 'et cetera'], [/\betc\./g, 'et cetera.'], [/\bet al\./g, 'and others'], [/\bvs\.?(?=\s)/g, 'versus'], [/\bcf\.(?=\s)/g, 'compare'], [/\bw\.r\.t\.?/g, 'with respect to'],
  [/\bFigs?\.(?=\s*\d)/g, 'Figure'], [/\bfigs?\.(?=\s*\d)/g, 'figure'], [/\bEqs?\.(?=\s*[\d(])/g, 'Equation'], [/\bSec\.(?=\s*\d)/g, 'Section'], [/\bCh\.(?=\s*\d)/g, 'Chapter'], [/\bNo\.(?=\s*\d)/g, 'Number'], [/\bVol\.(?=\s*\d)/g, 'Volume'], [/\bpp?\.(?=\s*\d)/g, 'page'], [/\bapprox\./g, 'approximately'],
  [/\bDr\.(?=\s)/g, 'Doctor'], [/\bMr\.(?=\s)/g, 'Mister'], [/\bMrs\.(?=\s)/g, 'Missus'], [/\bMs\.(?=\s)/g, 'Miz'], [/\bProf\.(?=\s)/g, 'Professor'], [/\bSt\.(?=\s[A-Z])/g, 'Saint'], [/\bJr\.(?=[\s,])/g, 'Junior'],
];
const MONEY: Record<string, [string, string]> = { $: ['dollar', 'cent'], '£': ['pound', 'penny'], '€': ['euro', 'cent'] };
const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10, XI: 11, XII: 12, XIII: 13, XIV: 14, XV: 15, XVI: 16, XVII: 17, XVIII: 18, XIX: 19, XX: 20 };

const plural = (unit: string, n: string) => n === '1' || SAME_PLURAL.has(unit) ? unit : unit === 'foot' ? 'feet' : `${unit}s`;

/** Rewrites symbols, short forms, units and references so they are said the way a person would. */
export function speakable(raw: string): string {
  let t = raw.normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '').replace(/[‘’ʼ`´]/g, "'").replace(/[„‟«»]/g, '"').replace(/[‐‑]/g, '-');
  t = t.replace(/\bhttps?:\/\/(?:www\.)?([\w-]+(?:\.[\w-]+)+)\S*/gi, (_, d: string) => ` ${d.replaceAll('.', ' dot ')} `).replace(/\bwww\.([\w-]+(?:\.[\w-]+)+)\S*/gi, (_, d: string) => ` ${d.replaceAll('.', ' dot ')} `);
  // Reference numbers such as [12] or [3, 5–7] interrupt a sentence without telling the listener anything.
  t = t.replace(/\s?\[\d+(?:\s?[,–-]\s?\d+)*\]/g, '');
  t = t.replace(/^[\s•●▪■◦‣∙·*○➢➤✓✔-]+(?=\S)/u, '').replace(/\s[•●▪■◦‣∙➢➤✓✔]\s/gu, ', ').replace(/(?:\s?\.){4,}/g, ', ').replace(/\.\s?\.\s?\./g, '…').replace(/_{2,}/g, ' ');
  for (const [from, to] of SHORT) t = t.replace(from, to);
  t = t.replace(/\b(Chapter|Part|Section|Volume|Type|Phase|Stage|Class|Appendix|Table|Unit|Act|Book|World War)\s([IVX]+)\b/gi, (all, word: string, n: string) => ROMAN[n] ? `${word} ${ROMAN[n]}` : all);
  t = t.replace(/([$£€])\s?(\d[\d,]*)(?:\.(\d+))?(?:\s?(thousand|million|billion|trillion|k|K|M|bn|B)\b)?/g, (_, sign: string, whole: string, cents: string | undefined, scale: string | undefined) => {
    const [one, small] = MONEY[sign], n = whole.replaceAll(',', '');
    const big = scale && ({ k: 'thousand', K: 'thousand', M: 'million', bn: 'billion', B: 'billion' }[scale] ?? scale);
    if (big) return `${numberWords(n)}${cents ? ` point ${[...cents].map(c => ONES[+c]).join(' ')}` : ''} ${big} ${one}s`;
    if (cents && cents.length !== 2) return `${n}.${cents} ${one}s`;
    const more = cents && +cents ? ` and ${numberWords(cents)} ${+cents === 1 ? small : small === 'penny' ? 'pence' : `${small}s`}` : '';
    return `${numberWords(n)} ${+n === 1 ? one : `${one}s`}${more}`;
  });
  t = t.replace(/\b(\d{1,2}):(\d\d)(?::\d\d)?(?:\s?([ap])\.?m\b\.?)?/gi, (_, hour: string, min: string, half?: string) => `${+hour} ${min === '00' ? (half ? '' : "o'clock") : min[0] === '0' ? `oh ${+min}` : +min}${half ? ` ${half.toUpperCase()}M` : ''}`);
  t = t.replace(/(\d)\s?°\s?([CF])\b/g, (_, n: string, c: string) => `${n} degrees ${c === 'C' ? 'Celsius' : 'Fahrenheit'}`).replace(/(\d)\s?°/g, '$1 degrees');
  t = t.replace(/(\d)\s?[–—]\s?(\d)/g, '$1 to $2').replace(/(^|[\s(])(\d+)-(\d+)(?=[\s,.;)%]|$)/g, '$1$2 to $3');
  t = t.replace(/(\d(?:[\d,]*\.?\d+)?)\s?([A-Za-zµμ]+)(?:\/([A-Za-z]+[23²³]?))?(?![\w²³])/g, (all, n: string, unit: string, per?: string) => {
    if (!Object.hasOwn(UNITS, unit) || (per && !Object.hasOwn(PER, per))) return all;
    return `${n} ${plural(UNITS[unit], n)}${per ? ` per ${PER[per]}` : ''}`;
  });
  t = t.replace(/(\w)²/g, '$1 squared').replace(/(\w)³/g, '$1 cubed');
  t = t.replace(/[α-ωΑ-Ωµϕϵ]/g, c => GREEK[c] ? ` ${GREEK[c]} ` : c);
  t = t.replace(/(^|\s)-(?=\s)/g, ' —').replace(/\s?[–—]+\s?/g, ' — ').replace(/(\w)\s?\/\s?(\w)/g, '$1 / $2');
  t = t.replace(/[=≠≈≤≥<>×÷±+→⇒∞√∑∫∂∈&@%‰§©™®~#]/g, c => ` ${SIGNS[c]} `);
  return t.replace(/\s+/g, ' ').replace(/\s+([,.;:!?)])/g, '$1').trim();
}

// ---- Words ----

const VERB_AFTER = new Set("to will would can could shall should may might must do does did don't doesn't didn't can't cannot couldn't won't wouldn't shouldn't i you we they let's please and-to".split(' '));
const NOUN_AFTER = new Set('the a an this that these those my your his her its our their of in for with no each every some any much per by from on at as under over between its first second new high low good main same such own'.split(' '));
const HAVE_BE = new Set("have has had having was were is are be been being i've we've they've you've isn't wasn't hadn't".split(' '));
const SPELLED = new Set('IT US WHO AI UK EU UN ID TV PC OS IP AC DC IV PM CT MRI OR'.split(' '));

interface Token { text: string; before: string; after: string; space: boolean; tag: string | null }

export class Phonemizer {
  constructor(private data: VoiceData) {}

  /** Phonemes for one sentence. */
  say(raw: string): string {
    const text = speakable(raw);
    const letters = text.replace(/[^\p{L}]/gu, '');
    const shouted = letters.length > 6 && letters === letters.toUpperCase();
    const tokens = this.tokens(shouted ? text.toLowerCase() : text);
    this.tag(tokens);
    // Right to left: "the" and "to" depend on the sound that follows them.
    let ctx: Ctx = { vowel: null, to: false };
    const out: string[] = [];
    for (let i = tokens.length - 1; i >= 0; i--) {
      const t = tokens[i];
      if ([...t.after].some(c => PAUSES.has(c))) ctx = { vowel: null, to: false };
      const ps = t.text ? this.word(t.text, t.tag, ctx) : '';
      for (const c of ps) { if (VOWELS.has(c)) { ctx = { vowel: true, to: false }; break; } if (CONSONANTS.has(c)) { ctx = { vowel: false, to: false }; break; } }
      ctx.to = /^to$/i.test(t.text);
      out.unshift(t.before + ps + t.after + (t.space ? ' ' : ''));
    }
    return out.join('').replaceAll('ɾ', 'T').replaceAll('ʔ', 't').replace(/\s+/g, ' ').replace(/([,;:—]\s*){2,}/g, m => `${m.trim()[0]} `).trim();
  }

  private tokens(text: string): Token[] {
    const list: Token[] = [];
    for (const piece of text.split(' ')) {
      const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(piece)!;
      let [, before, core, after] = m;
      if (/^[-−]$/.test(before.slice(-1)) && /^\d/.test(core)) { core = `-${core}`; before = before.slice(0, -1); }
      if (after.startsWith("'") && /s$/i.test(core)) after = after.slice(1);
      // The last full stop of U.S. or Ph.D. is part of the word unless the sentence ends there.
      if (after.startsWith('.') && /^(?:\p{L}{1,2}\.)+\p{L}{1,2}$/u.test(core)) after = after.slice(1);
      list.push({ text: core, before: marks(before, true), after: marks(after, false), space: true, tag: null });
    }
    const last = list.at(-1);
    if (last) { last.space = false; if (!last.after && /\.\p{L}{1,2}$/u.test(last.text)) last.after = '.'; }
    return list;
  }

  /** Enough grammar for words said differently as a noun, verb or past form: record, use, live, read. */
  private tag(tokens: Token[]) {
    const past = tokens.some(t => /^(yesterday|ago)$/i.test(t.text)) || /\blast (night|week|month|year)\b/i.test(tokens.map(t => t.text).join(' '));
    tokens.forEach((t, i) => {
      const w = t.text.toLowerCase();
      const prev = i && !tokens[i - 1].after ? tokens[i - 1].text.toLowerCase() : '';
      const before = i > 1 && !tokens[i - 2].after ? tokens[i - 2].text.toLowerCase() : '';
      const next = !t.after ? tokens[i + 1]?.text.toLowerCase() ?? '' : '';
      if (w === 'a') { t.tag = t.text === 'A' && i > 0 && !/[.!?:]/.test(tokens[i - 1].after) ? 'NN' : 'DT'; return; }
      if (w === 'used') { t.tag = next === 'to' && !HAVE_BE.has(prev) && !/ly$/.test(prev) ? 'VBD' : 'VBN'; return; }
      if (w === 'read') { t.tag = past || HAVE_BE.has(prev) || (/ly$|^(already|not|never|just|ever)$/.test(prev) && HAVE_BE.has(before)) ? 'VBN' : null; return; }
      const e = this.data.gold[w];
      if (typeof e !== 'object') return;
      if (VERB_AFTER.has(prev) || (/^(not|also|then|always|often|never|only|better|further|\w+ly)$/.test(prev) && VERB_AFTER.has(before))) t.tag = 'VERB';
      else if (NOUN_AFTER.has(prev) || next === 'of') t.tag = 'NOUN';
      // Before a pause or at the end most of these are things ("in the record.", "daily use,").
      else if (!next && prev) t.tag = 'NOUN';
      else if (/^(the|a|an|this|these|those|its|their|our|your|his|her|them|it|us|him|me)$/.test(next) && prev) t.tag = 'VERB';
    });
  }

  private known(w: string): boolean {
    if (Object.hasOwn(this.data.gold, w) || Object.hasOwn(this.data.silver, w)) return true;
    const low = w.toLowerCase();
    if (w === low) return false;
    // The lists hold one spelling; "Heart" and "heart" are the same word.
    return w.slice(1) === low.slice(1) ? Object.hasOwn(this.data.gold, low) || Object.hasOwn(this.data.silver, low) : false;
  }

  private entry(w: string): Entry | undefined {
    const get = (k: string): Entry | undefined => Object.hasOwn(this.data.gold, k) ? this.data.gold[k] : Object.hasOwn(this.data.silver, k) ? this.data.silver[k] : undefined;
    const low = w.toLowerCase();
    return get(w) ?? (w.slice(1) === low.slice(1) ? get(low) ?? get(low[0].toUpperCase() + low.slice(1)) : undefined);
  }

  private lookup(w: string, tag: string | null, stress: number | null, ctx: Ctx): string | null {
    const e = this.entry(w);
    if (e === undefined) return null;
    let ps: string | null;
    if (typeof e === 'string') ps = e;
    else ps = (ctx.vowel === null && 'None' in e ? e.None : tag && tag in e ? e[tag] : tag === 'VBD' || tag === 'VBN' ? e.VERB : null) ?? e.DEFAULT;
    return ps === null ? null : applyStress(ps, stress);
  }

  /** Letter by letter, with the stress on the last: P D F, D N A. */
  private spell(w: string): string {
    const ps = [...w].filter(c => /[a-z]/i.test(c)).map(c => this.data.gold[c.toUpperCase()]).filter((p): p is string => typeof p === 'string').join('');
    const flat = applyStress(ps, 0), at = flat.lastIndexOf(SECONDARY);
    return at < 0 ? flat : flat.slice(0, at) + PRIMARY + flat.slice(at + 1);
  }

  private ending(w: string, tag: string | null, stress: number | null, ctx: Ctx): string | null {
    const verb = /(d|ing)$/.test(w) ? 'VERB' : tag;
    const stem = (s: string, st = stress) => this.known(s) ? this.lookup(s, verb, st, { vowel: ctx.vowel ?? false, to: false }) : null;
    if (w.length > 2 && w.endsWith('s')) {
      const base = (!w.endsWith('ss') ? stem(w.slice(0, -1)) : null)
        ?? (w.endsWith("'s") || (w.length > 4 && w.endsWith('es') && !w.endsWith('ies')) ? stem(w.slice(0, -2)) : null)
        ?? (w.length > 4 && w.endsWith('ies') ? stem(`${w.slice(0, -3)}y`) : null);
      if (base) return withS(base);
    }
    if (w.length > 3 && w.endsWith('d')) {
      const base = (!w.endsWith('dd') ? stem(w.slice(0, -1)) : null) ?? (w.length > 4 && w.endsWith('ed') && !w.endsWith('eed') ? stem(w.slice(0, -2)) : null)
        ?? (w.length > 4 && w.endsWith('ied') ? stem(`${w.slice(0, -3)}y`) : null) ?? (/([bdgklmnprt])\1ed$/.test(w) ? stem(w.slice(0, -3)) : null);
      if (base) {
        const last = base.at(-1)!;
        if ('pkfθʃsʧ'.includes(last)) return `${base}t`;
        if (last === 'd') return `${base}ᵻd`;
        if (last !== 't') return `${base}d`;
        return FLAP_AFTER.has(base.at(-2)!) ? `${base.slice(0, -1)}ɾᵻd` : `${base}ᵻd`;
      }
    }
    if (w.length > 4 && w.endsWith('ing')) {
      const base = (w.length > 5 ? stem(w.slice(0, -3), stress ?? 0.5) : null) ?? stem(`${w.slice(0, -3)}e`, stress ?? 0.5) ?? (/([bcdgklmnprstvxz])\1ing$|cking$/.test(w) ? stem(w.slice(0, -4), stress ?? 0.5) : null);
      if (base) return base.at(-1) === 't' && FLAP_AFTER.has(base.at(-2)!) ? `${base.slice(0, -1)}ɾɪŋ` : `${base}ɪŋ`;
    }
    return null;
  }

  private special(w: string, tag: string | null, ctx: Ctx): string | null {
    switch (w === w.toUpperCase() && w.length > 1 ? w : w.toLowerCase()) {
      case 'a': return tag === 'NN' ? 'ˈA' : 'ɐ';
      case 'an': return 'ɐn';
      case 'am': return ctx.vowel === null ? 'æm' : 'ɐm';
      case 'i': return w === 'I' ? 'ˌI' : null;
      case 'the': return ctx.vowel === true ? 'ði' : 'ðə';
      case 'to': return ctx.vowel === null ? 'tu' : ctx.vowel ? 'tʊ' : 'tə';
      case 'in': return ctx.vowel === null ? 'ˈɪn' : 'ɪn';
      default: return null;
    }
  }

  /** One word from the lists, or null if they do not have it. */
  private listed(w: string, tag: string | null, ctx: Ctx): string | null {
    const special = this.special(w, tag, ctx);
    if (special) return special;
    const upper = w.length > 1 && w === w.toUpperCase() && /^[A-Z]+$/.test(w);
    if (upper) {
      if (SPELLED.has(w) || !(Object.hasOwn(this.data.gold, w) || Object.hasOwn(this.data.gold, w.toLowerCase()))) return this.spell(w);
      return this.lookup(Object.hasOwn(this.data.gold, w) ? w : w.toLowerCase(), tag, 2, ctx);
    }
    // Dotted initials: U.S., e.g. a middle name, Ph.D.
    if (/^(?:[A-Za-z]{1,2}\.)+[A-Za-z]{0,2}$/.test(w)) return this.spell(w);
    if (/^[A-Za-z]$/.test(w)) return this.spell(w);
    const stress = w === w.toLowerCase() ? null : 0.5;
    return (this.known(w) ? this.lookup(w, tag, stress, ctx) : null) ?? this.ending(this.known(w.toLowerCase()) ? w.toLowerCase() : w, tag, stress, ctx) ?? (w !== w.toLowerCase() ? this.ending(w.toLowerCase(), tag, stress, ctx) : null);
  }

  private word(raw: string, tag: string | null, ctx: Ctx): string {
    const w = raw.normalize('NFD').replace(/\p{M}/gu, '').replace(/[øØ]/g, 'o').replace(/ß/g, 'ss').replace(/[æÆ]/g, 'ae').replace(/[œŒ]/g, 'oe');
    const whole = this.listed(w, tag, ctx);
    if (whole) return whole;
    const number = this.number(w);
    if (number) return number;
    // Compound and mixed forms: well-known, COVID-19, JavaScript, H2O, mp3.
    const parts = w.match(/\d[\d,]*(?:\.\d+)*(?:st|nd|rd|th|s)?(?![a-z])|[A-Z]+(?![a-z])|[A-Z]?[a-z]+(?:'[a-z]+)?|\d+/g) ?? [];
    if (!parts.length) return '';
    if (parts.length === 1) return this.unknown(parts[0]);
    // "OpenAI" and "McDonald" are first tried as the small network would read them only if no part is a word.
    const said = parts.map(p => ({ p, ps: this.listed(p, null, { vowel: false, to: false }) ?? this.number(p) ?? this.unknown(p) })).filter(x => x.ps);
    const kinds = new Set(parts.map(p => /\d/.test(p)));
    if (kinds.size > 1 || w.includes('/')) return said.map(x => x.ps).join(' ');
    // One main stress for the compound, as in speech.
    const weight = (s: string) => [...s].reduce((n, c) => n + (DIPHTHONGS.has(c) ? 2 : 1), 0);
    const stressed = said.filter(x => x.ps.includes(PRIMARY));
    if (said.length === 2 && said[0].p.length === 1) said[1].ps = applyStress(said[1].ps, -0.5);
    else if (stressed.length > (said.length + 1) / 2) for (const x of [...said].sort((a, b) => weight(a.ps) - weight(b.ps)).slice(0, Math.floor(said.length / 2))) x.ps = applyStress(x.ps, -0.5);
    return said.map(x => x.ps).join('');
  }

  private number(w: string): string | null {
    const words = sayNumber(w);
    if (!words) return null;
    return words.split(' ').map(x => x === 'oh' ? 'ˌO' : this.lookup(x, null, x === 'point' ? -2 : null, { vowel: false, to: false }) ?? this.ending(x, null, null, { vowel: false, to: false }) ?? '').filter(Boolean).join(' ');
  }

  private guessed = new Map<string, string>();
  /** A word no list has: names, new terms, slips. */
  private unknown(w: string): string {
    if (!/[a-z]/i.test(w)) return '';
    let ps = this.guessed.get(w);
    if (ps === undefined) {
      const plain = w.replace(/[^A-Za-z']/g, '');
      ps = !/[aeiouy]/i.test(plain) ? this.spell(plain) : this.data.net?.read(plain) || this.spell(plain);
      this.guessed.set(w, ps);
    }
    return ps;
  }
}

const withS = (stem: string) => 'ptkfθ'.includes(stem.at(-1)!) ? `${stem}s` : 'szʃʒʧʤ'.includes(stem.at(-1)!) ? `${stem}ᵻz` : `${stem}z`;

/** The pause marks and quotes the voice understands, out of whatever stands around a word. */
function marks(s: string, opening: boolean): string {
  let out = '';
  for (const c of s) {
    if (PAUSES.has(c) || c === '(' || c === ')') out += c;
    else if (c === '[' || c === '{') out += '(';
    else if (c === ']' || c === '}') out += ')';
    else if (c === '"' || c === '“' || c === '”') out += opening ? '“' : '”';
  }
  return out;
}

// ---- The small network for words no list has ----

const GRAPHEMES = "____AIOWYbdfhijklmnpstuvwz'-.BCDEFGHJKLMNPQRSTUVXZacegoqrxy";
const PHONEMES = '____AIOWYbdfhijklmnpstuvwzæðŋɑɔəɛɜɡɪɹɾʃʊʌʒʔʤʧˈˌθᵊᵻ';
const D = 128, FF = 1024;

/** One encoder and one decoder layer (a tiny BART), run directly: a word takes a few milliseconds. */
export class Fallback {
  private t: Record<string, Float32Array> = {};

  /** The file is a small index followed by all numbers as 16-bit floats. */
  constructor(file: ArrayBuffer) {
    const view = new DataView(file), n = view.getUint32(0, true);
    const index = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, n))) as [string, number, number][];
    const half = new Uint16Array(file.slice(4 + n));
    for (const [name, start, length] of index) {
      const out = new Float32Array(length);
      for (let i = 0; i < length; i++) {
        const h = half[start + i], sign = h & 0x8000 ? -1 : 1, exp = (h >> 10) & 31, frac = h & 1023;
        out[i] = sign * (exp ? 2 ** (exp - 15) * (1 + frac / 1024) : 2 ** -14 * (frac / 1024));
      }
      this.t[name] = out;
    }
  }

  private linear(x: Float32Array, name: string, inSize: number, outSize: number): Float32Array {
    const w = this.t[`${name}.weight`], b = this.t[`${name}.bias`], rows = x.length / inSize, y = new Float32Array(rows * outSize);
    for (let r = 0; r < rows; r++) for (let o = 0; o < outSize; o++) {
      let s = b[o];
      for (let i = 0, k = o * inSize, j = r * inSize; i < inSize; i++) s += w[k + i] * x[j + i];
      y[r * outSize + o] = s;
    }
    return y;
  }

  private norm(x: Float32Array, name: string): Float32Array {
    const w = this.t[`${name}.weight`], b = this.t[`${name}.bias`], y = new Float32Array(x.length);
    for (let r = 0; r < x.length; r += D) {
      let mean = 0, v = 0;
      for (let i = 0; i < D; i++) mean += x[r + i] / D;
      for (let i = 0; i < D; i++) v += (x[r + i] - mean) ** 2 / D;
      const s = 1 / Math.sqrt(v + 1e-5);
      for (let i = 0; i < D; i++) y[r + i] = (x[r + i] - mean) * s * w[i] + b[i];
    }
    return y;
  }

  private attend(q: Float32Array, kv: Float32Array, name: string, causal: boolean): Float32Array {
    const Q = this.linear(q, `${name}.q_proj`, D, D), K = this.linear(kv, `${name}.k_proj`, D, D), V = this.linear(kv, `${name}.v_proj`, D, D);
    const n = Q.length / D, m = K.length / D, y = new Float32Array(n * D);
    for (let a = 0; a < n; a++) {
      const last = causal ? a + 1 : m, score = new Float32Array(last);
      let max = -Infinity, sum = 0;
      for (let b = 0; b < last; b++) { let s = 0; for (let i = 0; i < D; i++) s += Q[a * D + i] * K[b * D + i]; score[b] = s / Math.sqrt(D); max = Math.max(max, score[b]); }
      for (let b = 0; b < last; b++) sum += score[b] = Math.exp(score[b] - max);
      for (let b = 0; b < last; b++) for (let i = 0; i < D; i++) y[a * D + i] += score[b] / sum * V[b * D + i];
    }
    return this.linear(y, `${name}.out_proj`, D, D);
  }

  private embed(ids: number[], side: string): Float32Array {
    const x = new Float32Array(ids.length * D), e = this.t['model.shared.weight'], p = this.t[`model.${side}.embed_positions.weight`];
    ids.forEach((id, r) => { for (let i = 0; i < D; i++) x[r * D + i] = e[id * D + i] + p[(r + 2) * D + i]; });
    return this.norm(x, `model.${side}.layernorm_embedding`);
  }

  private add(a: Float32Array, b: Float32Array, name: string) { return this.norm(a.map((v, i) => v + b[i]), name); }

  private feed(x: Float32Array, name: string): Float32Array {
    const y = this.linear(x, `${name}.fc1`, D, FF);
    for (let i = 0; i < y.length; i++) y[i] = gelu(y[i]);
    return this.linear(y, `${name}.fc2`, FF, D);
  }

  read(word: string): string {
    const ids = [1, ...[...word.slice(0, 60)].map(c => { const i = GRAPHEMES.indexOf(c); return i > 3 ? i : 3; }), 2];
    const E = 'model.encoder.layers.0', L = 'model.decoder.layers.0';
    let enc = this.embed(ids, 'encoder');
    enc = this.add(enc, this.attend(enc, enc, `${E}.self_attn`, false), `${E}.self_attn_layer_norm`);
    enc = this.add(enc, this.feed(enc, E), `${E}.final_layer_norm`);
    const out = [1], shared = this.t['model.shared.weight'], bias = this.t.final_logits_bias;
    while (out.length < 62) {
      let x = this.embed(out, 'decoder');
      x = this.add(x, this.attend(x, x, `${L}.self_attn`, true), `${L}.self_attn_layer_norm`);
      x = this.add(x, this.attend(x, enc, `${L}.encoder_attn`, false), `${L}.encoder_attn_layer_norm`);
      x = this.add(x, this.feed(x, L), `${L}.final_layer_norm`);
      let best = 2, top = -Infinity;
      for (let id = 0; id < 63; id++) {
        let s = bias[id];
        for (let i = 0, r = x.length - D; i < D; i++) s += x[r + i] * shared[id * D + i];
        if (s > top) { top = s; best = id; }
      }
      if (best === 2) break;
      out.push(best);
    }
    return out.filter(i => i > 3).map(i => PHONEMES[i] ?? '').join('');
  }
}

function gelu(x: number): number {
  // Exact gelu through a close approximation of erf.
  const z = Math.abs(x) / Math.SQRT2, t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x * 0.5 * (1 + (x < 0 ? -erf : erf));
}
