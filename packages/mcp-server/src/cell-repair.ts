/**
 * Repairs of single cells that smaller models get wrong in the same way
 * again when they are asked to send the drawing once more: a style written
 * in two places, a label inside its line, and a cell that is its own parent.
 */

import { readAttributes, type TagAttribute } from "./xml-attributes.ts"

const styleText = (parts: string[]) =>
    parts
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => (part.endsWith(";") ? part : `${part};`))
        .join("")

// A cell's quoted attributes, then style pairs without an attribute name:
// <mxCell id="9" style="arrow;" source="2" target="3" exitX=0;exitY=0.5;"/>
const LOOSE_STYLE =
    /(<mxCell\b(?:\s+[\w:.-]+="[^"]*")*)\s+((?:\w+=[^\s"'<>;=]*;)+)"?(?=\s*\/?>)/g

// Escaped quotes inside a style: style="arrow;\"arrow\""
const QUOTED_IN_STYLE = /(\sstyle="[^"\\]*)\\"([^"\\]*)\\"(?=")/g

// Attributes with their quotes escaped: style="arrow;\" x=\"360\" target=\"4\"/>
const ESCAPED_ATTRIBUTES = /<mxCell\b[^<>]*=\\"[^<>]*>/g

// The end of a self-closing cell behind a geometry of its own
const STRAY_CELL_END = /(<\/mxGeometry>\s*)\/>/g

// Whole cells written inside another cell, which holds nothing else
const ATTRS = `(?:[^<>"']|"[^"]*"|'[^']*')*`
const CELLS_IN_CELL = new RegExp(
    `(<mxCell\\b${ATTRS})(?<!/)>\\s*((?:<mxCell\\b${ATTRS}(?:(?<=/)>|>(?:(?!</?mxCell\\b)[\\s\\S])*</mxCell>)\\s*)+)</mxCell>`,
    "g",
)

// A cell's opening tag whose attributes are all quoted
const CELL_TAG = /<mxCell\b((?:\s+[\w:.-]+="[^"]*")+)(\s*\/?>)/g

/**
 * One style attribute per cell. Style pairs outside it are moved in, and a
 * second style goes behind the first, where its entries win as overrides
 * after a named style do. Of any other repeated attribute the first stays.
 */
export function repairCellAttributes(xml: string): string {
    return xml
        .replace(QUOTED_IN_STYLE, "$1$2")
        .replace(ESCAPED_ATTRIBUTES, (tag) => tag.replaceAll('\\"', '"'))
        .replace(STRAY_CELL_END, "$1</mxCell>")
        .replace(LOOSE_STYLE, '$1 style="$2"')
        .replace(CELL_TAG, (tag, attrText: string, end: string) => {
            const attrs = readAttributes(attrText)
            const names = new Set(attrs.map((a) => a.name))
            if (names.size === attrs.length) return tag
            const style = styleText(
                attrs.filter((a) => a.name === "style").map((a) => a.value),
            )
            const text = [...names]
                .map((name) => {
                    const first = attrs.find((a) => a.name === name)
                    return ` ${name}="${name === "style" ? style : first?.value}"`
                })
                .join("")
            return `<mxCell${text}${end}`
        })
}

/** Cells written inside the line or shape they belong to go behind it */
export function unnestCells(xml: string): string {
    return xml.replace(CELLS_IN_CELL, (block, cell: string, inner: string) =>
        // (draw.io's own label cells are nested on purpose)
        /\sas="valueLabel"/.test(inner) ? block : `${cell}/>\n${inner}`,
    )
}

interface CellTag {
    id: string
    parent: string
    attrs: TagAttribute[]
}

/** The cells of one page that are their own parent, directly or in a circle */
function cellsInParentLoop(page: string): CellTag[] {
    const cells = [
        ...page.matchAll(/<mxCell\b(?:[^<>"']|"[^"]*"|'[^']*')*>/g),
    ].flatMap(([tag]) => {
        const attrs = readAttributes(tag)
        const id = attrs.find((a) => a.name === "id")?.value
        const parent = attrs.find((a) => a.name === "parent")?.value
        return id && parent ? [{ id, parent, attrs }] : []
    })
    const parentOf = new Map(cells.map((c) => [c.id, c.parent]))
    return cells.filter((cell) => {
        const seen = new Set<string>()
        let at: string | undefined = cell.parent
        while (at !== undefined && at !== cell.id && !seen.has(at)) {
            seen.add(at)
            at = parentOf.get(at)
        }
        return at === cell.id
    })
}

// Ids are unique within a page only
const pagesOf = (xml: string) => xml.split(/(?=<diagram\b)/)

/** draw.io refuses the whole drawing with "Self Reference" for such a cell */
export function parentLoopError(xml: string): string | null {
    for (const page of pagesOf(xml)) {
        const [cell] = cellsInParentLoop(page)
        if (cell) {
            return `Invalid XML: Cell "${cell.id}" is its own parent. parent names the container a shape is in, or the edge a label is on; leave it out for every other cell.`
        }
    }
    return null
}

/**
 * Take the cells out of their parent loop: a line's label, which has no line
 * to sit on, is removed, and any other cell goes on the page.
 */
export function repairParentLoops(xml: string): string {
    return pagesOf(xml)
        .map((page) => {
            const looped = new Set(cellsInParentLoop(page).map((c) => c.id))
            if (looped.size === 0) return page
            return page.replace(
                /<mxCell\b((?:[^<>"'/]|"[^"]*"|'[^']*')*)(?:\/>|>([\s\S]*?)<\/mxCell>)/g,
                (cell, attrText: string) => {
                    const attrs = readAttributes(attrText)
                    const get = (name: string) =>
                        attrs.find((a) => a.name === name)?.value
                    if (!looped.has(get("id") ?? "")) return cell
                    const isLabel =
                        get("connectable") === "0" ||
                        /(^|;)edgeLabel(;|$)/.test(get("style") ?? "")
                    if (isLabel) return ""
                    const parent = attrs.find((a) => a.name === "parent")
                    if (!parent) return cell
                    const at = "<mxCell".length
                    return `${cell.slice(0, at + parent.start)} parent="1"${cell.slice(at + parent.end)}`
                },
            )
        })
        .join("")
}

/**
 * A box written without a position or size is no shape to draw.io, which
 * leaves it out without a word: the page can stay blank. Returns the error
 * for the model when a line leads to such a cell. `root` is a page's root
 * element with its compact cells expanded.
 */
export function placelessShapeError(root: Element): string | null {
    const cells = Array.from(root.querySelectorAll("mxCell"))
    // (a wrapped cell's id is on its wrapper)
    const idOf = (cell: Element) =>
        cell.getAttribute("id") ?? cell.parentElement?.getAttribute("id")
    const drawn = (cell: Element) =>
        cell.getAttribute("vertex") === "1" || cell.getAttribute("edge") === "1"
    const placeless = new Set(cells.filter((c) => !drawn(c)).map(idOf))
    const missing = new Set(
        cells
            .filter((c) => c.getAttribute("edge") === "1")
            .flatMap((c) => [
                c.getAttribute("source"),
                c.getAttribute("target"),
            ])
            .filter((id) => id !== null && placeless.has(id)),
    )
    if (missing.size === 0) return null
    return `Shapes without a position and size are not drawn: ${[...missing].slice(0, 20).join(", ")}. Write x, y, w and h on every shape, e.g. <mxCell id="2" value="Start" style="rounded=1;" x="40" y="40" w="160" h="60"/>.`
}
