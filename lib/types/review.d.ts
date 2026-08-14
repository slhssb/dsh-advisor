import type { UserMessage } from '@deepseek-ai/dsh-llm';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';
/** Resolved advisor configuration fields consumed by the review call. */
export interface AdvisorReviewConfig {
    provider?: string;
    model?: string;
    maxTokens?: number;
    maxHistoryMessages?: number;
    timeoutMs?: number;
}
/**
 * Run one review: route the reviewer model, send the recent derived history
 * plus the review instruction, and return an injectable `[advisor]` user
 * message. Returns `undefined` when the reviewer has nothing to say or no
 * provider/model route is available; throws on LLM failure so the caller
 * degrades loudly (warn log) without blocking the agent.
 *
 * The API key is never handled here: adapters resolve it per request through
 * `ctx.credentials` (the `deepseek-official` adapter defaults to the
 * `DEEPSEEK_API_KEY` environment variable).
 */
export declare function runReview(ctx: Context, agent: Agent, config: AdvisorReviewConfig, signal?: AbortSignal): Promise<UserMessage | undefined>;
