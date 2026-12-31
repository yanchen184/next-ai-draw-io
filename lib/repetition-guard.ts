import {
    type LanguageModelMiddleware,
    parsePartialJson,
    wrapLanguageModel,
} from "ai"
import { readAttributes } from "@/packages/mcp-server/src/xml-attributes.ts"

/**
 * Smaller models can fall into a loop: every shape is drawn, and then the
 * same connections are written over and over until the output limit is
 * reached, minutes later. Or they write the drawing into their answer or
 * thinking, where nothing draws it. The guard reads along, ends such an
 * answer at once, and keeps what was drawn before the loop.
 */

type WrappedModel = Parameters<typeof wrapLanguageModel>[0]["model"]
type StreamResult = Awaited<
    ReturnType<NonNullable<LanguageModelMiddleware["wrapStream"]>>
>
type StreamPart =
    StreamResult["stream"] extends ReadableStream<infer Part> ? Part : never

// This many cells in a row that each repeat an earlier one are a loop
const REPEATED_CELLS = 6
// Text whose last characters repeat a piece of at most LONGEST_PIECE
const REPEATED_TEXT = 600
const LONGEST_PIECE = 120
// This many cells in the answer or the thinking are the drawing itself
const CELLS_IN_TEXT = 3
// How much must be written between two checks
const CHECK_EVERY = 500

const XML_TOOLS = new Set(["display_diagram", "append_diagram"])
// An endpoint may send a tool call line by line (vLLM's Gemma parser does):
// a loop inside one cell never ends its line, and nothing arrives any more
const STALLED_MS = 15_000
// Marks a drawing as cut off: the browser then asks for the rest
const CUT_OFF = "<mxCell"
// What makes two cells the same drawing on the canvas
const SAME_CELL = new Set("value source target x y w h width height".split(" "))

/** Where the text starts to repeat itself up to its end, or null */
export function repeatedTailStart(text: string): number | null {
    if (text.length < REPEATED_TEXT) return null
    const from = text.length - REPEATED_TEXT
    for (let size = 1; size <= LONGEST_PIECE; size++) {
        let at = text.length - 1
        while (at - size >= 0 && text[at] === text[at - size]) at--
        // (the first piece is not a repetition yet)
        if (at < from) return at + 1
    }
    return null
}

/** Where a run of cells that repeat earlier cells starts, or null */
export function repeatedCellsStart(xml: string): number | null {
    const starts = [...xml.matchAll(/<mxCell\b/g)].map((m) => m.index)
    const drawn = new Map<string, string>()
    const seen = new Set<string>()
    let run: number[] = []
    // The last cell may still be missing its end
    for (const [i, start] of starts.slice(0, -1).entries()) {
        // (some models escape the quotes twice)
        const cell = xml.slice(start, starts[i + 1]).replaceAll('\\"', '"')
        const attrs = readAttributes(cell)
        const get = (name: string) => attrs.find((a) => a.name === name)?.value
        const own = attrs
            .filter((a) => SAME_CELL.has(a.name))
            .map((a) => `${a.name}=${a.value}`)
        // A label is the same when it sits on the same line, whatever the id
        const parent = get("parent")
        const same = [...own, `parent=${drawn.get(parent ?? "") ?? parent}`]
            .sort()
            .join("|")
        drawn.set(get("id") ?? "", same)
        run = own.length > 0 && seen.has(same) ? [...run, start] : []
        seen.add(same)
        if (run.length >= REPEATED_CELLS) return run[0]
    }
    return null
}

/** The XML up to its last complete cell */
function completeCells(xml: string): string {
    const lastOpen = xml.lastIndexOf("<mxCell")
    const last = xml.slice(lastOpen)
    const isWhole =
        /^<mxCell\b(?:[^<>"']|"[^"]*"|'[^']*')*\/>/.test(last) ||
        last.includes("</mxCell>")
    return isWhole ? xml : xml.slice(0, lastOpen)
}

/**
 * The drawing's XML before its loop, or null while there is none. Cells that
 * start over mean the drawing was done; a loop inside a cell does not.
 */
export function xmlBeforeLoop(
    xml: string,
): { xml: string; isDone: boolean } | null {
    const cells = repeatedCellsStart(xml)
    if (cells !== null) return { xml: xml.slice(0, cells), isDone: true }
    const tail = repeatedTailStart(xml)
    if (tail === null) return null
    return { xml: completeCells(xml.slice(0, tail)), isDone: false }
}

const UNKNOWN_USAGE = {
    inputTokens: {
        total: undefined,
        noCache: undefined,
        cacheRead: undefined,
        cacheWrite: undefined,
    },
    outputTokens: { total: undefined, text: undefined, reasoning: undefined },
}

/** Ends the model's stream when its text or its drawing starts to loop */
export function repetitionGuard(): TransformStream<StreamPart, StreamPart> {
    // Text, thinking and tool input written so far, by part id
    const written = new Map<string, { text: string; checkedAt: number }>()
    const toolNames = new Map<string, string>()
    const open = new Map<string, "text-end" | "reasoning-end">()

    /** The part's text when enough was added since the last check */
    const grown = (id: string, delta: string): string | null => {
        const before = written.get(id) ?? { text: "", checkedAt: 0 }
        const text = before.text + delta
        const isDue = text.length - before.checkedAt >= CHECK_EVERY
        written.set(id, {
            text,
            checkedAt: isDue ? text.length : before.checkedAt,
        })
        return isDue ? text : null
    }

    type Controller = TransformStreamDefaultController<StreamPart>
    let ended = false
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const finish = (
        controller: Controller,
        unified: "tool-calls" | "length",
    ) => {
        ended = true
        clearTimeout(stallTimer)
        for (const [id, type] of open) controller.enqueue({ type, id })
        controller.enqueue({
            type: "finish",
            finishReason: { unified, raw: "repetition" },
            usage: UNKNOWN_USAGE,
        })
        // Cancels the request, so the model stops writing too
        controller.terminate()
    }

    /** Ends the call here when its drawing loops, or has stalled */
    const checkCall = async (
        controller: Controller,
        id: string,
        hasStalled: boolean,
    ) => {
        const toolName = toolNames.get(id) ?? ""
        const { value } = await parsePartialJson(written.get(id)?.text)
        const input = value as { xml?: unknown } | undefined
        if (ended || typeof input?.xml !== "string") return
        const drawn = input.xml
        // (a provider may send the whole input at once, after a long wait)
        const stalled =
            hasStalled && drawn.includes("<mxCell")
                ? { xml: completeCells(drawn), isDone: false }
                : null
        const kept = xmlBeforeLoop(drawn) ?? stalled
        if (!kept) return
        console.warn(
            `[repetition] Ended a ${toolName} call that repeats, kept ${kept.xml.length} of ${drawn.length} characters`,
        )
        // A continuation that loops as well ends the drawing as it is
        const isCutOff = !kept.isDone && toolName === "display_diagram"
        controller.enqueue({ type: "tool-input-end", id })
        controller.enqueue({
            type: "tool-call",
            toolCallId: id,
            toolName,
            input: JSON.stringify({
                ...input,
                xml: isCutOff ? kept.xml + CUT_OFF : kept.xml,
            }),
        })
        finish(controller, "tool-calls")
    }

    return new TransformStream({
        async transform(part, controller) {
            if (ended) return
            clearTimeout(stallTimer)
            controller.enqueue(part)
            switch (part.type) {
                case "text-start":
                    open.set(part.id, "text-end")
                    return
                case "reasoning-start":
                    open.set(part.id, "reasoning-end")
                    return
                case "text-end":
                case "reasoning-end":
                    open.delete(part.id)
                    return
                case "tool-input-start":
                    toolNames.set(part.id, part.toolName)
                    return
                case "text-delta":
                case "reasoning-delta": {
                    const text = grown(part.id, part.delta)
                    if (text === null) return
                    // The drawing written where nothing draws it: the
                    // browser asks for it again (lib/diagram-in-text.ts),
                    // so waiting for its end only takes longer
                    const isDrawing =
                        (text.match(/<mxCell\b/g)?.length ?? 0) >= CELLS_IN_TEXT
                    if (!isDrawing && repeatedTailStart(text) === null) return
                    console.warn(
                        `[repetition] Ended an answer that ${isDrawing ? "writes the drawing as text" : "repeats"}`,
                    )
                    finish(controller, "length")
                    return
                }
                case "tool-input-delta": {
                    if (!XML_TOOLS.has(toolNames.get(part.id) ?? "")) return
                    if (grown(part.id, part.delta) !== null) {
                        await checkCall(controller, part.id, false)
                    }
                    if (ended) return
                    stallTimer = setTimeout(() => {
                        // (fails when the browser stopped the answer meanwhile)
                        checkCall(controller, part.id, true).catch((error) =>
                            console.warn("[repetition]", error),
                        )
                    }, STALLED_MS)
                }
            }
        },
        flush() {
            clearTimeout(stallTimer)
        },
    })
}

export function withRepetitionGuard(model: WrappedModel): WrappedModel {
    return wrapLanguageModel({
        model,
        middleware: {
            specificationVersion: "v3",
            async wrapStream({ doStream }) {
                const { stream, ...rest } = await doStream()
                return {
                    stream: stream.pipeThrough(repetitionGuard()),
                    ...rest,
                }
            },
        },
    })
}
