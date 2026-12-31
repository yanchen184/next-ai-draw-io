/**
 * A model sometimes writes the drawing, or the tool call that should make
 * it, into its answer or its thinking and calls no tool: nothing is drawn.
 */

// A cell or style with attributes, or a tool's name opened like a call
const DRAWING =
    /<mx(?:Cell|Style|GraphModel)\b[^>]*=|<mxfile\b|\b(?:display|edit|append)_diagram\s*(?:\{|\(|\s\w+=)/

// What introduces the drawing: a code fence, or the opening of the call
const LEAD_IN = /(?:```[\w-]*|<|call:|\s)+$/

/** The words before the drawing and the drawing itself, or null without one */
export function splitDiagramText(
    text: string,
): { words: string; diagram: string } | null {
    const at = text.search(DRAWING)
    if (at === -1) return null
    return {
        words: text.slice(0, at).replace(LEAD_IN, ""),
        diagram: text.slice(at),
    }
}
