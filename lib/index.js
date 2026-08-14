import z from '@deepseek-ai/schemastery';
import { runReview } from './review.js';
import { extractLatestToolCall, matchRules, parseRule } from './rules.js';
export const name = 'advisor';
export const inject = ['llm'];
export const Config = z.object({
    provider: z.string().default('deepseek-official'),
    model: z.string().default('deepseek-v4-flash'),
    maxTokens: z.number().min(1).default(512),
    maxHistoryMessages: z.number().min(1).default(40),
    interval: z.number().min(1).default(1),
    timeoutMs: z.number().min(1).default(30000),
    rules: z.array(z.any()).default([]),
});
/**
/** The newest `tool/result` event seq in the session log, or undefined when the
 * agent has not executed any tool yet. Injected `[advisor]` messages are
 * ordinary `user/message` entries, so they never advance this marker and the
 * review can never recurse on itself.
 */
function latestToolResultSeq(agent) {
    const events = agent.session.events;
    for (let i = events.length - 1; i >= 0; i--) {
        if (events[i].type === 'tool/result')
            return events[i].seq;
    }
    return undefined;
}
/** A plugin-owned advisory message, visible to the agent on the next step. */
function createAdvisorMessage(text) {
    return {
        role: 'user',
        content: [{ type: 'text', text }],
        source: { kind: 'plugin', plugin: 'dsh-advisor' },
    };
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
export function apply(ctx, config) {
    const reviews = new Map();
    ctx.on('agent/disposed', ({ agent }) => {
        reviews.delete(agent.id);
    });
    ctx.on('agent/pre-step', async ({ agent, messages, signal }, next) => {
        const decision = await next();
        if (decision.kind !== 'enter')
            return decision;
        const latestSeq = latestToolResultSeq(agent);
        if (latestSeq === undefined)
            return decision;
        const state = reviews.get(agent.id);
        if (latestSeq <= (state?.lastSeq ?? -1))
            return decision;
        const count = (state?.count ?? 0) + 1;
        reviews.set(agent.id, { lastSeq: latestSeq, count });
        if (count % config.interval !== 0)
            return decision;
        // 1. Deterministic rules: zero-cost pre-check that never fails. A fired
        //    `block` rule rejects the step outright (drops the claimed batch);
        //    `warn` rules become an injected message below.
        // `Config.rules` is untyped (any[]) to keep the exported Config shape free
        // of internal schema types; entries are validated here and bad ones skipped.
        const rules = (config.rules ?? []).map((raw) => {
            const rule = parseRule(raw);
            if (rule === undefined)
                ctx.logger.warn(`advisor: skipping invalid rule: ${JSON.stringify(raw)}`);
            return rule;
        }).filter((rule) => rule !== undefined);
        const tool = extractLatestToolCall(agent);
        const ruleMessages = [];
        if (tool !== undefined) {
            const { warn, block } = matchRules(rules, tool);
            if (block.length > 0) {
                for (const rule of block) {
                    ctx.logger.warn(`[advisor] rule "${rule.id}" blocked the step: ${rule.message}`);
                }
                return { kind: 'reject' };
            }
            if (warn.length > 0) {
                const text = warn.map((rule) => `- ${rule.message}`).join('\n');
                ctx.logger.warn(`[advisor] rule(s) fired for tool ${tool.name}: ${warn.map((r) => r.id).join(', ')}`);
                ruleMessages.push(createAdvisorMessage(`[advisor] Rule check:\n${text}`));
            }
        }
        // 2. LLM review: independent model audit; failure degrades silently.
        let reviewMsg;
        try {
            reviewMsg = await runReview(ctx, agent, config, signal);
        }
        catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            ctx.logger.warn(`advisor review failed; continuing the step: ${message}`);
            reviewMsg = undefined;
        }
        const injections = [...ruleMessages, ...(reviewMsg === undefined ? [] : [reviewMsg])];
        if (injections.length === 0)
            return decision;
        const lastClaimedIndex = decision.messages.findLastIndex((message) => messages.includes(message));
        return {
            kind: 'enter',
            messages: [
                ...decision.messages.slice(0, lastClaimedIndex + 1),
                ...injections,
                ...decision.messages.slice(lastClaimedIndex + 1),
            ],
        };
    });
}
