import { describe, expect, it } from "vitest"
import { splitDiagramText } from "@/lib/diagram-in-text"

const CELL = '<mxCell id="2" value="開始" x="40" y="40" w="120" h="60"/>'

describe("splitDiagramText", () => {
    it.each([
        [
            "a code fence after a plan",
            `我會畫流程圖。\n\n\`\`\`xml\n${CELL}\n\`\`\``,
        ],
        [
            "the call written as a tag",
            `我會畫流程圖。\n\n<display_diagram xml="${CELL}"/>`,
        ],
        [
            "the model's own call syntax",
            `我會畫流程圖。\n\ncall:display_diagram{xml:<|"|>${CELL}`,
        ],
    ])("finds the drawing in %s", (_, text) => {
        const split = splitDiagramText(text)
        expect(split?.words).toBe("我會畫流程圖。")
        expect(split?.diagram).toContain("開始")
    })

    it("finds an edit written as a tag", () => {
        const text = `<edit_diagram operations='[{"operation": "update"}]'/>`
        expect(splitDiagramText(text)?.words).toBe("")
    })

    it("leaves an answer about the tools alone", () => {
        expect(
            splitDiagramText(
                "我可以用 edit_diagram 修改圖，每個 mxCell 是一格。",
            ),
        ).toBeNull()
    })
})
