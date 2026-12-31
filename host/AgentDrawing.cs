// Schemas for the agent drawing tools. The app checks every value again in agentDrawing.ts.
using System.Text.Json.Nodes;

namespace PDFy;

internal static class AgentDrawing
{
    internal static JsonObject Range(string description, double min, double max)
    {
        var p = AgentMcp.Prop("number", description);
        p["minimum"] = min; p["maximum"] = max;
        return p;
    }

    internal static JsonObject Text(string description, int max)
    {
        var p = AgentMcp.Prop("string", description);
        p["minLength"] = 1; p["maxLength"] = max;
        return p;
    }

    internal static JsonObject Choice(string description, params string[] values) => new()
    {
        ["type"] = "string", ["enum"] = new JsonArray(values.Select(v => (JsonNode?)v).ToArray()), ["description"] = description
    };

    private static JsonObject Colour(string description, string pattern)
    {
        var p = AgentMcp.Prop("string", description);
        p["pattern"] = pattern;
        return p;
    }

    internal static JsonObject List(JsonObject items, int min, int max, string description) => new()
    {
        ["type"] = "array", ["items"] = items, ["minItems"] = min, ["maxItems"] = max, ["description"] = description
    };

    internal static JsonObject Ids(string description) => List(Text("Annotation id from read_page or the tool that made it.", 100), 1, 100, description);

    internal static JsonObject Rect(string description) => List(AgentMcp.Prop("number", "PDF points"), 4, 4,
        "[left,bottom,right,top] in PDF points, bottom-left origin before page rotation, inside the page box. " + description);

    private static JsonObject Points(int min, int max) => List(List(AgentMcp.Prop("number", "PDF points"), 2, 2, "[x,y]"), min, max,
        "[x,y] pairs in PDF points, bottom-left origin before page rotation, inside the page box.");

    private static JsonObject Style(string name) => name switch
    {
        "color" => Colour("Text, line or highlight colour as #rrggbb.", "^#[0-9a-fA-F]{6}$"),
        "fill" => Colour("Fill colour as #rrggbb, or none.", "^(none|#[0-9a-fA-F]{6})$"),
        "thickness" => Range("Line thickness in points. Default 1.5.", 0.25, 72),
        "opacity" => Range("1 is solid. Default 1, or 0.55 for a highlight.", 0.05, 1),
        "font_size" => Range("Font size in points. Default 12, or 18 for math.", 4, 144),
        "dash" => new JsonObject { ["type"] = "string", ["enum"] = new JsonArray("solid", "dash", "dot"), ["description"] = "Line style. Default solid." },
        "bold" or "italic" => AgentMcp.Prop("boolean", "Plain text only. Default false."),
        "text_align" => Choice("Side the lines of plain text keep to. Default follows the direction of the writing.", "left", "center", "right"),
        "round" => Range("Corner radius in points. 0 is square.", 0, 200),
        "angle" => Range("Degrees counter-clockwise about the middle of rect. Default 0, upright.", -360, 360),
        "heads" => Choice("Arrowheads. Default end for an arrow, none for others.", "none", "start", "end", "both"),
        "bend" => new JsonObject { ["type"] = new JsonArray("array", "null"), ["items"] = AgentMcp.Prop("number", "PDF points"), ["minItems"] = 2, ["maxItems"] = 2, ["description"] = "[x,y] that a two-point line curves towards. Null is straight." },
        "smooth" => AgentMcp.Prop("boolean", "Draw a polyline as a curve through its points. Default false."),
        "start_tip" or "end_tip" => Choice("Look of the arrowhead at this end, and puts one there unless heads says otherwise. Default triangle.",
            "triangle", "triangle-outline", "arrow", "bar", "dot", "dot-outline", "diamond", "diamond-outline", "crow"),
        _ => throw new ArgumentException("Unknown style: " + name)
    };

    /// <summary>Attaches one end of a line to a shape. Only a new drawing has refs; an update may also detach.</summary>
    private static JsonObject End(string which, bool update)
    {
        var p = new JsonObject
        {
            ["annotation_id"] = Text("An annotation on this page.", 100),
            ["at"] = List(Range("Part of the box", 0, 1), 2, 2, "[across,up] in the shape's box, from its bottom left corner. Default [0.5,0.5]."),
            ["gap"] = Range("Space left before the outline, in points. Default 3.", 0, 72)
        };
        if (!update) p["ref"] = Text("The ref of an element in this call, instead of annotation_id.", 60);
        return new JsonObject
        {
            ["type"] = update ? (JsonNode)new JsonArray("object", "null") : "object", ["properties"] = p, ["additionalProperties"] = false,
            ["description"] = $"Connects the {which} to a shape. It stops at the outline and follows the shape." + (update ? " Null disconnects it." : "")
        };
    }

    private static JsonObject Element(string type, string field, JsonObject value, string[] styles, JsonObject? text = null, bool connects = false)
    {
        var p = new JsonObject { ["type"] = new JsonObject { ["type"] = "string", ["const"] = type }, [field] = value };
        var required = new JsonArray("type");
        // Connected at both ends, a line needs no points of its own.
        if (!connects) required.Add(field);
        if (text is not null) { p["text"] = text; required.Add("text"); }
        foreach (var name in styles) p[name] = Style(name);
        if (connects) { p["start"] = End("start", false); p["end"] = End("end", false); }
        foreach (var name in new[] { "name", "ref", "group" }) p[name] = Text("See elements.", name == "name" ? 200 : 60);
        return new JsonObject { ["type"] = "object", ["properties"] = p, ["required"] = required, ["additionalProperties"] = false };
    }

    private static JsonObject Annotation()
    {
        var p = AgentMcp.Page();
        p["annotation_id"] = Text("Annotation id from read_page or the tool that made it.", 100);
        return p;
    }

    internal static IEnumerable<JsonObject> Tools()
    {
        string[] line = ["color", "thickness", "dash", "opacity"];
        string[] shape = [.. line, "fill"];
        string[] ends = [.. line, "heads", "start_tip", "end_tip"];
        var draw = AgentMcp.Page();
        draw["elements"] = List(new JsonObject
        {
            ["anyOf"] = new JsonArray(
                Element("text", "rect", Rect("Text past the bottom is cut and ends in an ellipsis."), ["color", "fill", "opacity", "font_size", "bold", "italic", "text_align", "angle"], Text("Plain text.", 64000)),
                Element("markdown", "rect", Rect("Width and top are kept; height follows the content."), ["opacity", "font_size"], Text("Markdown, with $math$ allowed.", 64000)),
                Element("math", "rect", Rect("The equation is centred here and shrinks to fit."), ["color", "opacity", "font_size", "angle"], Text("LaTeX without $ signs.", 4000)),
                Element("rect", "rect", Rect("The rectangle."), [.. shape, "round", "angle"]),
                Element("ellipse", "rect", Rect("The box around the ellipse."), [.. shape, "angle"]),
                Element("diamond", "rect", Rect("The box around the diamond."), [.. shape, "round", "angle"]),
                Element("line", "points", Points(2, 2), [.. ends, "bend"], null, true),
                Element("arrow", "points", Points(2, 2), [.. ends, "bend"], null, true),
                Element("polyline", "points", Points(2, 500), [.. ends, "smooth"], null, true),
                Element("polygon", "points", Points(3, 500), shape),
                Element("ink", "points", Points(2, 500), ["color", "thickness", "opacity"]),
                Element("highlight", "rect", Rect("The area to highlight, such as one line of text."), ["color", "opacity"]))
        }, 1, 100, "Drawn in order, so later elements sit on top. Any element may have a name for the layers list; a ref, a label other elements in this call use to connect to it; and a group, where elements with the same label become one group. Give a line, arrow or polyline points, or start and end shapes to connect.");
        yield return AgentMcp.Tool("draw_elements", "Draw up to 100 editable, agent-marked elements on a page: text, Markdown, math, shapes, pen strokes, lines, highlights, and arrows that stay connected to shapes. For a diagram, give shapes a ref and connect arrows to them. All are drawn or none. Reveal them step by step with animate_annotations. One undo step; does not save.", draw, ["document_id", "page", "elements"]);

        var image = AgentMcp.Page();
        image["path"] = Text("Full local disk path of a PNG or JPEG file, up to 20 MB.", 32767);
        image["rect"] = Rect("The picture is centred here and keeps its proportions.");
        image["opacity"] = Style("opacity");
        yield return AgentMcp.Tool("add_image", "Add a local PNG or JPEG as an agent-marked picture on the page. One undo step; does not save.", image, ["document_id", "page", "path", "rect"]);

        var update = Annotation();
        update["text"] = Text("New text, Markdown, sticky note text or LaTeX, by the annotation's type. LaTeX is limited to 4000 characters.", 64000);
        update["rect"] = Rect("Moves and resizes any supported type. Do not combine with points.");
        update["points"] = Points(2, 500);
        foreach (var name in shape) update[name] = Style(name);
        foreach (var name in new[] { "font_size", "bold", "italic", "text_align", "round", "angle", "heads", "start_tip", "end_tip", "bend", "smooth" }) update[name] = Style(name);
        update["start"] = End("start", true);
        update["end"] = End("end", true);
        update["name"] = AgentMcp.Prop("string", "Name in the layers list, up to 200 characters. Empty removes it.");
        update["hidden"] = AgentMcp.Prop("boolean", "Hide it on the page and in print, keeping it in the layers list.");
        update["locked"] = AgentMcp.Prop("boolean", "Protect it from changes. A locked annotation must be unlocked first, or in the same call.");
        yield return AgentMcp.Tool("update_annotation", "Change the text, style, position, size, connections, name, visibility or lock of one agent-made annotation, keeping its id. Connected arrows follow. Give only what changes; fields that do not suit its type are refused. Not for buttons, fields, actions or pinned files. One undo step; does not save.", update, ["document_id", "page", "annotation_id"]);

        var remove = Annotation();
        remove["with_group"] = AgentMcp.Prop("boolean", "Remove its whole group too. Default false.");
        yield return AgentMcp.Tool("remove_annotation", "Remove one agent-made annotation by id, or its whole group. Arrows connected to it stay where they are. Not for buttons, fields or page-open action notes. One undo step; does not save.", remove, ["document_id", "page", "annotation_id"]);

        var order = AgentMcp.Page();
        order["annotation_ids"] = Ids("Agent-made annotations on this page. Several move together and keep their own order.");
        order["move"] = new JsonObject
        {
            ["type"] = "string", ["enum"] = new JsonArray("front", "forward", "backward", "back"),
            ["description"] = "front is over every other annotation and back is under them all. forward and backward pass the next annotation they overlap, or just the next one."
        };
        yield return AgentMcp.Tool("reorder_annotations", "Put agent-made annotations over or under the others on their page, such as a picture over a rectangle. read_page lists annotations from back to front. The PDF page itself stays underneath. Not for buttons, fields or page-open action notes. One undo step; does not save.", order, ["document_id", "page", "annotation_ids", "move"]);
    }
}
