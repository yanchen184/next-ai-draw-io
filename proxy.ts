import { match as matchLocale } from "@formatjs/intl-localematcher"
import Negotiator from "negotiator"
import type { NextRequest } from "next/server"
import { NextResponse } from "next/server"
import { i18n } from "./lib/i18n/config"
import {
    serverModelsOnly,
    USER_MODEL_HEADERS,
    USER_MODEL_ROUTES,
} from "./lib/server-models-only"

// Taiwan, Hong Kong and Macau write Traditional Chinese
const TRADITIONAL_CHINESE = /^zh-(hant|tw|hk|mo)\b/i

function getLocale(request: NextRequest): string {
    // DEFAULT_LOCALE: every visitor starts in this language, whatever the
    // browser asks for; a language picked in the settings is still restored
    const fixed = process.env.DEFAULT_LOCALE
    if (fixed && (i18n.locales as readonly string[]).includes(fixed)) {
        return fixed
    }

    // Negotiator expects plain object so we need to transform headers
    const negotiatorHeaders: Record<string, string> = {}
    request.headers.forEach((value, key) => {
        negotiatorHeaders[key] = value
    })

    // @ts-expect-error locales are readonly
    const locales: string[] = i18n.locales

    // The browser's languages in order of preference. Negotiator would match
    // zh-TW to zh if given the locales, so map Traditional Chinese first and
    // let intl-localematcher pick the locale.
    const languages = new Negotiator({ headers: negotiatorHeaders })
        .languages()
        .filter(isLanguageTag)
        .map((language) =>
            TRADITIONAL_CHINESE.test(language) ? "zh-Hant" : language,
        )

    return matchLocale(languages, locales, i18n.defaultLocale)
}

// The locale that a path's first segment names: the locale itself, in any
// case (/zh-hant, /EN), a regional Chinese tag (/zh-TW, /zh-CN), or a locale
// with a region's two letters after it (/en-US, /ja-JP)
function localeOfSegment(segment: string): string | undefined {
    if (TRADITIONAL_CHINESE.test(segment)) return "zh-Hant"
    if (/^zh-(hans|cn|sg)\b/i.test(segment)) return "zh"
    const language = segment.replace(/-[a-z]{2}$/i, "").toLowerCase()
    return i18n.locales.find((locale) => locale.toLowerCase() === language)
}

// intl-localematcher throws on a malformed tag, and "*" is not a tag
function isLanguageTag(language: string): boolean {
    try {
        Intl.getCanonicalLocales(language)
        return true
    } catch {
        return false
    }
}

// SERVER_MODELS_ONLY: the routes for a user's own models are closed, and
// the headers that name a user's own provider, key or URL are dropped, so
// every request runs on a model the server set up
function onlyServerModels(request: NextRequest) {
    const route = request.nextUrl.pathname
    if (USER_MODEL_ROUTES.some((path) => route.startsWith(path))) {
        return NextResponse.json(
            { error: "This server offers only its own models." },
            { status: 403 },
        )
    }
    const headers = new Headers(request.headers)
    for (const name of USER_MODEL_HEADERS) headers.delete(name)
    return NextResponse.next({ request: { headers } })
}

export function proxy(request: NextRequest) {
    const pathname = request.nextUrl.pathname

    if (pathname.startsWith("/api/")) {
        // With ORIGIN_SECRET set, API calls must come through the CDN that
        // adds this header. A call straight to the origin could fake the
        // CLIENT_IP_HEADER and get a fresh quota for every made-up IP.
        const secret = process.env.ORIGIN_SECRET
        if (secret && request.headers.get("x-origin-secret") !== secret) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 })
        }
        if (serverModelsOnly()) return onlyServerModels(request)
        return
    }

    // Skip static files and Next.js internals
    if (
        pathname.startsWith("/_next/") ||
        pathname.startsWith("/drawio") ||
        pathname.includes("/favicon") ||
        /\.(.*)$/.test(pathname)
    ) {
        return
    }

    // Check if there is any supported locale in the pathname
    const first = pathname.split("/")[1]
    const pathLocale = localeOfSegment(first)

    // A locale written another way goes to the page's own address. Taken
    // for a page's name, it would get a locale in front
    // (/zh-Hant/zh-hant/about): a permanent redirect to a 404.
    if (pathLocale && pathLocale !== first) {
        const url = request.nextUrl.clone()
        url.pathname = `/${pathLocale}${pathname.slice(first.length + 1)}`
        return NextResponse.redirect(url, 308)
    }

    // Redirect if there is no locale
    if (!pathLocale) {
        const locale = getLocale(request)

        // Redirect to localized path. Cloning nextUrl keeps the basePath
        // (NEXT_PUBLIC_BASE_PATH) and query string, which
        // new URL("/...", request.url) would drop.
        const url = request.nextUrl.clone()
        url.pathname = `/${locale}${pathname}`
        // A page is only ever at its localized path, so say so with a
        // permanent redirect; with a temporary one, search engines keep the
        // path without a locale as the page's address. The home page stays
        // temporary: it is the entry point that picks the visitor's language.
        return NextResponse.redirect(url, pathname === "/" ? 307 : 308)
    }
}

export const config = {
    // API routes (for ORIGIN_SECRET), and pages without `/_next/` assets
    matcher: [
        "/api/:path*",
        "/((?!api|_next/static|_next/image|favicon.ico).*)",
    ],
}
