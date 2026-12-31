import { expect, getChatInput, openApp, test } from "./lib/fixtures"
import { createMockSSEResponse, createTextOnlyResponse } from "./lib/helpers"

const CELL = '<mxCell id="2" value="Start" x="40" y="40" w="120" h="60"/>'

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
