import {
    type LanguageModelMiddleware,
    parsePartialJson,
    wrapLanguageModel,
} from "ai"
import { readAttributes } from "@/packages/mcp-server/src/xml-attributes.ts"

/**
 * Smaller models can fall into a loop: every shape is drawn, and then the
 * same connections are written over and over until the output limit is
 * reached, minutes later. The guard reads along, ends such an answer at
 * once, and keeps what was written before the loop.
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
// How much must be written between two checks
const CHECK_EVERY = 500

const XML_TOOLS = new Set(["display_diagram", "append_diagram"])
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
        const attrs = readAttributes(xml.slice(start, starts[i + 1]))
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

/** The drawing's XML before its loop, or null while there is none */
export function xmlBeforeLoop(xml: string): string | null {
    const cells = repeatedCellsStart(xml)
    if (cells !== null) return xml.slice(0, cells)
    const tail = repeatedTailStart(xml)
    return tail === null ? null : completeCells(xml.slice(0, tail))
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
    const finish = (
        controller: Controller,
        unified: "tool-calls" | "length",
    ) => {
        for (const [id, type] of open) controller.enqueue({ type, id })
        controller.enqueue({
            type: "finish",
            finishReason: { unified, raw: "repetition" },
            usage: UNKNOWN_USAGE,
        })
        // Cancels the request, so the model stops writing too
        controller.terminate()
    }

    return new TransformStream({
        async transform(part, controller) {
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
                    if (text === null || repeatedTailStart(text) === null)
                        return
                    console.warn("[repetition] Ended an answer that repeats")
                    finish(controller, "length")
                    return
                }
                case "tool-input-delta": {
                    const toolName = toolNames.get(part.id) ?? ""
                    if (!XML_TOOLS.has(toolName)) return
                    const json = grown(part.id, part.delta)
                    if (json === null) return
                    const { value } = await parsePartialJson(json)
                    const input = value as { xml?: unknown } | undefined
                    if (typeof input?.xml !== "string") return
                    const xml = xmlBeforeLoop(input.xml)
                    if (xml === null) return
                    console.warn(
                        `[repetition] Ended a ${toolName} call that repeats, kept ${xml.length} of ${input.xml.length} characters`,
                    )
                    controller.enqueue({ type: "tool-input-end", id: part.id })
                    controller.enqueue({
                        type: "tool-call",
                        toolCallId: part.id,
                        toolName,
                        input: JSON.stringify({ ...input, xml }),
                    })
                    finish(controller, "tool-calls")
                }
            }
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
