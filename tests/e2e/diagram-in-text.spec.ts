import { expect, getChatInput, openApp, test } from "./lib/fixtures"
import {
    createMockSSEResponse,
    createTextOnlyResponse,
    sse,
    toolCallEvents,
} from "./lib/helpers"

const CELL = '<mxCell id="2" value="Start" x="40" y="40" w="120" h="60"/>'
const refused = toolCallEvents("call_refused", "display_diagram", {
    xml: '<mxCell id="2" value="A"/><mxCell id="3" value="B"/><mxCell id="4" source="2" target="3"/>',
})
const brokenCall = sse([
    { type: "start", messageId: "msg_refused" },
    { type: "start-step" },
    refused.start,
    ...refused.deltas,
    refused.done,
    { type: "finish-step" },
    { type: "finish", finishReason: "tool-calls" },
])

test("a drawing written as text is asked for again and then drawn", async ({
    page,
}) => {
    const bodies: string[] = []
    await page.route("**/api/chat", async (route) => {
        bodies.push(route.request().postData() ?? "")
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body:
                bodies.length === 1
                    ? createTextOnlyResponse(
                          `Here is the plan.\n\n\`\`\`xml\n${CELL}\n\`\`\``,
                      )
                    : createMockSSEResponse(CELL, ""),
        })
    })
    await openApp(page)
    const input = getChatInput(page)
    await input.fill("Draw a start box")
    await input.press("ControlOrMeta+Enter")

    await expect.poll(() => bodies.length, { timeout: 15000 }).toBe(2)
    expect(bodies[1]).toContain("nothing was drawn or changed")
    await expect(page.getByText("Here is the plan.").first()).toBeVisible()
    await expect(page.getByText("<mxCell")).toHaveCount(0)
})

test("words after a failed call do not end the turn without a drawing", async ({
    page,
}) => {
    let requests = 0
    await page.route("**/api/chat", async (route) => {
        requests++
        await route.fulfill({
            status: 200,
            contentType: "text/event-stream",
            body:
                requests === 1
                    ? // Boxes without a position are refused
                      brokenCall
                    : requests === 2
                      ? createTextOnlyResponse("The diagram is ready.")
                      : createMockSSEResponse(CELL, ""),
        })
    })
    await openApp(page)
    const input = getChatInput(page)
    await input.fill("Draw two boxes")
    await input.press("ControlOrMeta+Enter")
    await expect.poll(() => requests, { timeout: 15000 }).toBe(3)
    await page.waitForTimeout(1000)
    expect(requests).toBe(3)
})
