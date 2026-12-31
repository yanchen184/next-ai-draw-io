import { describe, expect, it } from "vitest"
import { parentLoopError, repairCellAttributes } from "../src/cell-repair.ts"
import { prepareNewDiagram } from "../src/new-diagram.ts"

const BOXES = `<mxCell id="2" value="A" style="rounded=1;" x="40" y="40" w="120" h="60"/>
<mxCell id="3" value="B" style="rounded=1;" x="40" y="200" w="120" h="60"/>`

function draw(cell: string) {
    const out = prepareNewDiagram(`${BOXES}\n${cell}`)
    if (!out.ok) throw new Error(out.error)
    const doc = new DOMParser().parseFromString(out.xml, "text/xml")
    return (id: string) => doc.querySelector(`mxCell[id="${id}"]`)
}

describe("a style written in two places", () => {
    it("merges a second style attribute, whose entries win", () => {
        const cell = draw(
            '<mxCell id="4" style="endArrow=block;" source="2" target="3" style="exitX=0.5;exitY=1;"/>',
        )
        const style = cell("4")?.getAttribute("style") ?? ""
        expect(style).toContain("endArrow=block;exitX=0.5;exitY=1;")
        expect(cell("4")?.getAttribute("target")).toBe("3")
    })

    it("takes in pairs written after the attributes", () => {
        const cell = draw(
            '<mxCell id="4" style="endArrow=block;" source="2" target="3" exitX=0.5;exitY=1;"/>',
        )
        expect(cell("4")?.getAttribute("style")).toContain("exitX=0.5;exitY=1;")
    })

    it("drops escaped quotes inside the style", () => {
        const cell = draw(
            '<mxCell id="4" style="endArrow=block;\\"\\"" source="2" target="3" exitX=0.5;"/>',
        )
        expect(cell("4")?.getAttribute("style")).toContain(
            "endArrow=block;exitX=0.5;",
        )
    })

    it("reads attributes whose quotes were escaped", () => {
        const cell = draw(
            '<mxCell id="4" style="endArrow=block;\\" source=\\"2\\" target=\\"3\\"/>',
        )
        expect(cell("4")?.getAttribute("target")).toBe("3")
        expect(cell("4")?.getAttribute("style")).toContain("endArrow=block;")
    })

    it("closes a line whose end is written as />", () => {
        const cell = draw(
            '<mxCell id="4" source="2" target="3"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="10" y="90"/></Array></mxGeometry>\n/>',
        )
        expect(cell("4")?.getAttribute("target")).toBe("3")
    })

    it("leaves a well-formed cell as written", () => {
        expect(repairCellAttributes(BOXES)).toBe(BOXES)
    })
})

describe("a cell that is its own parent", () => {
    it("drops a line label that names itself", () => {
        const cell = draw(
            '<mxCell id="4" source="2" target="3"/><mxCell id="5" value="是" style="edgeLabel;" parent="5" connectable="0"><mxGeometry x="-0.5" relative="1" as="geometry"/></mxCell>',
        )
        expect(cell("5")).toBeNull()
        expect(cell("4")).not.toBeNull()
    })

    it("puts shapes in a circle of parents on the page", () => {
        const cell = draw(
            '<mxCell id="4" value="C" parent="5" x="300" y="40" w="120" h="60"/><mxCell id="5" value="D" parent="4" x="300" y="200" w="120" h="60"/>',
        )
        expect(cell("4")?.getAttribute("parent")).toBe("1")
        expect(cell("5")?.getAttribute("parent")).toBe("1")
    })

    it("allows the same id on two pages", () => {
        const page = (parent: string, id: string) =>
            `<diagram id="${id}"><mxCell id="a" parent="${parent}"/><mxCell id="b" parent="1"/></diagram>`
        expect(
            parentLoopError(
                `<mxfile>${page("b", "p1")}${page("1", "p2")}</mxfile>`,
            ),
        ).toBeNull()
    })
})

describe("a label written inside its line", () => {
    it("goes behind the line and stays its label", () => {
        const cell = draw(
            '<mxCell id="4" source="2" target="3"><mxCell id="5" value="是" style="edgeLabel;" parent="4" connectable="0"><mxGeometry x="-0.5" relative="1" as="geometry"/></mxCell></mxCell>',
        )
        expect(cell("4")?.getAttribute("target")).toBe("3")
        expect(cell("5")?.getAttribute("parent")).toBe("4")
        expect(cell("5")?.parentElement?.tagName).toBe("root")
    })
})

describe("shapes without a position", () => {
    const LINE = '<mxCell id="4" source="2" target="3"/>'

    it("are sent back to the model instead of a blank page", () => {
        const out = prepareNewDiagram(
            `<mxCell id="2" value="A" style="rounded=1;"/><mxCell id="3" value="B" style="rounded=1;"/>${LINE}`,
        )
        expect(out.ok).toBe(false)
        if (out.ok) return
        expect(out.error).toContain("not drawn: 2, 3.")
    })

    it("does not mind shapes with custom data", () => {
        const out = prepareNewDiagram(
            `<object id="2" label="A" owner="x"><mxCell style="rounded=1;" x="40" y="40" w="120" h="60"/></object><mxCell id="3" value="B" x="40" y="200" w="120" h="60"/>${LINE}`,
        )
        expect(out.ok).toBe(true)
    })
})
