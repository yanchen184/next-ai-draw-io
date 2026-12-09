import { useEffect, useState } from "react"
import { siteConfig } from "@/lib/site-config"

/** Whether the server lets users run only its own models (SERVER_MODELS_ONLY) */
export function useServerModelsOnly(): boolean {
    const [only, setOnly] = useState(false)
    useEffect(() => {
        let active = true
        void siteConfig().then((config) => {
            if (active) setOnly(!!config.serverModelsOnly)
        })
        return () => {
            active = false
        }
    }, [])
    return only
}
