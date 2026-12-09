/**
 * SERVER_MODELS_ONLY=true: users can run only the server's own models. The
 * settings hide the Models tab, and the API ignores a user's own provider,
 * key and base URL, so no request goes to a model the server did not set up.
 */
export function serverModelsOnly(): boolean {
    return process.env.SERVER_MODELS_ONLY === "true"
}

/** Request headers that name a user's own provider, credentials or endpoint */
export const USER_MODEL_HEADERS = [
    "x-ai-provider",
    "x-ai-base-url",
    "x-ai-api-key",
    "x-ai-model",
    "x-aws-access-key-id",
    "x-aws-secret-access-key",
    "x-aws-region",
    "x-aws-session-token",
    "x-vertex-api-key",
] as const

/** API routes that only serve models on a user's own credentials */
export const USER_MODEL_ROUTES = [
    "/api/validate-model",
    "/api/provider-models",
] as const
