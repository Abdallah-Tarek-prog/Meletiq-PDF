// Lists whose rows can be dragged into another order. A row that can be dragged has draggable and data-key.

/**
 * drop gets the row dragged and the row it was let go above, or null for the end of the list. The list
 * itself is not changed: whoever owns it draws it again.
 */
export function dragRows(list: HTMLElement, drop: (key: string, above: string | null) => void) {
  let dragged: string | null = null;
  const rows = () => [...list.querySelectorAll<HTMLElement>('[data-key]')];
  const rowUnder = (e: DragEvent) => rows().find(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; }) ?? null;
  const mark = (row: HTMLElement | null, on: boolean) => {
    for (const r of rows()) r.classList.remove('drop-above');
    if (row) row.classList.add('drop-above');
    list.classList.toggle('drop-end', on && !row);
  };
  list.addEventListener('dragstart', e => {
    const row = (e.target as Element).closest<HTMLElement>('[data-key]');
    if (!row?.draggable) return;
    dragged = row.dataset.key!;
    e.dataTransfer!.effectAllowed = 'move';
    e.dataTransfer!.setData('application/x-pdfy-row', dragged);
  });
  list.addEventListener('dragover', e => { if (dragged !== null) { e.preventDefault(); mark(rowUnder(e), true); } });
  list.addEventListener('dragleave', e => { if (!list.contains(e.relatedTarget as Node | null)) mark(null, false); });
  list.addEventListener('dragend', () => { dragged = null; mark(null, false); });
  list.addEventListener('drop', e => {
    if (dragged === null) return;
    e.preventDefault();
    const key = dragged, above = rowUnder(e)?.dataset.key ?? null;
    dragged = null;
    mark(null, false);
    if (above !== key) drop(key, above);
  });
}
