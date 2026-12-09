/**
 * Quota counters kept in the server's memory, for one server process without
 * DynamoDB (QUOTA_STORE=memory). Same rules as lib/dynamo-quota-manager; the
 * counts start over when the process restarts.
 */

export interface QuotaLimits {
    requests: number
    tokens: number
    tpm: number
}

export interface QuotaCheckResult {
    allowed: boolean
    error?: string
    type?: "request" | "token" | "tpm"
    used?: number
    limit?: number
}

interface Counts {
    reqCount: number
    tokenCount: number
    lastMinute?: string
    tpmCount: number
    followUpsLeft: number
}

export class MemoryQuotaStore {
    private day = ""
    private readonly users = new Map<string, Counts>()

    /** The user's counts for the day; a new day drops the day before's */
    private counts(user: string, day: string): Counts {
        if (day !== this.day) {
            this.users.clear()
            this.day = day
        }
        let counts = this.users.get(user)
        if (!counts) {
            counts = {
                reqCount: 0,
                tokenCount: 0,
                tpmCount: 0,
                followUpsLeft: 0,
            }
            this.users.set(user, counts)
        }
        return counts
    }

    checkAndIncrement(
        user: string,
        limits: QuotaLimits,
        day: string,
        minute: string,
        increment = 1,
        followUps = 0,
    ): QuotaCheckResult {
        const counts = this.counts(user, day)
        const tpmCount = counts.lastMinute === minute ? counts.tpmCount : 0
        if (limits.requests > 0 && counts.reqCount >= limits.requests) {
            return {
                allowed: false,
                type: "request",
                error: "Daily request limit exceeded",
                used: counts.reqCount,
                limit: limits.requests,
            }
        }
        if (limits.tokens > 0 && counts.tokenCount >= limits.tokens) {
            return {
                allowed: false,
                type: "token",
                error: "Daily token limit exceeded",
                used: counts.tokenCount,
                limit: limits.tokens,
            }
        }
        if (limits.tpm > 0 && tpmCount >= limits.tpm) {
            return {
                allowed: false,
                type: "tpm",
                error: "Rate limit exceeded (tokens per minute)",
                used: tpmCount,
                limit: limits.tpm,
            }
        }
        counts.reqCount += increment
        if (followUps > 0) counts.followUpsLeft = followUps
        return { allowed: true }
    }

    checkFollowUp(
        user: string,
        limits: QuotaLimits,
        day: string,
        minute: string,
    ): QuotaCheckResult {
        const counts = this.counts(user, day)
        const underTokens =
            !(limits.tokens > 0) || counts.tokenCount < limits.tokens
        if (counts.followUpsLeft > 0 && underTokens) {
            counts.followUpsLeft -= 1
            return { allowed: true }
        }
        return this.checkAndIncrement(user, limits, day, minute)
    }

    recordTokens(
        user: string,
        tokens: number,
        day: string,
        minute: string,
    ): void {
        if (!Number.isFinite(tokens) || tokens <= 0) return
        const counts = this.counts(user, day)
        counts.tpmCount =
            counts.lastMinute === minute ? counts.tpmCount + tokens : tokens
        counts.lastMinute = minute
        counts.tokenCount += tokens
    }
}
