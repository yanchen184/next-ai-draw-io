// @vitest-environment node
import { describe, expect, it } from "vitest"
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
})
