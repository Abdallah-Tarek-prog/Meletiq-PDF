// The short silent films in Settings: what a setting does, off on the left and on on the right. Made by scripts/settings-clips.
// One plays at a time, while the pointer or the keyboard is on its setting, or after a click. Until then it is a picture.

import { h, icon } from './dom';

export type FilmName = 'smooth-zoom' | 'memory' | 'night' | 'graphics-card' | 'wheel-scrolls' | 'wheel-zooms';

const files = new Map<FilmName, Promise<string>>();
/** The whole file, kept while Settings is open, so it can start over without a gap. */
const fileOf = (name: FilmName) => {
  let file = files.get(name);
  if (!file) {
    file = fetch(`settings/${name}.webm`).then(async r => { if (!r.ok) throw new Error(`${name}: ${r.status}`); return URL.createObjectURL(await r.blob()); });
    file.catch(() => files.delete(name));
    files.set(name, file);
  }
  return file;
};

let stopPlaying: (() => void) | null = null;
/** Ends the film that is playing and lets go of the files. */
export function closeFilms() {
  stopPlaying?.();
  for (const file of files.values()) void file.then(URL.revokeObjectURL, () => {});
  files.clear();
}

export interface Film { el: HTMLElement; play(): void; stop(): void }

/** both: the two halves are off and on. slowed: it is shown in slow motion, as the difference is too quick to see otherwise. */
export function film(name: FilmName, about: string, { both = false, slowed = false } = {}): Film {
  const video = h('video', { muted: true, loop: true, playsinline: true, preload: 'none', 'aria-hidden': 'true', tabindex: -1 });
  video.muted = true;
  const el = h('div', { class: `film${both ? ' both' : ''}`, role: 'img', 'aria-label': about }, h('img', { src: `settings/${name}.webp`, alt: '', loading: 'lazy', draggable: false }), video,
    both ? h('span', { class: 'film-word' }, 'Off') : null, both ? h('span', { class: 'film-word on' }, 'On') : null,
    slowed ? h('span', { class: 'film-word slow' }, 'Slow motion') : null, h('span', { class: 'film-play' }, icon('play', 15)));
  let wanted = false;
  const stop = () => { wanted = false; if (stopPlaying === stop) stopPlaying = null; el.classList.remove('playing'); video.pause(); if (video.src) { video.removeAttribute('src'); video.load(); } };
  const play = () => {
    if (wanted) return;
    stopPlaying?.(); stopPlaying = stop; wanted = true;
    void fileOf(name).then(async url => {
      if (!wanted || !el.isConnected) return;
      video.src = url;
      await video.play();
      if (wanted) el.classList.add('playing');
    }).catch(err => { if (wanted) { console.warn('Film', name, err); stop(); } });
  };
  return { el, play, stop };
}

/** Plays the film while the pointer or the keyboard is on this. With less motion asked for in Windows, only a click does. */
export function playOver(on: HTMLElement, f: Film) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!calm) {
    on.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') f.play(); });
    on.addEventListener('pointerleave', () => { if (!on.contains(document.activeElement) || !document.activeElement?.matches(':focus-visible')) f.stop(); });
    on.addEventListener('focusin', () => { if (document.activeElement?.matches(':focus-visible')) f.play(); });
    on.addEventListener('focusout', e => { if (!on.contains(e.relatedTarget as Node) && !on.matches(':hover')) f.stop(); });
  }
  f.el.addEventListener('click', () => { if (calm && f.el.classList.contains('playing')) f.stop(); else f.play(); });
}
