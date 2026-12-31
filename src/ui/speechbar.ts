// Read aloud on screen: the bar with play, sentence, voice and speed controls, the one-time download
// of the natural voice, and its rows in Settings.

import { getSettings, onSettings, saveSettings } from '../core/settings';
import type { PageRef } from '../core/model';
import { askNaturalState, cancelNaturalDownload, downloadNatural, NATURAL_VOICES, naturalState, onNaturalState, removeNatural } from '../speech/natural';
import type { Spoken } from '../speech/pagetext';
import { Reader, windowsVoices, type Passage, type ReadPhase, type ReadSource } from '../speech/reader';
import { confirmDialog, openDialog } from './dialogs';
import { clear, h, icon, toast } from './dom';

const SPEEDS = [0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const mb = (n: number) => `${Math.round(n / 1048576)} MB`;
const isNatural = (id: string) => NATURAL_VOICES.some(v => v.id === id);

interface Hooks {
  /** Reading started, paused or stopped, so buttons can follow. */
  changed(): void;
  passage(now: Passage | null, before: Passage | null, jumped: boolean): void;
  pageNumber(p: PageRef): number;
}

export class SpeechBar {
  private before: Passage | null = null;
  private jumped = true;
  /** Reading waits for the voice to finish downloading. Cleared when that reading is no longer wanted. */
  private afterDownload: (() => void) | null = null;
  readonly reader: Reader;

  private play = h('button', { class: 'icon-btn small', 'data-act': 'pause', onclick: () => this.reader.toggle() });
  private back = h('button', { class: 'icon-btn small', title: 'Sentence before', 'aria-label': 'Sentence before', onclick: () => this.step(-1) }, icon('sentenceBack', 14));
  private next = h('button', { class: 'icon-btn small', title: 'Next sentence', 'aria-label': 'Next sentence', onclick: () => this.step(1) }, icon('sentenceNext', 14));
  private text = h('span', { class: 'speech-text' });
  private voice = h('select', { 'aria-label': 'Voice', title: 'Voice' });
  private speed = speedSelect();
  private stopBtn = h('button', { class: 'btn small', 'data-act': 'stop', title: 'Stop reading (Escape)', onclick: () => { if (this.reader.on) this.stop(); else cancelNaturalDownload(); } }, 'Stop');
  readonly el = h('div', { class: 'status-pill speech-bar', role: 'group', 'aria-label': 'Read aloud', hidden: true },
    this.back, this.play, this.next, this.text, this.voice, this.speed, this.stopBtn);

  constructor(private hooks: Hooks) {
    this.reader = new Reader({
      phase: p => this.draw(p),
      passage: p => {
        const { before, jumped } = this;
        this.before = p; this.jumped = false;
        if (p) this.draw(this.reader.phase);
        this.hooks.passage(p, before, jumped);
      },
      settings: () => ({ voice: getSettings().readVoice, speed: getSettings().readSpeed }),
      problem: (kind, detail) => {
        if (kind === 'no-text') toast('There is no text to read here. If these pages are scans, run OCR first.', 'info', 6000);
        else if (kind === 'no-voice') {
          const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(detail) ?? detail;
          toast(`This part is in ${name}, and Windows has no ${name} voice yet. Add one in Windows Settings, Time & language, Speech, then open Meletiq PDF again.`, 'info', 10000);
        } else toast(`Reading stopped: ${detail}`, 'error');
      },
    });
    this.voice.addEventListener('change', () => { void this.choose(this.voice.value); });
    onNaturalState(s => {
      if (s.downloading) { this.draw(this.reader.phase); return; }
      const go = this.afterDownload;
      this.afterDownload = null;
      if (s.installed) { if (go) go(); }
      else if (s.error && s.error !== 'cancelled' && go) toast(`The natural voice could not be downloaded. ${s.error}`, 'error');
      this.fillVoices();
      this.draw(this.reader.phase);
    });
    // Speed and voice can also be changed in Settings while something is being read.
    let was = `${getSettings().readVoice} ${getSettings().readSpeed}`;
    onSettings(s => {
      const now = `${s.readVoice} ${s.readSpeed}`;
      if (now === was) return;
      was = now;
      this.speed.value = String(s.readSpeed);
      this.fillVoices();
      this.reader.restyle();
    });
    this.draw('off');
  }

  get on() { return this.reader.on; }

  /** Starts reading. The first time, the natural voice is offered; it downloads once. */
  async read(source: ReadSource, page: PageRef, from?: (list: Spoken[]) => number): Promise<void> {
    const start = () => { this.before = null; this.jumped = true; this.fillVoices(); return this.reader.start(source, page, from); };
    const n = naturalState();
    if (n.supported && !n.installed && isNatural(getSettings().readVoice)) {
      if (n.downloading) { this.afterDownload = () => void start(); return; }
      const answer = await this.offer();
      if (answer === 'download') { this.afterDownload = () => void start(); this.draw('off'); return; }
      if (answer !== 'windows') return;
    }
    await start();
  }

  stop() { this.afterDownload = null; this.reader.stop(); }

  private step(by: number) { this.jumped = true; this.reader.step(by); }

  private async offer(): Promise<'download' | 'windows' | null> {
    const answer = await openDialog<'download' | 'windows' | null>('A natural voice for reading aloud', h('div', null,
      h('p', null, `Meletiq PDF can read with a natural, human-sounding English voice. It needs one free download of ${mb(naturalState().total)}.`),
      h('p', { class: 'muted' }, 'After that it works without the internet, and nothing you read leaves this PC. You can remove it in Settings, Study tools.')),
    [{ label: 'Use a Windows voice', value: 'windows' }, { label: 'Download the voice', value: 'download', primary: true }], null);
    if (answer === 'download') downloadNatural();
    if (answer === 'windows') saveSettings({ readVoice: 'windows:' });
    return answer;
  }

  private async choose(id: string) {
    const n = naturalState();
    if (isNatural(id) && n.supported && !n.installed) {
      const answer = n.downloading ? 'download' : await this.offer();
      if (answer !== 'download') { this.fillVoices(); return; }
      // Reading goes on with the voice in use, and changes over once the new one is here.
    }
    saveSettings({ readVoice: id });
  }

  private fillVoices() { void fillVoiceSelect(this.voice); }

  private draw(phase: ReadPhase) {
    const n = naturalState(), loading = n.downloading, reading = phase !== 'off';
    const shown = reading || loading;
    if (this.el.hidden === shown) this.el.hidden = !shown;
    for (const b of [this.back, this.play, this.next, this.voice, this.speed]) b.hidden = !reading;
    const paused = phase === 'paused', label = paused ? 'Go on reading' : 'Pause';
    if (this.play.getAttribute('aria-label') !== label) { this.play.setAttribute('aria-label', label); this.play.title = label; clear(this.play); this.play.append(icon(paused ? 'play' : 'pause', 14)); }
    const page = this.reader.current ? this.hooks.pageNumber(this.reader.current.page) : 0;
    this.text.textContent = !reading ? `Getting the natural voice: ${mb(n.done)} of ${mb(n.total)}`
      : phase === 'preparing' ? 'Preparing…' : `${paused ? 'Paused' : 'Reading'}${page ? `, page ${page}` : ''}`;
    this.stopBtn.textContent = reading ? 'Stop' : 'Cancel';
    this.hooks.changed();
  }
}

function speedSelect(): HTMLSelectElement {
  const now = getSettings().readSpeed;
  const el = h('select', { 'aria-label': 'Reading speed', title: 'Reading speed' }, ...SPEEDS.map(s => h('option', { value: String(s), selected: s === now }, `${s}×`)));
  el.addEventListener('change', () => saveSettings({ readSpeed: +el.value }));
  return el;
}

/** Natural voices first, then what Windows has. */
async function fillVoiceSelect(el: HTMLSelectElement) {
  const own = await windowsVoices(), wanted = getSettings().readVoice, n = naturalState();
  clear(el);
  if (n.supported) el.append(h('optgroup', { label: n.installed ? 'Natural' : `Natural (${mb(n.total)} download)` }, ...NATURAL_VOICES.map(v => h('option', { value: v.id }, v.name))));
  el.append(h('optgroup', { label: 'Windows' }, h('option', { value: 'windows:' }, 'Automatic'),
    ...own.map(v => h('option', { value: `windows:${v.name}` }, v.name.replace(/^Microsoft /, '').replace(/ - .*$/, '')))));
  el.value = wanted;
  if (el.selectedIndex < 0) el.value = 'windows:';
}

/** Voice, speed and the downloaded files, for Settings. */
export function readAloudSettings(row: (label: string, about: string, control: HTMLElement) => HTMLElement): HTMLElement {
  const voice = h('select', { class: 'st-select', 'aria-label': 'Voice for Read aloud' });
  voice.addEventListener('change', () => saveSettings({ readVoice: voice.value }));
  const speed = speedSelect();
  speed.classList.add('st-select');
  const files = h('div', { class: 'row-gap' });
  const host = h('div', null, h('h3', { class: 'st-sub' }, 'Read aloud'),
    row('Voice', 'The natural voices speak English. Pages in other languages use a Windows voice for that language, if this PC has one.', voice),
    row('Speed', '', speed));
  const filesRow = row('Natural voice files', 'Downloaded once, then used without the internet. Nothing you read leaves this PC.', files);
  host.append(filesRow);
  let seen = false;
  const draw = () => {
    if (host.isConnected) seen = true; else if (seen) { off(); return; }
    const n = naturalState();
    filesRow.hidden = !n.supported;
    clear(files);
    if (n.downloading) files.append(h('span', { class: 'muted' }, `${mb(n.done)} of ${mb(n.total)}`), h('button', { class: 'btn small', onclick: cancelNaturalDownload }, 'Cancel'));
    else if (n.installed) files.append(h('span', { class: 'muted' }, `On this PC, ${mb(n.total)}`), h('button', { class: 'btn small', onclick: async () => { if (await confirmDialog('Remove the natural voice?', `This frees ${mb(n.total)}. Read aloud can download it again.`, 'Remove', true)) removeNatural(); } }, 'Remove'));
    else files.append(h('button', { class: 'btn small', onclick: downloadNatural }, `Download (${mb(n.total)})`));
    if (n.error && n.error !== 'cancelled') files.append(h('span', { class: 'muted' }, n.error));
  };
  const off = onNaturalState(s => { draw(); if (!s.downloading) void fillVoiceSelect(voice); });
  draw();
  void fillVoiceSelect(voice);
  askNaturalState();
  return host;
}
