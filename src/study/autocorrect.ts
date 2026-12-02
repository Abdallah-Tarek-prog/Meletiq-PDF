// Corrects common typing slips as you type in text boxes, callouts, comments and Markdown notes:
// well-known misspellings ("teh" → "the"), missing apostrophes ("dont" → "don't"), a lone "i",
// two capitals at the start of a word ("THe"), and a capital letter at the start of a sentence.
// Only English words are touched; Arabic and every other script are left exactly as typed.
// Backspace straight after a correction puts back what was typed, and that word is never
// corrected again. Settings → Typing and auto-correct turns any of it off.

import { Extension, InputRule } from '@tiptap/core';
import { getSettings } from '../core/settings';

const IGNORE_KEY = 'pdfy.autocorrectIgnore';

/** Misspelling → correct spelling, all lower case. Kept to slips that are never real words. */
const FIXES: Record<string, string> = Object.fromEntries(`
abbout about|abotu about|abscence absence|acadmic academic|accademic academic|accidently accidentally|accomodate accommodate|accomodation accommodation|acheive achieve|acheived achieved|acheivement achievement|acommodate accommodate|acknowlege acknowledge|acquaintence acquaintance|acros across|adress address|adn and|agian again|agred agreed|agressive aggressive|alot a lot|allready already|alltogether altogether|almsot almost|alomst almost|alwasy always|alwyas always|amatuer amateur|amung among|anual annual|anwser answer|apparant apparent|apparantly apparently|appearence appearance|arguement argument|arrangment arrangement|athiest atheist|attemp attempt|aswell as well|availible available|awsome awesome|basicly basically|becasue because|becuase because|beacuse because|becomeing becoming|begining beginning|beleive believe|beleived believed|belive believe|beneficary beneficiary|bizzare bizarre|buisness business|calender calendar|carribean Caribbean|catagory category|cemetary cemetery|changable changeable|cheif chief|collegue colleague|comming coming|commitee committee|comittee committee|completly completely|concious conscious|condem condemn|consciencious conscientious|consistant consistent|contraversy controversy|convinient convenient|copywrite copyright|corparate corporate|curiousity curiosity|definately definitely|definatly definitely|definitly definitely|desicion decision|desparate desperate|develeoped developed|developement development|diffrent different|dilema dilemma|disapear disappear|disapoint disappoint|dissapear disappear|dissapoint disappoint|doign doing|ecstacy ecstasy|embarass embarrass|embarassed embarrassed|enviroment environment|equiped equipped|equivelant equivalent|esle else|especialy especially|exagerate exaggerate|excercise exercise|exellent excellent|existance existence|experiance experience|explaination explanation|familar familiar|fianlly finally|finaly finally|firey fiery|florescent fluorescent|foriegn foreign|foward forward|freind friend|freinds friends|fullfil fulfil|futher further|garantee guarantee|goverment government|govenment government|gaurd guard|grammer grammar|greatful grateful|guage gauge|happend happened|harrass harass|heigth height|heirarchy hierarchy|hieght height|humourous humorous|hygene hygiene|hypocracy hypocrisy|ignorence ignorance|imediately immediately|immediatly immediately|incidently incidentally|independant independent|indispensible indispensable|infomation information|inteligence intelligence|intresting interesting|interupt interrupt|irrelevent irrelevant|jewelery jewellery|knowlege knowledge|labratory laboratory|lenght length|liason liaison|libary library|lisence licence|lightening lightning|maintainance maintenance|maintenence maintenance|managment management|millenium millennium|miniscule minuscule|mischevious mischievous|misspel misspell|mispell misspell|morgage mortgage|neccessary necessary|necesary necessary|neice niece|nieghbor neighbour|noticable noticeable|ocasion occasion|occassion occasion|occured occurred|occurence occurrence|occurance occurrence|ommision omission|oppurtunity opportunity|opportunty opportunity|orignal original|outragous outrageous|paralel parallel|parliment parliament|particulary particularly|pasttime pastime|peice piece|percieve perceive|perseverence perseverance|persistant persistent|personel personnel|playwrite playwright|posession possession|potatos potatoes|preceed precede|presance presence|privelege privilege|probaly probably|probabaly probably|proffesional professional|profesor professor|pronounciation pronunciation|publically publicly|realy really|reccomend recommend|recieve receive|recieved received|recomend recommend|refered referred|relevent relevant|religous religious|remeber remember|repitition repetition|resistence resistance|responsability responsibility|restaraunt restaurant|rythm rhythm|sacrilegous sacrilegious|saftey safety|scedule schedule|secratary secretary|seige siege|sentance sentence|seperate separate|seperately separately|sieze seize|similiar similar|sincerly sincerely|speach speech|strenght strength|succesful successful|successfull successful|sucessful successful|supercede supersede|suprise surprise|suprised surprised|tatoo tattoo|tendancy tendency|therefor therefore|threshhold threshold|thier their|tommorow tomorrow|tommorrow tomorrow|tomorow tomorrow|tounge tongue|truely truly|underate underrate|untill until|unusualy unusually|usefull useful|vaccuum vacuum|vegtable vegetable|vehical vehicle|visable visible|wether whether|wierd weird|wich which|withold withhold|writting writing|wiht with|whihc which|whcih which|teh the|hte the|tje the|th the|taht that|thta that|tihs this|thsi this|htis this|waht what|wnat want|wnats wants|yuo you|yoru your|youre you're|jsut just|nto not|ot to|fo of|ti it|si is|sned send|shoudl should|shoud should|woudl would|coudl could|cna can|becuz because|cuase cause|recieving receiving|beggining beginning|begginning beginning|commited committed|occuring occurring|refering referring|transfered transferred|truley truly|untill until|wroking working|wokring working|thnak thank|thnaks thanks|thanx thanks|knwo know|konw know|nkow know|abuot about|aobut about|whta what|wiull will|wil will|frmo from|form from|fomr from
dont don't|cant can't|wont won't|isnt isn't|arent aren't|wasnt wasn't|werent weren't|hasnt hasn't|havent haven't|hadnt hadn't|doesnt doesn't|didnt didn't|couldnt couldn't|shouldnt shouldn't|wouldnt wouldn't|mustnt mustn't|neednt needn't|im I'm|ive I've|youve you've|youll you'll|theyre they're|theyve they've|theyll they'll|weve we've|thats that's|whats what's|wheres where's|theres there's|whos who's|hes he's|shes she's|wouldve would've|couldve could've|shouldve should've|mightve might've
`.trim().split(/[|\n]/).map(pair => pair.trim().split(' ')).filter(p => p.length >= 2).map(([from, ...to]) => [from, to.join(' ')]));
// "form" and "th" are real or common words; correcting them would do more harm than good.
delete FIXES.form;
delete FIXES.th;
delete FIXES.lightening;
delete FIXES.therefor;

/** Short words after which a full stop does not end a sentence. */
const ABBREVIATIONS = new Set(['e.g', 'i.e', 'etc', 'vs', 'dr', 'mr', 'mrs', 'ms', 'prof', 'no', 'fig', 'figs', 'approx', 'cf', 'al', 'st', 'p', 'pp', 'vol', 'ch', 'sec', 'eq', 'eqs', 'ref', 'refs', 'jr', 'sr', 'inc', 'ltd', 'co', 'dept', 'est', 'min', 'max']);

/** Characters that finish a word and so trigger a correction. */
const BOUNDARY = /^[\s.,!?;:)\]}"”’]$/;
const WORD = /[A-Za-z][A-Za-z'’]*$/;

function ignored(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(IGNORE_KEY) ?? '[]') as string[]); } catch { return new Set(); }
}

/** Words put back with Backspace after a correction. They are never corrected again. */
export function ignoredWords(): string[] { return [...ignored()].sort(); }

export function ignoreWord(word: string) {
  const all = ignored();
  all.add(word.toLowerCase());
  try { localStorage.setItem(IGNORE_KEY, JSON.stringify([...all].slice(-500))); } catch { /* Storage may be off. */ }
}

export function clearIgnoredWords() {
  try { localStorage.removeItem(IGNORE_KEY); } catch { /* Storage may be off. */ }
}

/** Keeps the typed capitals: "Teh" → "The", "TEH" → "THE". */
function sameCase(typed: string, fixed: string): string {
  if (typed.length > 1 && typed === typed.toUpperCase()) return fixed.toUpperCase();
  if (typed[0] === typed[0].toUpperCase()) return fixed[0].toUpperCase() + fixed.slice(1);
  return fixed;
}

/** Whether the text before a word ends a sentence (or is the very start of the text or a line). */
function startsSentence(before: string): boolean {
  const t = before.replace(/[ \t ]+$/, '');
  if (!t || /\n$/.test(before) || /\n[ \t]*$/.test(before)) return true;
  if (!/[.!?]["”’)]?$/.test(t)) return false;
  // A space is needed after the full stop, and short abbreviations such as "e.g." do not count.
  if (t.length === before.length) return false;
  const last = /([A-Za-z.]+)\.["”’)]?$/.exec(t)?.[1]?.toLowerCase();
  return !(last && ABBREVIATIONS.has(last));
}

/**
 * The correction for the word just finished, or null to leave it alone. before is the text in
 * front of the word, used to tell whether it starts a sentence.
 */
export function correctWord(word: string, before: string, typed = ' '): string | null {
  const s = getSettings();
  if (!s.autocorrect || !/^[A-Za-z][A-Za-z'’]*$/.test(word)) return null;
  // A word joined to something before it, like part of an address, a file name or code, is left alone.
  if (/[A-Za-z0-9_@/\\.-]$/.test(before)) return null;
  // One or two letters followed by a full stop start a short form such as "i.e." or "e.g.".
  if (typed === '.' && word.length <= 2) return null;
  const lower = word.toLowerCase();
  if (ignored().has(lower)) return null;
  let out = word;
  const fix = FIXES[lower];
  if (fix && fix !== lower) out = sameCase(word, fix);
  else if (word === 'i') out = 'I';
  else if (/^i['’](m|ve|ll|d)$/.test(word)) out = `I${word.slice(1)}`;
  // THe → The, only for everyday words, so units and degrees such as GHz, MHz and BSc stay as typed.
  else if (/^[A-Z]{2}[a-z]+$/.test(word) && TWO_CAPS.has(lower)) out = word[0] + word.slice(1).toLowerCase();
  if (s.autoCapitalize && /^[a-z]/.test(out) && startsSentence(before)) out = out[0].toUpperCase() + out.slice(1);
  return out === word ? null : out;
}

/** Whether a correction fixed the spelling itself, rather than only capital letters. */
const isSpellingFix = (was: string) => !!FIXES[was.toLowerCase()];

/** Everyday words often typed with two capitals by holding Shift too long ("THe"). */
const TWO_CAPS = new Set(`the this that these those there their they them then than what when where which while who whom whose why
with without within have has had having and are was were will would could should shall might must may can not but for from
into onto upon over under about after before because between both each even every few just more most much many never now only
other our out own same since some such too very well also again all any here how its let one two three four five six seven
eight nine ten ours your yours you she his her hers him itself myself yourself today tomorrow yesterday please thanks
thank yes yet still first last next new old good great small large big long little make made take taken give given find found
know known think thought said says see seen come came went going gone get got use used work works world year years time times
day days people person way ways thing things hello dear chapter section figure table page note notes question answer example
however therefore although though unless until whether always often sometimes usually maybe perhaps really`.split(/\s+/));

/**
 * Corrects as you type in a text box or comment. Uses the browser's own editing so Ctrl+Z still
 * works, and Backspace right after a correction puts back what was typed.
 */
export function attachAutocorrect(el: HTMLTextAreaElement | HTMLInputElement) {
  let busy = false;
  let last: { start: number; caret: number; was: string; now: string; after: string } | null = null;
  el.addEventListener('beforeinput', e => {
    const ev = e as InputEvent;
    if (ev.inputType !== 'deleteContentBackward' || !last || busy) { if (!busy && ev.inputType !== 'deleteContentBackward') last = null; return; }
    if (el.selectionStart !== el.selectionEnd || el.selectionStart !== last.caret) { last = null; return; }
    ev.preventDefault();
    const undo = last;
    last = null;
    busy = true;
    try {
      el.setSelectionRange(undo.start, undo.caret);
      document.execCommand('insertText', false, undo.was + undo.after);
    } finally { busy = false; }
    // Only a spelling fix put back is remembered; capital letters are corrected again next time.
    if (isSpellingFix(undo.was)) ignoreWord(undo.was);
  });
  el.addEventListener('input', e => {
    if (busy) return;
    const ev = e as InputEvent;
    const typed = ev.inputType === 'insertLineBreak' ? '\n' : ev.inputType === 'insertText' ? ev.data ?? '' : '';
    if (!typed || !BOUNDARY.test(typed.slice(-1)) || el.selectionStart !== el.selectionEnd) return;
    const caret = el.selectionStart ?? 0;
    const end = caret - typed.length;
    const head = el.value.slice(0, end);
    const word = WORD.exec(head)?.[0];
    if (!word) return;
    const start = end - word.length;
    const fixed = correctWord(word, el.value.slice(0, start), typed);
    if (!fixed) return;
    busy = true;
    try {
      el.setSelectionRange(start, end);
      document.execCommand('insertText', false, fixed);
      const nowCaret = caret + fixed.length - word.length;
      el.setSelectionRange(nowCaret, nowCaret);
      last = { start, caret: nowCaret, was: word, now: fixed, after: typed };
    } finally { busy = false; }
  });
}

/** The same corrections in the formatted Markdown editor. Backspace right after one undoes it. */
export function autocorrectExtension() {
  return Extension.create({
    name: 'autocorrect',
    addKeyboardShortcuts() {
      return { Backspace: () => {
        const plugin = this.editor.state.plugins.find(p => p.spec.isInputRules);
        const undo = plugin?.getState(this.editor.state) as { transform?: { steps: { slice?: { content?: { textBetween(a: number,b: number): string; size: number } } }[] } } | undefined;
        if (undo?.transform) {
          const content = undo.transform.steps[0]?.slice?.content;
          const corrected = content?.textBetween(0, content.size).trim();
          // Tiptap restores the original input through its normal undoInputRule command.
          if (this.editor.commands.undoInputRule()) {
            const text = this.editor.state.doc.textBetween(0, this.editor.state.selection.from);
            const word = WORD.exec(text.trimEnd())?.[0]; if (word && corrected) ignoreWord(word);
            return true;
          }
        }
        return false;
      } };
    },
    addInputRules() {
      return [new InputRule({
        find: (text: string) => {
          const typed = text.slice(-1);
          if (!BOUNDARY.test(typed)) return null;
          const head = text.slice(0, -1);
          const word = WORD.exec(head)?.[0];
          if (!word) return null;
          const fixed = correctWord(word, head.slice(0, head.length - word.length), typed);
          if (!fixed) return null;
          return { index: text.length - word.length - 1, text: word + typed, data: { fixed, typed, word } };
        },
        handler: ({ state, range, match }) => {
          const data = match.data as { fixed: string; typed: string; word: string } | undefined;
          if (!data) return null;
          state.tr.insertText(data.fixed + data.typed, range.from, range.to);
        },
        undoable: true,
      })];
    },
  });
}
