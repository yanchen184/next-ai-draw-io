"use client"

import { ChevronLeft, FilePlus } from "lucide-react"
import { useChatEngine } from "@/components/chat/chat-engine"
import { useDictionary } from "@/hooks/use-dictionary"
import { lobbyUrl } from "@/lib/brand"
import { useUiStore } from "@/stores/ui-store"

const barButtonClass =
    "flex h-8 items-center gap-1 rounded-lg px-2 text-[13px] font-medium text-foreground transition-[background-color,transform] duration-100 ease-out hover:bg-accent active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0"

interface CompanyBarProps {
    /** The start screen is on screen: nothing to go back to */
    atStart: boolean
}

/**
 * Company top bar: a link back to the lobby and a labelled "new diagram".
 * Rendered only when NEXT_PUBLIC_LOBBY_URL is set.
 */
export function CompanyBar({ atStart }: CompanyBarProps) {
    const dict = useDictionary()
    const engine = useChatEngine()
    const setMobileView = useUiStore((s) => s.setMobileView)
    const lobby = lobbyUrl()
    if (!lobby) return null

    // newChat saves the current diagram to the recent list first, and
    // offers to continue without saving when that fails
    const startOver = async () => {
        await engine.newChat()
        // Phones show the start screen in the chat view
        setMobileView("chat")
    }

    return (
        <div
            className="flex h-11 shrink-0 items-center gap-1 border-b border-border bg-card px-2"
            data-testid="company-bar"
        >
            <a
                href={lobby}
                className={barButtonClass}
                data-testid="back-to-lobby"
            >
                <ChevronLeft />
                {dict.nav.backToLobby}
            </a>
            {!atStart && (
                <button
                    type="button"
                    onClick={startOver}
                    disabled={engine.isBusy}
                    className={`${barButtonClass} ml-auto`}
                    data-testid="company-new-diagram"
                >
                    <FilePlus />
                    {dict.nav.newChat}
                </button>
            )}
        </div>
    )
}
