// Let visitors enlarge screenshots while keeping ordinary image links as a fallback.
(() => {
  const viewer = document.createElement('dialog');
  if (typeof viewer.showModal !== 'function') return;

  viewer.className = 'shot-dialog';
  viewer.setAttribute('aria-labelledby', 'shot-dialog-title');
  viewer.innerHTML = '<div class="shot-dialog-bar"><span id="shot-dialog-title"></span><button type="button" class="icon-btn" aria-label="Close screenshot" autofocus><svg aria-hidden="true" class="icon"><use href="#i-x"/></svg></button></div>';
  document.body.append(viewer);

  const title = viewer.querySelector('#shot-dialog-title');
  const image = document.createElement('img');
  let opener;
  document.querySelectorAll('.screenshot').forEach(link => {
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      opener = link;
      const thumbnail = link.querySelector('img');
      title.textContent = link.closest('figure')?.querySelector('figcaption b, figcaption span')?.textContent || thumbnail.alt;
      image.src = link.href;
      image.alt = thumbnail.alt;
      viewer.append(image);
      viewer.showModal();
    });
  });

  viewer.querySelector('button').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', event => {
    if (event.target !== viewer) return;
    const bounds = viewer.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) viewer.close();
  });
  viewer.addEventListener('close', () => opener?.focus({ preventScroll: true }));
})();
