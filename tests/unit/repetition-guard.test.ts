// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import {
    repeatedCellsStart,
    repeatedTailStart,
    repetitionGuard,
    xmlBeforeLoop,
} from "@/lib/repetition-guard"

const shape = (id: number) =>
    `<mxCell id="${id}" value="步驟 ${id}" style="step;" x="40" y="${id * 80}" w="160" h="60"/>\n`
const edge = (id: number, source: number, target: number) =>
    `<mxCell id="${id}" style="arrow;" source="${source}" target="${target}"/>\n`
const label = (id: number, parent: number) =>
    `<mxCell id="${id}" value="是" style="edgeLabel;" parent="${parent}" connectable="0"><mxGeometry x="-0.5" relative="1" as="geometry"/></mxCell>\n`

const DRAWING =
    [2, 3, 4, 5].map(shape).join("") +
    edge(6, 2, 3) +
    edge(7, 3, 4) +
    edge(8, 4, 5)
const LOOP = Array.from({ length: 30 }, (_, i) =>
    edge(20 + i, 3 + (i % 2), 4 + (i % 2)),
).join("")

async function collect(parts: any[]) {
    const seen: any[] = []
    let cancelled = false
    const source = new ReadableStream({
        pull(controller) {
            const next = parts.shift()
            if (next) controller.enqueue(next)
            else controller.close()
        },
        cancel() {
            cancelled = true
        },
    })
    const reader = source.pipeThrough(repetitionGuard()).getReader()
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        seen.push(value)
    }
    return { seen, isCancelled: () => cancelled }
}

const callParts = (xml: string) => {
    const input = JSON.stringify({ xml })
    return [
        { type: "tool-input-start", id: "c1", toolName: "display_diagram" },
        ...(input.match(/[\s\S]{1,80}/g) ?? []).map((delta) => ({
            type: "tool-input-delta",
            id: "c1",
            delta,
        })),
        { type: "tool-input-end", id: "c1" },
        {
            type: "tool-call",
            toolCallId: "c1",
            toolName: "display_diagram",
            input,
        },
        { type: "finish", finishReason: { unified: "tool-calls" }, usage: {} },
    ]
}

describe("finding a loop", () => {
    it("finds where the same connections start over", () => {
        expect(xmlBeforeLoop(DRAWING + LOOP)).toEqual({
            xml: DRAWING,
            isDone: true,
        })
    })

    it("takes a label on a repeated line for a repeated label", () => {
        const loop = Array.from(
            { length: 6 },
            (_, i) => edge(20 + i * 2, 3, 4) + label(21 + i * 2, 20 + i * 2),
        ).join("")
        const start = repeatedCellsStart(DRAWING + label(9, 7) + loop)
        expect(start).toBe((DRAWING + label(9, 7)).length)
    })

    it("finds a loop of cells whose quotes are escaped", () => {
        const loop = LOOP.replace(/ source="(\d+)"/g, ' source=\\"$1\\"')
        expect(xmlBeforeLoop(DRAWING + loop)?.xml.length).toBeLessThan(
            DRAWING.length + 200,
        )
    })

    it("leaves a drawing with the same label on every line alone", () => {
        const edges = Array.from(
            { length: 12 },
            (_, i) =>
                edge(30 + i * 2, 2, 40 + i) + label(31 + i * 2, 30 + i * 2),
        ).join("")
        expect(xmlBeforeLoop(DRAWING + edges)).toBeNull()
    })

    it("cuts a cell that repeats its own attribute", () => {
        const cell = `<mxCell id="9" source="2"${' target="8"'.repeat(80)}`
        expect(xmlBeforeLoop(DRAWING + cell)).toEqual({
            xml: DRAWING,
            isDone: false,
        })
    })

    it("finds repeated text, not ordinary text", () => {
        expect(
            repeatedTailStart(`正在繪製${"<br>\n\n".repeat(120)}`),
        ).not.toBeNull()
        const plain = Array.from({ length: 200 }, (_, i) => `第 ${i} 步。`)
        expect(repeatedTailStart(plain.join(""))).toBeNull()
    })
})

describe("repetitionGuard", () => {
    it("ends a looping call with the drawing before the loop", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {})
        const { seen, isCancelled } = await collect(callParts(DRAWING + LOOP))
        const call = seen.find((p) => p.type === "tool-call")
        expect(JSON.parse(call.input).xml).toBe(DRAWING)
        expect(seen.at(-1)).toMatchObject({
            type: "finish",
            finishReason: { unified: "tool-calls" },
        })
        await vi.waitFor(() => expect(isCancelled()).toBe(true))
    })

    it("ends a call that stops arriving, marked as cut off", async () => {
        vi.useFakeTimers()
        vi.spyOn(console, "warn").mockImplementation(() => {})
        const guard = repetitionGuard()
        const writer = guard.writable.getWriter()
        const reader = guard.readable.getReader()
        const seen: any[] = []
        const reading = (async () => {
            for (;;) {
                const { done, value } = await reader.read()
                if (done) return
                seen.push(value)
            }
        })()
        // The call's closing quote and brace never come
        for (const part of callParts(DRAWING).slice(0, -4)) {
            await writer.write(part as any)
        }
        await vi.advanceTimersByTimeAsync(16_000)
        await reading
        vi.useRealTimers()
        const call = seen.find((p) => p.type === "tool-call")
        const { xml } = JSON.parse(call.input)
        expect(xml.endsWith("<mxCell")).toBe(true)
        expect(DRAWING.startsWith(xml.slice(0, -"<mxCell".length))).toBe(true)
    })

    it("passes an ordinary call through unchanged", async () => {
        const parts = callParts(DRAWING)
        const { seen } = await collect([...parts])
        expect(seen).toEqual(parts)
    })

    it("ends thinking that writes the drawing", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {})
        const cells = Array.from({ length: 60 }, (_, i) => edge(i, i, i + 1))
        const { seen } = await collect([
            { type: "reasoning-start", id: "r" },
            ...cells.map((delta) => ({
                type: "reasoning-delta",
                id: "r",
                delta,
            })),
        ])
        expect(seen.length).toBeLessThan(20)
        expect(seen.at(-2)).toEqual({ type: "reasoning-end", id: "r" })
        expect(seen.at(-1).type).toBe("finish")
    })

    it("ends an answer that repeats itself as cut off", async () => {
        vi.spyOn(console, "warn").mockImplementation(() => {})
        const { seen } = await collect([
            { type: "text-start", id: "t" },
            ...Array.from({ length: 900 }, () => ({
                type: "text-delta",
                id: "t",
                delta: "<br>\n\n",
            })),
        ])
        expect(seen.length).toBeLessThan(250)
        expect(seen.at(-2)).toEqual({ type: "text-end", id: "t" })
        expect(seen.at(-1).finishReason.unified).toBe("length")
    })
})
