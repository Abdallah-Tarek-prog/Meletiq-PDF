// Schemas for the agent tools that arrange, animate and exchange objects. The app checks every value again in agentObjects.ts.
using System.Text.Json.Nodes;
using static PDFy.AgentMcp;

namespace PDFy;

internal static class AgentObjects
{
    internal static IEnumerable<JsonObject> Tools()
    {
        const string rules = " Agent-made annotations only; locked ones are refused. One undo step; does not save.";
        string[] several = ["document_id", "page", "annotation_ids"];
        JsonObject Several(string description)
        {
            var p = Page();
            p["annotation_ids"] = AgentDrawing.Ids(description);
            return p;
        }

        var group = Several("Annotations on this page. One member stands for its whole group.");
        group["action"] = AgentDrawing.Choice("ungroup takes off the outermost group only.", "group", "ungroup");
        yield return Tool("group_annotations", "Group annotations so they are chosen, moved and scaled as one, or ungroup them. Groups can hold groups. draw_elements can also group what it draws." + rules, group, [.. several, "action"]);

        var align = Several("Annotations on this page. A group counts as one object. Connected arrows follow their shapes.");
        align["align"] = AgentDrawing.Choice("Edge or middle to line up, as the page is seen. across and down leave equal gaps between three or more objects.", "left", "center", "right", "top", "middle", "bottom", "across", "down");
        align["relative_to"] = AgentDrawing.Choice("selection lines them up with each other. page moves them all together to that edge or the middle of the page. Default selection.", "selection", "page");
        yield return Tool("align_annotations", "Line up annotations, space them evenly, or centre them on the page." + rules, align, [.. several, "align"]);

        var transform = Several("Annotations on this page. One member stands for its whole group.");
        transform["move"] = AgentDrawing.List(Prop("number", "PDF points"), 2, 2, "[right,up] in PDF points before page rotation. Keeps the size.");
        transform["rect"] = AgentDrawing.Rect("Scales everything together, text too, to fit the middle of this box in proportion.");
        transform["turn"] = AgentDrawing.Range("Turn them as one around their middle by this many degrees counter-clockwise.", -360, 360);
        transform["angle"] = AgentDrawing.Range("Turn them as one to this exact angle, in degrees counter-clockwise. 0 puts them upright again. For a single straight line it is the direction it points in.", -360, 360);
        transform["snap"] = Prop("boolean", "Settle onto the nearest edge or middle of other annotations or the page, within 6 points. Only with move. Default false.");
        yield return Tool("transform_annotations", "Move, scale or turn annotations or a group as one. Give one of move, rect, turn or angle. Connected arrows follow; an arrow moved by itself lets go. For one annotation's own size or style use update_annotation." + rules, transform, several);

        var animate = Several("Annotations in the order they should appear. One member stands for its whole group.");
        animate["effect"] = AgentDrawing.Choice("draw traces lines, shapes and graphs from their start, and uncovers text. grow raises bars from their base and scales the rest. none removes the animation.", "appear", "fade", "draw", "grow", "none");
        animate["ms"] = AgentDrawing.Range("Length in milliseconds. Default 0 for appear, 400 for fade, 900 for draw and 600 for grow.", 0, 20000);
        animate["start"] = AgentDrawing.Choice("How it begins: on a click, with the one before, or after the one before ends. Default click.", "click", "with", "after");
        animate["sequence"] = AgentDrawing.Choice("together shows them all at once. one_by_one gives each its own start. one_after_another plays them in turn once the first has started. Default together.", "together", "one_by_one", "one_after_another");
        animate["step"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1, ["maximum"] = 999, ["description"] = "Place in the page's order for the first one. Omit to follow the steps already there." };
        yield return Tool("animate_annotations", "Set how annotations are revealed while presenting, for step-by-step explanations and graphs that draw themselves. The page itself shows everything when not presenting." + rules, animate, [.. several, "effect"]);

        var present = Doc();
        present["action"] = AgentDrawing.Choice("next and previous move one step, then on to the next page. status only reports.", "start", "next", "previous", "go", "stop", "status");
        present["page"] = new JsonObject { ["type"] = "integer", ["minimum"] = 1, ["description"] = "Page to start on or go to." };
        present["step"] = new JsonObject { ["type"] = "integer", ["minimum"] = 0, ["maximum"] = 999, ["description"] = "With go: how many steps of the page are already shown." };
        yield return Tool("present_document", "Control a presentation in the running app. Start one only when the user asks, because it fills their screen. Does not change the document.", present, ["document_id", "action"]);

        yield return Tool("read_toolbars", "List the tools on the app's Read and Edit toolbars, in order, where the selection bar sits, and every command that can be put on a toolbar.", new(), [], true);
        var toolbar = new JsonObject
        {
            ["toolbar"] = AgentDrawing.Choice("Read is for viewing and edit for annotating. selection is the bar with colours, thickness and angle for what is chosen, which takes only position or reset.", "read", "edit", "selection"),
            ["position"] = AgentDrawing.Choice("Where the selection bar sits: in the title bar (the usual place), in a strip below the tabs or at the bottom, or floating over the page.", "title", "tabs", "bottom", "floating")
        };
        JsonObject Commands(string description) => new() { ["type"] = "array", ["items"] = Prop("string", "Command id from read_toolbars."), ["maxItems"] = 200, ["description"] = description };
        toolbar["items"] = Commands("The whole toolbar in order. | or |Name starts a group, and > starts the far end.");
        toolbar["add"] = Commands("Put these in the Favourites group.");
        toolbar["remove"] = Commands("Take these off. They stay in the menus and in the Actions search.");
        toolbar["reset"] = Prop("boolean", "Go back to the usual toolbar first. Default false.");
        yield return Tool("arrange_toolbar", "Change the app's own toolbar, its favourites or where the selection bar sits, only when the user asks. Kept on this computer. Does not change any document, and has no undo step; reset brings the usual one back.", toolbar, ["toolbar"]);

        var color = Page();
        color["point"] = AgentDrawing.List(Prop("number", "PDF points"), 2, 2, "[x,y] in PDF points, bottom-left origin before page rotation, inside the page box.");
        color["size"] = AgentDrawing.Range("Side in points of the square to average. Default 1.", 0.5, 72);
        yield return Tool("read_color", "Read the colour the page shows at a point, unsaved edits included, to match it in a drawing.", color, ["document_id", "page", "point"], true);

        JsonObject Whole(string description, int min, int max) => new() { ["type"] = "integer", ["minimum"] = min, ["maximum"] = max, ["description"] = description };
        JsonObject Figure() => new()
        {
            ["library_id"] = Prop("string", "Library from search_figures."),
            ["index"] = Whole("Figure number in the library, starting at 1.", 1, 5000)
        };
        var inspect = Figure();
        inspect["offset"] = Whole("Skip this many elements. Default 0.", 0, 100000);
        inspect["limit"] = Whole("Most elements to return. Default 50.", 1, 200);
        yield return Tool("inspect_figure", "Read a library figure without adding it: a summary, and its raw Excalidraw elements to change and add with insert_excalidraw. next_offset continues a long one.", inspect, ["library_id", "index"], true);

        var preview = Figure();
        preview["max_side"] = Whole("Longest side in pixels, default 600.", 128, 1200);
        yield return Tool("preview_figure", "See a library figure as a picture before adding it. Changes nothing.", preview, ["library_id", "index"], true);

        var more = new JsonObject
        {
            ["query"] = Prop("string", "Words from a library's title, description or author. Omit to list all."),
            ["offset"] = Whole("Skip this many results.", 0, 100000), ["limit"] = Whole("Most results. Default 50.", 1, 200),
            ["source"] = AgentDrawing.Text("Add the public library with this source, from an earlier answer, to this computer.", 500)
        };
        var online = Tool("get_more_figures", "Find public Excalidraw libraries on the internet, and add one to the app. Use it when search_figures has nothing that fits. Adding one stores it on this computer until it is removed in the Figures window.", more, []);
        online["annotations"]!["openWorldHint"] = true;
        yield return online;

        var keep = Page();
        keep["annotation_ids"] = AgentDrawing.Ids("The drawing to keep, each annotation with its group. Omit for everything drawn on the page.");
        keep["name"] = AgentDrawing.Text("Name of the figure, such as heart cycle. Needed for a drawing from a page.", 200);
        keep["path"] = AgentDrawing.Text("Full local disk path of an .excalidrawlib file, up to 20 MB, instead of all the others.", 32767);
        yield return Tool("add_figures", "Add to the app's own figures, for insert_figure to use later: what is drawn on a page, or a library file. Only when the user asks. Kept on this computer until removed in the Figures window. Does not change any document, and has no undo step.", keep, []);

        var insert = Page();
        insert["elements"] = new JsonObject
        {
            ["type"] = "array", ["minItems"] = 1, ["maxItems"] = 2000, ["items"] = new JsonObject { ["type"] = "object" },
            ["description"] = "Excalidraw elements, whole or short: type, x, y, width and height are enough, with y going down as in Excalidraw. Shortcuts: label (words in a shape or on an arrow), start and end ({\"id\":\"a\"}, the shapes an arrow joins) and children (the ids in a frame). Give this or path."
        };
        insert["path"] = AgentDrawing.Text("Full local disk path of an .excalidraw file, up to 20 MB.", 32767);
        insert["rect"] = AgentDrawing.Rect("The drawing is centred here and keeps its proportions. Omit for the middle of the page.");
        insert["as"] = AgentDrawing.Choice("Default shapes, which can be edited one by one.", "shapes", "picture");
        yield return Tool("insert_excalidraw", "Add an Excalidraw drawing as editable shapes, keeping its groups and connected arrows. Notes tell what could not be shown exactly. One undo step; does not save.", insert, ["document_id", "page"]);

        var edit = Several("One id of the drawing, which stands for its whole group. It must have come from insert_figure or insert_excalidraw.");
        edit["edits"] = new JsonObject
        {
            ["type"] = "array", ["minItems"] = 1, ["maxItems"] = 2000, ["items"] = new JsonObject { ["type"] = "object" },
            ["description"] = "Each is {op:\"add\",element,before?}, {op:\"update\",id,set} or {op:\"delete\",id}. Ids are excalidraw_id in read_page and in the answers here. set and element take the shortcuts of insert_excalidraw."
        };
        yield return Tool("edit_excalidraw", "Add, change and delete elements of an Excalidraw drawing on a page. Labels stay in the middle of their shape and joined arrows follow." + rules, edit, [.. several, "edits"]);

        var export = Page();
        export["annotation_ids"] = AgentDrawing.Ids("Annotations to include, each with its group. Omit for all of the page's.");
        export["pictures"] = Prop("boolean", "Include the data of pictures, which can be very long. Default false.");
        yield return Tool("export_excalidraw", "Give a page's drawings as an Excalidraw scene, ready to save as an .excalidraw file or to edit and add again. Changes nothing.", export, ["document_id", "page"], true);
    }
}
