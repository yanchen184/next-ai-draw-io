// @vitest-environment node
import { describe, expect, it } from "vitest"
import { chatTools } from "@/lib/chat-tools"
import { getSystemPrompt } from "@/lib/system-prompts"

describe("getSystemPrompt", () => {
    // A plan before the call, or the tools written out as text, makes Gemma
    // write the call into its answer: nothing is drawn
    it("asks for the tool call right away and leaves the tools to the request", () => {
        const prompt = getSystemPrompt("test-model", false)
        expect(prompt).toContain("call the display_diagram tool right away")
        expect(prompt).not.toContain("tool name:")
        expect(prompt).not.toContain("parameters: {")
    })

    // Shown a separate label cell, it nests that cell in the line, makes it
    // its own parent, or repeats it without end
    it("puts a line's text in the line's own value", () => {
        expect(getSystemPrompt("test-model", false)).not.toContain("edgeLabel")
        expect(chatTools.display_diagram.description).not.toContain("edgeLabel")
    })
})
