import { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { type AdvisorReviewConfig } from './review.js';
import { type AdvisorRule } from './rules.js';
export declare const name = "advisor";
export declare const inject: string[];
export declare const Config: z<Schemastery.ObjectS<{
    provider: z<string, string>;
    model: z<string, string>;
    maxTokens: z<number, number>;
    maxHistoryMessages: z<number, number>;
    interval: z<number, number>;
    timeoutMs: z<number, number>;
    rules: z<any[], any[]>;
}>, Schemastery.ObjectT<{
    provider: z<string, string>;
    model: z<string, string>;
    maxTokens: z<number, number>;
    maxHistoryMessages: z<number, number>;
    interval: z<number, number>;
    timeoutMs: z<number, number>;
    rules: z<any[], any[]>;
}>>;
/** Validated advisor configuration (the output shape of {@link Config}). */
export interface AdvisorConfig extends AdvisorReviewConfig {
    interval: number;
    rules: AdvisorRule[];
}
/**
 * Independent-model advisory review for DeepSeek Harness. On the
 * `agent/pre-step` waterfall, after every step that produced new tool results,
 * a reviewer model audits the recent operations and injects a `[advisor]`
 * user message before the next model call (after the claimed messages, before
 * system context — the same insertion point `dsh-agent-instructions` uses).
 * Review failure degrades silently: warn log, no injection, and the
 * reviewed-seq marker still advances so the same batch is not retried.
 */
export declare function apply(ctx: Context, config: AdvisorConfig): void;
