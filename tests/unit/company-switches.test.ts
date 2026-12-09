import { NextRequest } from "next/server"
import { describe, expect, it, vi } from "vitest"
import { lobbyUrl } from "@/lib/brand"
import { MemoryQuotaStore } from "@/lib/memory-quota-store"
import { proxy } from "@/proxy"

const LIMITS = { requests: 2, tokens: 1000, tpm: 500 }

describe("DEFAULT_LOCALE", () => {
    const redirectFor = (acceptLanguage: string) =>
        proxy(
            new NextRequest("http://localhost/", {
                headers: { "accept-language": acceptLanguage },
            }),
        )?.headers.get("location")

    it("sends every visitor to the fixed locale", () => {
        vi.stubEnv("DEFAULT_LOCALE", "zh-Hant")
        expect(redirectFor("en-US,en;q=0.9")).toBe("http://localhost/zh-Hant")
    })

    it("ignores a locale the app does not have", () => {
        vi.stubEnv("DEFAULT_LOCALE", "fr")
        expect(redirectFor("ja-JP")).toBe("http://localhost/ja")
    })
})

describe("SERVER_MODELS_ONLY", () => {
    const call = (path: string, headers: Record<string, string> = {}) =>
        proxy(new NextRequest(`http://localhost${path}`, { headers }))

    it("closes the routes for a user's own models", async () => {
        vi.stubEnv("SERVER_MODELS_ONLY", "true")
        for (const path of ["/api/validate-model", "/api/provider-models"]) {
            const response = call(path)
            expect(response?.status).toBe(403)
        }
    })

    it("drops the headers that name a user's own provider, key or URL", () => {
        vi.stubEnv("SERVER_MODELS_ONLY", "true")
        const response = call("/api/chat", {
            "x-ai-provider": "openai",
            "x-ai-base-url": "https://api.openai.com/v1",
            "x-ai-api-key": "sk-test",
            "x-selected-model-id": "server:gemma:model",
        })
        // NextResponse.next passes the request headers on in these
        const overridden = response?.headers.get(
            "x-middleware-override-headers",
        )
        expect(overridden).not.toContain("x-ai-api-key")
        expect(overridden).not.toContain("x-ai-base-url")
        expect(overridden).not.toContain("x-ai-provider")
        expect(overridden).toContain("x-selected-model-id")
    })

    it("leaves requests alone when off", () => {
        expect(call("/api/validate-model")).toBeUndefined()
    })
})

describe("memory quota store", () => {
    it("refuses a request over the daily limit", () => {
        const store = new MemoryQuotaStore()
        expect(store.checkAndIncrement("u", LIMITS, "d1", "m1").allowed).toBe(
            true,
        )
        expect(store.checkAndIncrement("u", LIMITS, "d1", "m1").allowed).toBe(
            true,
        )
        expect(store.checkAndIncrement("u", LIMITS, "d1", "m1")).toMatchObject({
            allowed: false,
            type: "request",
            used: 2,
            limit: 2,
        })
        // Other users and the next day have their own counts
        expect(store.checkAndIncrement("v", LIMITS, "d1", "m1").allowed).toBe(
            true,
        )
        expect(store.checkAndIncrement("u", LIMITS, "d2", "m1").allowed).toBe(
            true,
        )
    })

    it("refuses over the daily tokens and the tokens per minute", () => {
        const store = new MemoryQuotaStore()
        const limits = { ...LIMITS, requests: 100 }
        store.recordTokens("u", 600, "d1", "m1")
        expect(store.checkAndIncrement("u", limits, "d1", "m1")).toMatchObject({
            allowed: false,
            type: "tpm",
            used: 600,
        })
        // A new minute starts the per-minute count over
        expect(store.checkAndIncrement("u", limits, "d1", "m2").allowed).toBe(
            true,
        )
        store.recordTokens("u", 500, "d1", "m3")
        expect(store.checkAndIncrement("u", limits, "d1", "m4")).toMatchObject({
            allowed: false,
            type: "token",
            used: 1100,
        })
    })

    it("lets a turn's follow-ups through without counting a request", () => {
        const store = new MemoryQuotaStore()
        const limits = { ...LIMITS, requests: 1 }
        store.checkAndIncrement("u", limits, "d1", "m1", 1, 2)
        expect(store.checkFollowUp("u", limits, "d1", "m1").allowed).toBe(true)
        expect(store.checkFollowUp("u", limits, "d1", "m1").allowed).toBe(true)
        // None left: counted as a request, over the limit of one
        expect(store.checkFollowUp("u", limits, "d1", "m1")).toMatchObject({
            allowed: false,
            type: "request",
        })
    })
})

describe("SYSTEM_PROMPT_EXTRA", () => {
    it("ends the system prompt with the server's own instructions", async () => {
        const { getSystemPrompt } = await import("@/lib/system-prompts")
        vi.stubEnv("SYSTEM_PROMPT_EXTRA", "圖上的文字預設用繁體中文。")
        expect(
            getSystemPrompt("m", false).endsWith("圖上的文字預設用繁體中文。"),
        ).toBe(true)
        expect(
            getSystemPrompt("m", true).endsWith("圖上的文字預設用繁體中文。"),
        ).toBe(true)
        vi.stubEnv("SYSTEM_PROMPT_EXTRA", "")
        expect(getSystemPrompt("m", false)).not.toContain("繁體中文")
    })
})

describe("branding", () => {
    const load = async () => {
        vi.resetModules()
        return import("@/lib/brand")
    }

    it("keeps the upstream name and icon when unset", async () => {
        vi.stubEnv("NEXT_PUBLIC_SITE_NAME", "")
        vi.stubEnv("NEXT_PUBLIC_SITE_ICON", "")
        const brand = await load()
        expect(brand.SITE_NAME).toBe("Next AI Draw.io")
        expect(brand.siteIconUrl()).toBe("/favicon-192x192.png")
        expect(brand.hasCustomIcon()).toBe(false)
    })

    it("replaces the name in titles and uses an absolute icon URL as is", async () => {
        vi.stubEnv("NEXT_PUBLIC_SITE_NAME", "wez AI 畫圖")
        vi.stubEnv("NEXT_PUBLIC_SITE_ICON", "http://10.1.1.7:8150/logo.svg")
        const brand = await load()
        expect(brand.brandTitle("Next AI Draw.io - AI 驅動的圖表產生器")).toBe(
            "wez AI 畫圖 - AI 驅動的圖表產生器",
        )
        expect(brand.siteIconUrl()).toBe("http://10.1.1.7:8150/logo.svg")
        expect(brand.hasCustomIcon()).toBe(true)
    })
})

describe("NEXT_PUBLIC_LOBBY_URL", () => {
    it("gives the lobby address when it is an http(s) URL", () => {
        vi.stubEnv("NEXT_PUBLIC_LOBBY_URL", " http://10.1.1.7:8150 ")
        expect(lobbyUrl()).toBe("http://10.1.1.7:8150")
    })

    it("is null when unset or not http(s)", () => {
        vi.stubEnv("NEXT_PUBLIC_LOBBY_URL", "")
        expect(lobbyUrl()).toBeNull()
        vi.stubEnv("NEXT_PUBLIC_LOBBY_URL", "javascript:alert(1)")
        expect(lobbyUrl()).toBeNull()
    })
})
