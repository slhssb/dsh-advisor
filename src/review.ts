import { BlockAssembler, createUserMessage } from '@deepseek-ai/dsh-llm';
import type { ContentBlock, GenerateOptions, Message, UserMessage } from '@deepseek-ai/dsh-llm';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { Context } from '@deepseek-ai/cordis';

/**
 * Review the agent's most recent tool operations with an independent model.
 *
 * System prompt for the reviewer: conservative by default — output only on a
 * REAL concern, never invent problems.
 */
const REVIEW_SYSTEM = 'You are an advisor that reviews an agent\u2019s most recent tool operations for risks, errors, and missing steps. Respond in the same language as the conversation. Only when you find a REAL concern, output a short warning beginning with ADVISORY: followed by 1-3 sentences of concrete, actionable guidance (name the specific risk, what should be checked or changed). If the work is sound or concerns are speculative, output nothing at all. Never invent problems. Prioritize: destructive/irreversible operations, contract or schema violations, deviations from the user\u2019s explicit request, and correctness bugs.';

/** Final user message appended after the recent history, prompting the review. */
const REVIEW_INSTRUCTION = 'Review the agent\u2019s most recent operations above. Output ADVISORY: ... only when there is a real concern; otherwise output nothing.';

/** Resolved advisor configuration fields consumed by the review call. */
export interface AdvisorReviewConfig {
	provider?: string;
	model?: string;
	maxTokens?: number;
	maxHistoryMessages?: number;
	timeoutMs?: number;
}

/** Concatenated text of a block stream, the reviewer's visible output. */
function textBlocks(blocks: ContentBlock[]): string {
	let text = '';
	for (const block of blocks) {
		if (block.type === 'text') text += block.text;
	}
	return text;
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
export async function runReview(
	ctx: Context,
	agent: Agent,
	config: AdvisorReviewConfig,
	signal?: AbortSignal,
): Promise<UserMessage | undefined> {
	const configured = config.provider !== undefined && config.model !== undefined && config.provider.length > 0 && config.model.length > 0
		? { provider: config.provider, model: config.model }
		: undefined;
	const latest = agent.session.requestHeader()?.config;
	const agentTarget = agent.options.provider !== undefined && agent.options.model !== undefined && agent.options.provider.length > 0 && agent.options.model.length > 0
		? { provider: agent.options.provider, model: agent.options.model }
		: undefined;
	const target = configured ?? latest ?? agentTarget;
	if (target === undefined) {
		ctx.logger.warn('advisor: no provider/model available for review; set both advisor provider/model fields, route one request, or set both AgentOptions fields');
		return undefined;
	}
	const history = agent.session.deriveMessages();
	const recent = history.slice(-(config.maxHistoryMessages ?? 40));
	const messages: Message[] = [
		...recent,
		createUserMessage({
			content: [{ type: 'text', text: REVIEW_INSTRUCTION }],
			source: { kind: 'plugin', plugin: 'dsh-advisor' },
		}),
	];
	const assembler = new BlockAssembler();
	const timeoutMs = config.timeoutMs ?? 30000;
	const effectiveSignal = signal !== undefined
		? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
		: AbortSignal.timeout(timeoutMs);
	// `purpose: 'advisor'` is transport metadata: adapters only branch on
	// 'compaction'/'session-title' and treat unknown purposes as the default.
	// The core union cannot be extended by module augmentation (TS2502/2717),
	// so the single call-site cast widens it deliberately.
	const options = {
		provider: target.provider,
		model: target.model,
		messages,
		system: REVIEW_SYSTEM,
		maxTokens: config.maxTokens ?? 512,
		sessionId: agent.session.id,
		purpose: 'advisor',
		signal: effectiveSignal,
	} as unknown as GenerateOptions;
	for await (const chunk of ctx.llm.stream(options)) assembler.push(chunk);
	const finish = assembler.finish;
	if (finish.kind === 'error' || finish.kind === 'aborted') {
		const error = new Error(finish.failure.message);
		(error as Error & { code?: string }).code = finish.failure.code;
		throw error;
	}
	const text = textBlocks(assembler.blocks()).trim();
	if (text.length === 0) return undefined;
	return createUserMessage({
		content: [{ type: 'text', text: `[advisor] ${text}` }],
		source: { kind: 'plugin', plugin: 'dsh-advisor' },
	});
}
