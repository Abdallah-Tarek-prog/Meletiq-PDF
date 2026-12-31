// The tools offered offline, with the same names, fields and limits as host/Agents.cs, AgentPages.cs, AgentDrawing.cs
// and AgentObjects.cs. Tools and options that need the Windows app are left out, not offered and then refused.

/** Host tools with no offline version, and why. The tests check that every host tool is here or offered. */
export const NOT_OFFLINE = {
  open_document: 'Only documents made here can be read.',
  save_document: 'save_document_as writes a new file instead.',
  add_image: 'Reads a file from the disk.',
  pin_file: 'Reads a file from the disk.',
  get_navigation_colors: 'Sidebar colours belong to the app, not the PDF.',
  set_navigation_colors: 'Sidebar colours belong to the app, not the PDF.',
  present_document: 'Presenting needs the app and a screen.',
  read_toolbars: 'Toolbars belong to the app, not the PDF.',
  arrange_toolbar: 'Toolbars belong to the app, not the PDF.',
  get_more_figures: 'Goes online and adds to the libraries kept by the app.',
  add_figures: 'Adds to the libraries kept by the app.',
  add_video: 'Reads a file from the disk.',
  update_video: 'There are no videos offline.',
};

const prop = (type, description, more) => ({ type, description, ...more });
const text = (description, maxLength) => prop('string', description, { minLength: 1, maxLength });
const whole = (minimum, maximum, description) => prop('integer', description, { minimum, maximum });
const range = (minimum, maximum, description) => prop('number', description, { minimum, maximum });
const choice = (values, description) => prop('string', description, { enum: values });
const list = (items, minItems, maxItems, description) => prop('array', description, { items, minItems, maxItems });
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const variant = (key, name, properties, required) => object({ [key]: { type: 'string', const: name }, ...properties }, [key, ...required]);

const doc = { document_id: text('Document id from create_document or list_documents.', 100) };
const page = { ...doc, page: prop('integer', 'Page number, starting at 1 in the current document order.', { minimum: 1 }) };
const POINTS = 'in PDF points, bottom-left origin before page rotation, inside the page box.';
const rect = description => list(prop('number', 'PDF points'), 4, 4, `[left,bottom,right,top] ${POINTS} ${description}`);
const points = (min, max) => list(list(prop('number', 'PDF points'), 2, 2, '[x,y]'), min, max, `[x,y] pairs ${POINTS}`);
const placed = { ...page, rect: rect('Omit for a free spot avoiding text and annotations; fails if none fits.') };
const annotationId = text('Annotation id from read_page or the tool that made it.', 100);
const paper = {
  width: whole(36, 14400, 'Width in PDF points.'), height: whole(36, 14400, 'Height in PDF points.'),
  paper: choice(['blank', 'lined', 'narrow', 'grid', 'dotted', 'graph', 'cornell', 'music'], 'Default blank.'),
  background: prop('string', 'Background colour #RRGGBB. Default white.', { pattern: '^#[0-9a-fA-F]{6}$' }),
};

const TIPS = ['triangle', 'triangle-outline', 'arrow', 'bar', 'dot', 'dot-outline', 'diamond', 'diamond-outline', 'crow'];
const STYLE = {
  color: prop('string', 'Text, line or highlight colour as #rrggbb.', { pattern: '^#[0-9a-fA-F]{6}$' }),
  fill: prop('string', 'Fill colour as #rrggbb, or none.', { pattern: '^(none|#[0-9a-fA-F]{6})$' }),
  thickness: range(0.25, 72, 'Line thickness in points. Default 1.5.'),
  opacity: range(0.05, 1, '1 is solid. Default 1, or 0.55 for a highlight.'),
  font_size: range(4, 144, 'Font size in points. Default 12, or 18 for math.'),
  dash: choice(['solid', 'dash', 'dot'], 'Line style. Default solid.'),
  bold: prop('boolean', 'Plain text only. Default false.'),
  italic: prop('boolean', 'Plain text only. Default false.'),
  text_align: choice(['left', 'center', 'right'], 'Side the lines of plain text keep to. Default follows the direction of the writing.'),
  round: range(0, 200, 'Corner radius in points. 0 is square.'),
  angle: range(-360, 360, 'Degrees counter-clockwise about the middle of rect. Default 0, upright.'),
  heads: choice(['none', 'start', 'end', 'both'], 'Arrowheads. Default end for an arrow, none for others.'),
  start_tip: choice(TIPS, 'Look of the arrowhead at the start, and puts one there unless heads says otherwise. Default triangle.'),
  end_tip: choice(TIPS, 'Look of the arrowhead at the end, and puts one there unless heads says otherwise. Default triangle.'),
  bend: { ...list(prop('number', 'PDF points'), 2, 2, '[x,y] that a two-point line curves towards. Null is straight.'), type: ['array', 'null'] },
  smooth: prop('boolean', 'Draw a polyline as a curve through its points. Default false.'),
};
const styles = (...names) => Object.fromEntries(names.map(n => [n, STYLE[n]]));
const LINE = ['color', 'thickness', 'dash', 'opacity'], SHAPE = [...LINE, 'fill'], ENDS = [...LINE, 'heads', 'start_tip', 'end_tip'];

/** Attaches one end of a line to a shape. Only a new drawing has refs; an update may also detach. */
const lineEnd = (which, update) => ({
  ...object({
    annotation_id: text('An annotation on this page.', 100),
    ...(!update && { ref: text('The ref of an element in this call, instead of annotation_id.', 60) }),
    at: list(range(0, 1, 'Part of the box'), 2, 2, "[across,up] in the shape's box, from its bottom left corner. Default [0.5,0.5]."),
    gap: range(0, 72, 'Space left before the outline, in points. Default 3.'),
  }, []),
  ...(update && { type: ['object', 'null'] }),
  description: `Connects the ${which} to a shape. It stops at the outline and follows the shape.${update ? ' Null disconnects it.' : ''}`,
});
const LABELS = { name: text('See elements.', 200), ref: text('See elements.', 60), group: text('See elements.', 60) };
const element = (type, field, value, names, words) => variant('type', type, { [field]: value, ...(words && { text: words }), ...styles(...names), ...LABELS }, words ? [field, 'text'] : [field]);
const boxed = (type, note, names, words) => element(type, 'rect', rect(note), names, words);
const lined = (type, min, max, names) => element(type, 'points', points(min, max), names);
/** Connected at both ends, a line needs no points of its own. */
const joined = (type, max, names) => variant('type', type, { points: points(2, max), ...styles(...names), start: lineEnd('start'), end: lineEnd('end'), ...LABELS }, []);

const action = {
  anyOf: [
    variant('kind', 'page', { page: prop('integer', 'Page to go to.', { minimum: 1 }) }, ['page']),
    variant('kind', 'url', { url: prop('string', 'An http or https address.', { pattern: '^[hH][tT][tT][pP][sS]?://', maxLength: 8192 }) }, ['url']),
    variant('kind', 'message', { text: text('Message to show.', 64000) }, ['text']),
  ],
};

const READS = new Set(['list_documents', 'read_page', 'search_document', 'search_figures', 'inspect_figure', 'preview_figure', 'render_page', 'read_color', 'export_excalidraw', 'inspect_media', 'read_lesson', 'preview_lesson']);
const tool = (name, description, properties = {}, required = []) => ({
  name, description, inputSchema: object(properties, required),
  // With a file name, a tool writes that file.
  annotations: { readOnlyHint: READS.has(name) && !properties.file_name, destructiveHint: name === 'remove_annotation', openWorldHint: false },
});
const PAGE = ['document_id', 'page'], SEVERAL = [...PAGE, 'annotation_ids'];
const several = description => ({ ...page, annotation_ids: list(annotationId, 1, 100, description) });
const figure = { library_id: prop('string', 'Library from search_figures.'), index: whole(1, 5000, 'Figure number in the library, starting at 1.') };
const anyObjects = (max, description) => list({ type: 'object' }, 1, max, description);

const exportTool = more => tool('export_excalidraw', "Give a page's drawings as an Excalidraw scene, to save as an .excalidraw file or to edit and add again. Changes nothing on the page.", {
  ...page, annotation_ids: list(annotationId, 1, 100, "Annotations to include, each with its group. Omit for all of the page's."),
  pictures: prop('boolean', 'Include the data of pictures, which can be very long. Default false.'), ...more,
}, PAGE);

const LESSON = 'A lesson is data, never code: {title, width, height, background, caption_height, caption_size, title_color, ms, steps, shapes}. '
  + 'The drawing is width by height in its own units with y going down, and the caption goes under it on white, with Restart, Back and Next. '
  + 'steps: [{title, caption, picture}], where picture is an optional PNG or JPEG data address shown in that step only. '
  + 'shapes: each has type, from and to (first and last step it shows in, counting from 1; default 1 and the end), effect (fade, draw or none), delay (0 to 0.9 of ms), color, thickness, opacity, dash. '
  + 'Types: rect and ellipse {x,y,w,h,fill}, rect also round; line {points,arrow}; polygon {points,fill}; text {x,y,text,size,weight,align}, where y is the middle of the line; '
  + 'grid {x,y,cell,rows,colors}, where each row is a word of digits that pick a colour. Colours are #rrggbb.';

const TOOLS = [
  tool('list_documents', 'List the documents made in this session, with ids, names, page counts and unsaved state.'),
  tool('create_document', 'Make a new document in memory. The default page is 612 by 792 points; a 16:9 slide is 960 by 540.',
    { title: text('File name without a path.', 200), ...paper, pages: whole(1, 100, 'Page count, default 1.') }, ['title']),
  tool('read_page', "Read a page's text, bounds, page-open action and annotations, listed from back to front with their ids, names, groups, connections and animation.",
    { ...page, layout: prop('boolean', 'Include text positions in PDF points, measured from the bottom left, before rotation.') }, PAGE),
  tool('search_document', 'Search up to 100 pages of text and annotations. Returns snippets and next_page for continuation.',
    { ...doc, query: text('Literal case-insensitive phrase.', 200), start_page: prop('integer', 'First page to scan, default 1.', { minimum: 1 }) }, ['document_id', 'query']),
  tool('render_page', 'See a page as a picture, exactly as it would be saved now.', { ...page, max_side: whole(256, 1800, 'Longest side in pixels, default 1200.') }, PAGE),

  tool('read_color', 'Read the colour the page shows at a point, to match it in a drawing.', {
    ...page, point: list(prop('number', 'PDF points'), 2, 2, `[x,y] ${POINTS}`), size: range(0.5, 72, 'Side in points of the square to average. Default 1.'),
  }, [...PAGE, 'point']),

  tool('draw_elements', 'Draw up to 100 editable elements on a page: text, math, shapes, pen strokes, lines, highlights, and arrows that stay connected to shapes. For a diagram, give shapes a ref and connect arrows to them. All are drawn or none.', {
    ...page,
    elements: list({
      anyOf: [
        boxed('text', 'Text past the bottom is cut and ends in an ellipsis.', ['color', 'fill', 'opacity', 'font_size', 'bold', 'italic', 'text_align', 'angle'], text('Plain text.', 64000)),
        boxed('math', 'The equation is centred here and shrinks to fit.', ['color', 'opacity', 'font_size', 'angle'], text('LaTeX without $ signs.', 4000)),
        boxed('rect', 'The rectangle.', [...SHAPE, 'round', 'angle']),
        boxed('ellipse', 'The box around the ellipse.', [...SHAPE, 'angle']),
        boxed('diamond', 'The box around the diamond.', [...SHAPE, 'round', 'angle']),
        joined('line', 2, [...ENDS, 'bend']), joined('arrow', 2, [...ENDS, 'bend']), joined('polyline', 500, [...ENDS, 'smooth']), lined('polygon', 3, 500, SHAPE),
        lined('ink', 2, 500, ['color', 'thickness', 'opacity']),
        boxed('highlight', 'The area to highlight, such as one line of text.', ['color', 'opacity']),
      ],
    }, 1, 100, 'Drawn in order, so later elements sit on top. Any element may have a name for the layers list; a ref, a label other elements in this call use to connect to it; and a group, where elements with the same label become one group. Give a line, arrow or polyline points, or start and end shapes to connect.'),
  }, [...PAGE, 'elements']),
  tool('update_annotation', 'Change the text, style, position, size, connections, name, visibility or lock of one annotation, keeping its id. Connected arrows follow. Give only what changes; fields that do not suit its type are refused.', {
    ...page, annotation_id: annotationId, text: text("New text, note text or LaTeX, by the annotation's type. LaTeX is limited to 4000 characters.", 64000),
    rect: rect('Moves and resizes any type. Do not combine with points.'), points: points(2, 500),
    ...styles(...SHAPE, 'font_size', 'bold', 'italic', 'text_align', 'round', 'angle', 'heads', 'start_tip', 'end_tip', 'bend', 'smooth'),
    start: lineEnd('start', true), end: lineEnd('end', true),
    name: prop('string', 'Name in the layers list. Empty removes it.', { maxLength: 200 }),
    hidden: prop('boolean', 'Hide it on the page and in print, keeping it in the layers list.'),
    locked: prop('boolean', 'Protect it from changes. A locked annotation must be unlocked first, or in the same call.'),
  }, [...PAGE, 'annotation_id']),
  tool('remove_annotation', 'Remove one annotation by id, or its whole group. Arrows connected to it stay where they are. Not for buttons or page-open action notes.',
    { ...page, annotation_id: annotationId, with_group: prop('boolean', 'Remove its whole group too. Default false.') }, [...PAGE, 'annotation_id']),
  tool('reorder_annotations', 'Put annotations over or under the others on their page. read_page lists them from back to front.', {
    ...page, annotation_ids: list(annotationId, 1, 100, 'Several move together and keep their own order.'),
    move: choice(['front', 'forward', 'backward', 'back'], 'front is over every other annotation and back is under them all. forward and backward pass the next annotation they overlap, or just the next one.'),
  }, [...PAGE, 'annotation_ids', 'move']),
  tool('group_annotations', 'Group annotations so they are moved and scaled as one, or ungroup them. Groups can hold groups. draw_elements can also group what it draws.',
    { ...several('One member stands for its whole group.'), action: choice(['group', 'ungroup'], 'ungroup takes off the outermost group only.') }, [...SEVERAL, 'action']),
  tool('align_annotations', 'Line up annotations, space them evenly, or centre them on the page. Connected arrows follow their shapes.', {
    ...several('A group counts as one object.'),
    align: choice(['left', 'center', 'right', 'top', 'middle', 'bottom', 'across', 'down'], 'Edge or middle to line up, as the page is seen. across and down leave equal gaps between three or more objects.'),
    relative_to: choice(['selection', 'page'], 'selection lines them up with each other. page moves them all together to that edge or the middle of the page. Default selection.'),
  }, [...SEVERAL, 'align']),
  tool('transform_annotations', "Move, scale or turn annotations or a group as one. Give one of move, rect, turn or angle. Connected arrows follow; an arrow moved by itself lets go. For one annotation's own size or style use update_annotation.", {
    ...several('One member stands for its whole group.'),
    move: list(prop('number', 'PDF points'), 2, 2, '[right,up] in PDF points before page rotation. Keeps the size.'),
    rect: rect('Scales everything together, text too, to fit the middle of this box in proportion.'),
    turn: range(-360, 360, 'Turn them as one around their middle by this many degrees counter-clockwise.'),
    angle: range(-360, 360, 'Turn them as one to this exact angle, in degrees counter-clockwise. 0 puts them upright again. For a single straight line it is the direction it points in.'),
    snap: prop('boolean', 'Settle onto the nearest edge or middle of other annotations or the page, within 6 points. Only with move. Default false.'),
  }, SEVERAL),
  tool('animate_annotations', 'Set how annotations are revealed while presenting in Meletiq PDF, for step-by-step explanations and graphs that draw themselves. The page itself shows everything when not presenting.', {
    ...several('In the order they should appear. One member stands for its whole group.'),
    effect: choice(['appear', 'fade', 'draw', 'grow', 'none'], 'draw traces lines, shapes and graphs from their start, and uncovers text. grow raises bars from their base and scales the rest. none removes the animation.'),
    ms: range(0, 20000, 'Length in milliseconds. Default 0 for appear, 400 for fade, 900 for draw and 600 for grow.'),
    start: choice(['click', 'with', 'after'], 'How it begins: on a click, with the one before, or after the one before ends. Default click.'),
    sequence: choice(['together', 'one_by_one', 'one_after_another'], 'together shows them all at once. one_by_one gives each its own start. one_after_another plays them in turn once the first has started. Default together.'),
    step: whole(1, 999, "Place in the page's order for the first one. Omit to follow the steps already there."),
  }, [...SEVERAL, 'effect']),
  tool('add_note', 'Add a text box or a sticky note. Use draw_elements for custom styling.',
    { ...placed, text: text('Explanation.', 64000), style: choice(['text', 'sticky'], 'Default text. sticky keeps the explanation in a small comment.') }, [...PAGE, 'text']),
  tool('add_button', 'Add a button that goes to a page, opens a web link or shows a message.', { ...placed, caption: text('Button caption.', 200), action }, [...PAGE, 'caption', 'action']),
  tool('set_page_open_action', "Set or remove a page's opening action. Leaves a sticky note that records it.",
    { ...page, action: { anyOf: [...action.anyOf, { type: 'null' }], description: 'Null removes the page action.' } }, [...PAGE, 'action']),

  tool('search_figures', 'Find Excalidraw libraries and figures on this computer. Omit query to browse libraries.', {
    query: prop('string', 'Words from a figure or library name.', { maxLength: 200 }), library_id: prop('string', 'List items inside a library.'),
    offset: whole(0, 100000, 'Skip this many results.'), limit: whole(1, 50, 'Maximum results.'),
  }),
  tool('inspect_figure', 'Read a library figure without adding it: a summary, and its raw Excalidraw elements to change and add with insert_excalidraw. next_offset continues a long one.',
    { ...figure, offset: whole(0, 100000, 'Skip this many elements. Default 0.'), limit: whole(1, 200, 'Most elements to return. Default 50.') }, ['library_id', 'index']),
  tool('preview_figure', 'See a library figure as a picture before adding it. Changes nothing.', { ...figure, max_side: whole(128, 1200, 'Longest side in pixels, default 600.') }, ['library_id', 'index']),
  tool('insert_figure', 'Insert a library figure in proportion, as one group of editable shapes or as a picture.', {
    ...page, ...figure, rect: rect('The figure is centred here and keeps its proportions. Omit to place it in the middle of the page at a readable size.'),
    as: choice(['shapes', 'picture'], 'shapes can be edited one by one, with edit_excalidraw or by hand. picture keeps the exact hand-drawn look in one piece. Default shapes.'),
  }, [...PAGE, 'library_id', 'index']),
  tool('insert_excalidraw', 'Add an Excalidraw drawing as editable shapes, keeping its groups and connected arrows. Notes tell what could not be shown exactly.', {
    ...page, elements: anyObjects(2000, 'Excalidraw elements, whole or short: type, x, y, width and height are enough, with y going down as in Excalidraw. Shortcuts: label (words in a shape or on an arrow), start and end ({"id":"a"}, the shapes an arrow joins) and children (the ids in a frame).'),
    rect: rect('The drawing is centred here and keeps its proportions. Omit for the middle of the page.'),
    as: choice(['shapes', 'picture'], 'Default shapes, which can be edited one by one.'),
  }, [...PAGE, 'elements']),
  tool('edit_excalidraw', 'Add, change and delete elements of an Excalidraw drawing on a page. Labels stay in the middle of their shape and joined arrows follow.', {
    ...several('One id of the drawing, which stands for its whole group. It must have come from insert_figure or insert_excalidraw.'),
    edits: anyObjects(2000, 'Each is {op:"add",element,before?}, {op:"update",id,set} or {op:"delete",id}. Ids are excalidraw_id in read_page and in the answers here. set and element take the shortcuts of insert_excalidraw.'),
  }, [...SEVERAL, 'edits']),
  exportTool(),

  tool('inspect_media', 'List the lessons, buttons and page-open action of a page, with ids, what each does and whether an agent may take it away. Runs nothing.',
    { ...page, file: text('Only what is, plays or records this file, and list the other pages that play it.', 255) }, PAGE),
  tool('add_lesson', 'Put an interactive lesson on a page. In Meletiq PDF each click goes one step on and the caption changes in place. It scales with the zoom and is kept in the PDF.', {
    ...page, rect: rect('The lesson fits in its middle, in proportion. Omit for the middle of the page.'), lesson: { type: 'object', description: LESSON },
  }, [...PAGE, 'lesson']),
  tool('update_lesson', "Change a lesson, one step's words, or its area.", {
    ...page, annotation_id: annotationId, rect: rect('New area; the lesson keeps its proportions.'), lesson: { type: 'object', description: 'The whole lesson again, in the form add_lesson takes.' },
    step: whole(1, 100, 'Change only the words of this step.'), title: prop('string', 'With step: its title. Empty removes it.'), caption: prop('string', 'With step: its caption.'),
  }, [...PAGE, 'annotation_id']),
  tool('read_lesson', "Read a lesson's steps, captions and shapes.", { ...page, annotation_id: annotationId, pictures: prop('boolean', 'Include the data of pictures, which can be very long. Default false.') }, [...PAGE, 'annotation_id']),
  tool('preview_lesson', 'See one step of a lesson as a picture.', { ...page, annotation_id: annotationId, step: whole(1, 100, 'Step to see, counting from 1.'), width: whole(200, 1800, 'Width in pixels, default 1000.') }, [...PAGE, 'annotation_id', 'step']),

  tool('insert_page', 'Insert a blank or patterned page. Defaults to the size of the selected page.', { ...page, ...paper, before: prop('boolean', 'Insert before the specified page instead of after.') }, PAGE),
  tool('duplicate_page', 'Duplicate a page, with its annotations, directly after it.', page, PAGE),
  tool('move_page', 'Move one page to another position.', { ...page, to_page: prop('integer', 'Final page number after the move.', { minimum: 1 }) }, [...PAGE, 'to_page']),
  tool('rotate_page', 'Rotate the page clockwise.', { ...page, degrees: { type: 'integer', enum: [90, 180, 270] } }, [...PAGE, 'degrees']),
  tool('crop_page', 'Adjust the visible page box without deleting content. Never use cropping for redaction.',
    { ...page, rect: { ...rect('Within the original page. Null resets the current crop.'), type: ['array', 'null'] } }, [...PAGE, 'rect']),
  tool('extend_page', 'Expand page edges for extra space. Existing coordinates stay fixed.',
    { ...page, ...Object.fromEntries(['left', 'bottom', 'right', 'top'].map(edge => [edge, whole(0, 14400, 'Extra space in PDF points before rotation.')])) }, PAGE),
  tool('rescale_page', "Fit a page and what is on it to the document's most common size, another page or custom dimensions.", {
    ...page, mode: choice(['common', 'page', 'custom']), reference_page: prop('integer', 'Page to match in page mode, starting at 1.', { minimum: 1 }),
    width: range(36, 14400, 'Custom width in PDF points.'), height: range(36, 14400, 'Custom height in PDF points.'),
  }, [...PAGE, 'mode']),
  tool('add_bookmark', 'Add a navigation bookmark pointing to this page.', { ...page, title: text('Bookmark title.', 200) }, [...PAGE, 'title']),
];

const SAVE = tool('save_document_as', 'Save a document as a new PDF in the output folder. An existing file is never replaced. The file is read back before it is written.',
  { ...doc, file_name: text('Plain file name such as Lecture 3.pdf. Defaults to the document name.', 150) }, ['document_id']);

const EXPORT = exportTool({ file_name: text('Write a new .excalidraw file with this plain name to the output folder, pictures included, instead of returning the scene.', 150) });

/** Writing files is only offered when an output folder was given. */
export const toolList = canSave => (canSave ? [...TOOLS.map(t => (t.name === EXPORT.name ? EXPORT : t)), SAVE] : TOOLS);

// ---- Checking a call against its schema ----

const isObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const TYPES = {
  string: v => typeof v === 'string', number: v => Number.isFinite(v), integer: v => Number.isInteger(v),
  boolean: v => typeof v === 'boolean', null: v => v === null, array: Array.isArray, object: isObject,
};
const constants = schema => Object.entries(schema.properties ?? {}).filter(([, p]) => p.const !== undefined);

/** The first thing wrong with a value, in words the agent can act on, or null. Covers the parts of JSON Schema used above. */
export function problem(schema, value, at = '') {
  const where = at || 'arguments', inside = key => (at ? `${at}.${key}` : key);
  if (schema.anyOf) {
    // An object says which kind it is, so the message is about that kind and not all the others.
    const chosen = isObject(value) && schema.anyOf.find(s => constants(s).some(([key, p]) => value[key] === p.const));
    if (chosen) return problem(chosen, value, at);
    const found = schema.anyOf.map(s => problem(s, value, at));
    if (found.includes(null)) return null;
    const tags = schema.anyOf.flatMap(constants);
    return tags.length ? `${where} must be an object with ${tags[0][0]} set to one of ${tags.map(([, p]) => p.const).join(', ')}.` : found[0];
  }
  const types = [schema.type].flat();
  if (!types.some(t => TYPES[t](value))) return `${where} must be ${types.map(t => (t === 'integer' ? 'a whole number' : t === 'null' ? 'null' : `${/^[aeiou]/.test(t) ? 'an' : 'a'} ${t}`)).join(' or ')}.`;
  if (schema.const !== undefined && value !== schema.const) return `${where} must be ${schema.const}.`;
  if (schema.enum && !schema.enum.includes(value)) return `${where} must be one of ${schema.enum.join(', ')}.`;
  if (typeof value === 'number' && (value < schema.minimum || value > schema.maximum)) return `${where} must be ${schema.maximum === undefined ? `at least ${schema.minimum}` : `from ${schema.minimum} to ${schema.maximum}`}.`;
  if (typeof value === 'string') {
    if (value.length < schema.minLength || value.length > schema.maxLength) return `${where} must be ${schema.minLength ?? 0} to ${schema.maxLength} characters.`;
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) return `${where} is not valid. ${schema.description}`;
  }
  if (Array.isArray(value)) {
    if (value.length < schema.minItems || value.length > schema.maxItems) return `${where} must list ${schema.minItems === schema.maxItems ? schema.minItems : `${schema.minItems} to ${schema.maxItems}`} items.`;
    for (const [i, item] of value.entries()) { const p = problem(schema.items, item, `${where}[${i}]`); if (p) return p; }
  }
  if (isObject(value) && schema.properties) {
    const missing = schema.required.find(key => !Object.hasOwn(value, key));
    if (missing) return `${inside(missing)} is required.`;
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) return `${inside(key.slice(0, 60))} is not accepted. Use: ${Object.keys(schema.properties).join(', ')}.`;
      const p = problem(schema.properties[key], item, inside(key));
      if (p) return p;
    }
  }
  return null;
}
