using System.Text.Json.Nodes;
using static PDFy.AgentMcp;

namespace PDFy;

internal static class AgentPages
{
    internal static IEnumerable<JsonObject> Tools()
    {
        string[] pageKeys = ["document_id", "page"];
        JsonObject Integer(int min, int max, string label) => new()
            { ["type"] = "integer", ["minimum"] = min, ["maximum"] = max, ["description"] = label };
        JsonObject Paper(JsonObject options)
        {
            options["width"] = Integer(36, 14400, "Width in PDF points.");
            options["height"] = Integer(36, 14400, "Height in PDF points.");
            options["paper"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("blank", "lined", "narrow", "grid", "dotted", "graph", "cornell", "music") };
            options["background"] = Prop("string", "Background color #RRGGBB. Default white.");
            return options;
        }

        yield return Tool("get_navigation_colors", "List the current navigation palette, contents chapters and page bookmarks.", Doc(), ["document_id"], true);
        var colors = Doc();
        colors["palette"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("auto", "bright", "colorblind", "single", "file") };
        foreach (var key in new[] { "contents", "bookmarks" })
        {
            var field = key == "contents" ? "title" : "page";
            var props = new JsonObject {
                [field] = key == "contents" ? Prop("string", "Chapter title from get_navigation_colors.") : Prop("integer", "Bookmarked page number."),
                ["color"] = new JsonObject { ["type"] = new JsonArray("string", "null"), ["description"] = "#RRGGBB or null to reset." }
            };
            colors[key] = new JsonObject {
                ["type"] = "array", ["maxItems"] = 200, ["items"] = new JsonObject {
                    ["type"] = "object", ["properties"] = props, ["additionalProperties"] = false, ["required"] = new JsonArray(field, "color")
                }
            };
        }
        yield return Tool("set_navigation_colors", "Change this document's local sidebar colors. Persists in the app, outside the PDF. No undo step.", colors, ["document_id"]);
        var figures = new JsonObject
        {
            ["query"] = Prop("string", "Words from a figure or library name."),
            ["library_id"] = Prop("string", "List items inside a library."),
            ["offset"] = Integer(0, 100000, "Skip this many results."),
            ["limit"] = Integer(1, 50, "Maximum results.")
        };
        yield return Tool("search_figures", "Find local Excalidraw libraries and figures. Omit query to browse.", figures, [], true);
        var figure = Page();
        figure["library_id"] = Prop("string", "Library from search_figures.");
        figure["index"] = Integer(1, 100000, "Figure number in the library, starting at 1.");
        figure["rect"] = new JsonObject { ["type"] = "array", ["items"] = new JsonObject { ["type"] = "number" }, ["minItems"] = 4, ["maxItems"] = 4, ["description"] = "Optional [left,bottom,right,top] in PDF points, bottom-left origin before page rotation, inside the page box. The figure is centred here and keeps its proportions. Omit to place it in the middle of the page at a readable size: at least a quarter of the page's shorter side, at most 60% of its width and half its height. The middle may already hold text or annotations, so give rect to avoid them." };
        figure["as"] = AgentDrawing.Choice("shapes can be edited one by one, with edit_excalidraw or by hand. picture keeps the exact hand-drawn look in one piece. Default shapes.", "shapes", "picture");
        yield return Tool("insert_figure", "Insert a library figure in proportion, as one group of editable shapes or as a picture. One undo step; does not save.", figure, [.. pageKeys, "library_id", "index"]);
        var scale = Page();
        scale["mode"] = new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("common", "page", "custom") };
        scale["reference_page"] = Prop("integer", "Page to match in page mode, starting at 1.");
        scale["width"] = Prop("number", "Custom width in PDF points.");
        scale["height"] = Prop("number", "Custom height in PDF points.");
        yield return Tool("rescale_page", "Fit a page proportionally to the PDF's most common size, another page or custom dimensions.", scale, [.. pageKeys, "mode"]);
        var doc = Paper(new());
        doc["title"] = Prop("string", "File name without a path. The default page is 612 by 792 points.");
        doc["pages"] = Integer(1, 100, "Page count, default 1.");
        yield return Tool("create_document", "Open a new unsaved document. Save uses the owner's file dialog.", doc, ["title"]);
        var search = Doc();
        search["query"] = Prop("string", "Literal case-insensitive phrase, up to 200 characters.");
        search["start_page"] = Prop("integer", "First page to scan, default 1.");
        yield return Tool("search_document", "Search up to 100 pages of PDF text, OCR and notes. Returns snippets and next_page for continuation.", search, ["document_id", "query"], true);
        var preview = Page();
        preview["max_side"] = Integer(256, 1800, "Longest side in pixels, default 1200.");
        yield return Tool("render_page", "Preview a page as a JPEG including unsaved edits. Does not save or trigger page actions.", preview, pageKeys, true);
        var add = Paper(Page());
        add["before"] = Prop("boolean", "Insert before the specified page instead of after.");
        yield return Tool("insert_page", "Insert a blank or patterned page. Defaults to the size of the selected page.", add, pageKeys);
        yield return Tool("duplicate_page", "Duplicate the specified page directly after it.", Page(), pageKeys);
        var move = Page();
        move["to_page"] = Prop("integer", "Final page number after the move.");
        yield return Tool("move_page", "Move one page to another position in the document.", move, [.. pageKeys, "to_page"]);
        var rotate = Page();
        rotate["degrees"] = new JsonObject { ["type"] = "integer", ["enum"] = new JsonArray(90, 180, 270) };
        yield return Tool("rotate_page", "Rotate the page clockwise by a quarter, half or three-quarter turn.", rotate, [.. pageKeys, "degrees"]);
        var crop = Page();
        crop["rect"] = new JsonObject { ["type"] = new JsonArray("array", "null"), ["items"] = new JsonObject { ["type"] = "number" }, ["minItems"] = 4, ["maxItems"] = 4, ["description"] = "[left,bottom,right,top] within the original page. Null resets the current crop." };
        yield return Tool("crop_page", "Adjust the visible page box without deleting content. Never use cropping for redaction.", crop, [.. pageKeys, "rect"]);
        var extend = Page();
        foreach (var edge in new[] { "bottom", "right", "top", "left" }) extend[edge] = Integer(0, 14400, "Extra space in PDF points before rotation.");
        yield return Tool("extend_page", "Expand selected page edges for extra writing space. Existing coordinates stay fixed. Check the preview for any previously clipped content.", extend, pageKeys);
        var bookmark = Page();
        bookmark["title"] = Prop("string", "Bookmark title, up to 200 characters.");
        yield return Tool("add_bookmark", "Add a navigation bookmark pointing to this page.", bookmark, [.. pageKeys, "title"]);
    }
}
