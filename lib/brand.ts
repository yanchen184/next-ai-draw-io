import { getAssetUrl } from "@/lib/base-path"

const DEFAULT_SITE_NAME = "Next AI Draw.io"

// Both are build-time values (NEXT_PUBLIC_*), inlined into the bundle
export const SITE_NAME: string =
    process.env.NEXT_PUBLIC_SITE_NAME?.trim() || DEFAULT_SITE_NAME

const customIcon = process.env.NEXT_PUBLIC_SITE_ICON?.trim() || ""

/** The app icon URL: NEXT_PUBLIC_SITE_ICON (absolute URL or public path), else the bundled icon */
export function siteIconUrl(): string {
    if (!customIcon) return getAssetUrl("/favicon-192x192.png")
    return /^https?:\/\//.test(customIcon)
        ? customIcon
        : getAssetUrl(customIcon)
}

export function hasCustomIcon(): boolean {
    return customIcon.length > 0
}

/** A title with the default product name replaced by SITE_NAME */
export function brandTitle(title: string): string {
    return title.replaceAll(DEFAULT_SITE_NAME, SITE_NAME)
}

/** The company lobby's address (NEXT_PUBLIC_LOBBY_URL, http or https only), else null */
export function lobbyUrl(): string | null {
    const url = process.env.NEXT_PUBLIC_LOBBY_URL?.trim() || ""
    return /^https?:\/\//.test(url) ? url : null
}
