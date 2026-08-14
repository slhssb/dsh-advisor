import { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { runReview, type AdvisorReviewConfig } from './review.js';

export const name = 'advisor';
export const inject = ['llm'];

export const Config = z.object({
	provider: z.string().default('deepseek-official'),
	model: z.string().default('deepseek-v4-flash'),
	maxTokens: z.number().min(1).default(512),
	maxHistoryMessages: z.number().min(1).default(40),
	interval: z.number().min(1).default(1),
	timeoutMs: z.number().min(1).default(30000),
});

/** Validated advisor configuration (the output shape of {@link Config}). */
export interface AdvisorConfig extends AdvisorReviewConfig {
	interval: number;
}

/** Per-agent review progress: last reviewed tool/result seq and reviewed-step count. */
interface ReviewState {
	lastSeq: number;
	count: number;
}

/**
 * The newest `tool/result` event seq in the session log, or undefined when the
 * agent has not executed any tool yet. Injected `[advisor]` messages are
 * ordinary `user/message` entries, so they never advance this marker and the
 * review can never recurse on itself.
 */
function latestToolResultSeq(agent: Agent): number | undefined {
	const events = agent.session.events;
	for (let i = events.length - 1; i >= 0; i--) {
		if (events[i].type === 'tool/result') return events[i].seq;
	}
	return undefined;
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
export function apply(ctx: Context, config: AdvisorConfig) {
	const reviews = new Map<string, ReviewState>();

	ctx.on('agent/disposed', ({ agent }) => {
		reviews.delete(agent.id);
	});

	ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
		const decision = await next();
		if (decision.kind !== 'enter') return decision;
		const latestSeq = latestToolResultSeq(agent);
		if (latestSeq === undefined) return decision;
		const state = reviews.get(agent.id);
		if (latestSeq <= (state?.lastSeq ?? -1)) return decision;
		const count = (state?.count ?? 0) + 1;
		reviews.set(agent.id, { lastSeq: latestSeq, count });
		if (count % config.interval !== 0) return decision;
		let reviewMsg: UserMessage | undefined;
		try {
			reviewMsg = await runReview(ctx, agent, config, signal);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.logger.warn(`advisor review failed; continuing the step: ${message}`);
			return decision;
		}
		if (reviewMsg === undefined) return decision;
		const lastClaimedIndex = decision.messages.findLastIndex((message) => messages.includes(message));
		return {
			kind: 'enter',
			messages: [
				...decision.messages.slice(0, lastClaimedIndex + 1),
				reviewMsg,
				...decision.messages.slice(lastClaimedIndex + 1),
			],
		};
	});
}
