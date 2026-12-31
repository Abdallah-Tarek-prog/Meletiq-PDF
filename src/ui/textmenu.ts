// Tells whether a right-click is on the selected text, which then gets a short menu of its own.

/**
 * Whether a point in the window is on the selected text of a page. Each line counts by itself, so the empty
 * space beside a short line, or a picture between two selected paragraphs, does not.
 */
export function onSelectedText(page: Element, x: number, y: number): boolean {
  const chosen = window.getSelection();
  if (!chosen?.rangeCount || chosen.isCollapsed) return false;
  const range = chosen.getRangeAt(0), texts = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const node = texts.currentNode as Text;
    if (!node.data.trim() || !range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0, to = node === range.endContainer ? range.endOffset : node.length;
    if (!node.data.slice(from, to).trim()) continue;
    const part = document.createRange();
    part.setStart(node, from);
    part.setEnd(node, to);
    for (const r of part.getClientRects()) {
      // The gaps between lines and between words belong to the text. The shorter side is the height of a line, also when it runs down the page.
      const gap = Math.min(r.width, r.height) * 0.4;
      if (x >= r.left - gap && x <= r.right + gap && y >= r.top - gap && y <= r.bottom + gap) return true;
    }
  }
  return false;
}
