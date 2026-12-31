// Schemas for the agent tools for lessons and videos on a page. The app checks every value again in agentMedia.ts and lesson.ts.
using System.Text.Json.Nodes;
using static PDFy.AgentMcp;

namespace PDFy;

internal static class AgentMedia
{
    private const string LessonFormat = "A lesson is data, never code: {title, width, height, background, caption_height, caption_size, title_color, ms, steps, shapes}. "
        + "The drawing is width by height in its own units with y going down, and the caption goes under it on white, with Restart, Back and Next. "
        + "steps: [{title, caption, picture}], where picture is an optional PNG or JPEG data address shown in that step only. "
        + "shapes: each has type, from and to (first and last step it shows in, counting from 1; default 1 and the end), effect (fade, draw or none), delay (0 to 0.9 of ms), color, thickness, opacity, dash. "
        + "Types: rect and ellipse {x,y,w,h,fill}, rect also round; line {points,arrow}; polygon {points,fill}; text {x,y,text,size,weight,align}, where y is the middle of the line; "
        + "grid {x,y,cell,rows,colors}, where each row is a word of digits that pick a colour. Colours are #rrggbb.";

    internal static IEnumerable<JsonObject> Tools()
    {
        const string edits = " Agent-made ones only. One undo step; does not save.";
        JsonObject Lesson(string description) => new() { ["type"] = "object", ["description"] = description };
        JsonObject Whole(string description, int min, int max) => new() { ["type"] = "integer", ["minimum"] = min, ["maximum"] = max, ["description"] = description };
        JsonObject One(string description)
        {
            var p = Page();
            p["annotation_id"] = AgentDrawing.Text(description, 100);
            return p;
        }
        JsonObject Replaces() => new()
        {
            ["type"] = "object", ["additionalProperties"] = false, ["required"] = new JsonArray("file", "items"),
            ["properties"] = new JsonObject
            {
                ["file"] = AgentDrawing.Text("Name of the one file all of them are, play or record.", 255),
                ["items"] = new JsonObject { ["type"] = "array", ["minItems"] = 1, ["maxItems"] = 20, ["items"] = Prop("string", "Id from inspect_media, such as page-open."), ["description"] = "Exactly what to take away from this page." }
            },
            ["description"] = "Take away an older way to play a file on this page, in the same undo step. Each item is refused, and nothing changes, when it does anything else, was made by the owner, or is a file something left behind still plays."
        };
        void Options(JsonObject p)
        {
            p["autoplay"] = Prop("boolean", "Start by itself, without sound, when the page comes into view. It stops when the page is left. Default false.");
            p["loop"] = Prop("boolean", "Start again at the end. Default false.");
            p["full"] = Prop("boolean", "Fill the whole page while it plays, then go back to its place. Default false.");
        }

        var inspect = Page();
        inspect["file"] = AgentDrawing.Text("Only what is, plays or records this file, and list the other pages that play it.", 255);
        inspect["saved"] = Prop("boolean", "Read the saved file again from the disk instead of the open document, to check what was really written. Default false.");
        yield return Tool("inspect_media", "List the lessons, videos, pinned files, buttons and page-open action of a page, with ids, what each does, whether an agent may take it away, and a SHA-256 of each file. Runs nothing.", inspect, ["document_id", "page"], true);

        var add = Page();
        add["rect"] = AgentDrawing.Rect("The lesson fits in its middle, in proportion. Omit for the middle of the page.");
        add["lesson"] = Lesson(LessonFormat + " Give this or path.");
        add["path"] = AgentDrawing.Text("Full local disk path of a .lesson.json file with the same data, up to 20 MB.", 32767);
        add["replaces"] = Replaces();
        yield return Tool("add_lesson", "Put an interactive lesson on a page. Each click goes one step on and the caption changes in place. It scales with the zoom and is kept in the PDF. One undo step; does not save.", add, ["document_id", "page"]);

        var update = One("The lesson, from inspect_media or add_lesson.");
        update["rect"] = AgentDrawing.Rect("New area; the lesson keeps its proportions.");
        update["lesson"] = Lesson("The whole lesson again, in the form add_lesson takes.");
        update["path"] = AgentDrawing.Text("Full local disk path of a .lesson.json file, instead of lesson.", 32767);
        update["step"] = Whole("Change only the words of this step.", 1, 100);
        update["title"] = Prop("string", "With step: its title. Empty removes it.");
        update["caption"] = Prop("string", "With step: its caption.");
        yield return Tool("update_lesson", "Change a lesson, one step's words, or its area." + edits, update, ["document_id", "page", "annotation_id"]);

        var read = One("The lesson, from inspect_media.");
        read["pictures"] = Prop("boolean", "Include the data of pictures, which can be very long. Default false.");
        yield return Tool("read_lesson", "Read a lesson's steps, captions and shapes.", read, ["document_id", "page", "annotation_id"], true);

        var preview = One("The lesson, from inspect_media.");
        preview["step"] = Whole("Step to see, counting from 1.", 1, 100);
        preview["width"] = Whole("Width in pixels, default 1000.", 200, 1800);
        yield return Tool("preview_lesson", "See one step of a lesson as a picture. Does not move the reader's lesson.", preview, ["document_id", "page", "annotation_id", "step"], true);

        var video = Page();
        video["path"] = AgentDrawing.Text("Full local disk path of an MP4, MOV or WebM file, up to 100 MB. It is copied into the PDF.", 32767);
        video["rect"] = AgentDrawing.Rect("The video fits in its middle, in proportion. Omit for the middle of the page.");
        Options(video);
        video["replaces"] = Replaces();
        yield return Tool("add_video", "Put a video on a page, playing in its place with its own controls. It scales with the zoom. One undo step; does not save.", video, ["document_id", "page", "path"]);

        var change = One("The video, or a pinned video to show on the page itself, from inspect_media.");
        change["rect"] = AgentDrawing.Rect("New area; the video keeps its proportions. Needed for a pinned video.");
        Options(change);
        yield return Tool("update_video", "Change how a video on a page plays, or its area, or turn a pinned video into one." + edits, change, ["document_id", "page", "annotation_id"]);
    }
}
