import type { Agent } from '@deepseek-ai/dsh-agent';
import z from '@deepseek-ai/schemastery';

/**
 * Deterministic advisory rule: match the latest tool call (name + arguments)
 * against a regular expression and either inject a warning (`warn`, default)
 * or reject the step (`block`, explicit opt-in). Rules are user-authored and
 * loaded from the plugin config; unlike the LLM review they cost nothing and
 * never fail — an invalid pattern is skipped with a warning.
 */
export interface AdvisorRule {
	/** Stable rule identifier, surfaced in logs. */
	id: string;
	/** Case-insensitive JS regular expression matched against `name + arguments`. */
	pattern: string;
	/** Advisory text injected when the rule fires. */
	message: string;
	/** `warn` injects a guidance message; `block` rejects the step (drops it). */
	action: 'warn' | 'block';
	/** Optional tool-name filter: at least one entry must be a substring of the tool name. */
	tools?: string[];
	/** Set to false to disable without removing the rule. */
	enabled: boolean;
}

export const RuleSchema = z.object({
	id: z.string(),
	pattern: z.string(),
	message: z.string(),
	action: z.union([z.const('warn'), z.const('block')]).default('warn'),
	tools: z.array(z.string()).default([]),
	enabled: z.boolean().default(true),
});

/**
 * Parse and validate a raw config entry into an {@link AdvisorRule}. Returns
 * undefined for malformed entries (missing fields, bad action) so callers can
 * skip them with a warning instead of crashing.
 */
export function parseRule(raw: unknown): AdvisorRule | undefined {
	// Required fields are checked by hand: schemastery's z.string() resolves a
	// missing field to '' instead of throwing, which would turn a rule without
	// a pattern into a match-everything rule.
	if (typeof raw !== 'object' || raw === null) return undefined;
	const candidate = raw as Record<string, unknown>;
	if (typeof candidate.id !== 'string' || candidate.id.length === 0) return undefined;
	if (typeof candidate.pattern !== 'string' || candidate.pattern.length === 0) return undefined;
	if (typeof candidate.message !== 'string' || candidate.message.length === 0) return undefined;
	let parsed: {
		id: string;
		pattern: string;
		message: string;
		action: 'warn' | 'block';
		tools: string[];
		enabled: boolean;
	};
	try {
		[parsed] = z.resolve(raw, RuleSchema, {});
	} catch {
		return undefined;
	}
	return {
		id: parsed.id,
		pattern: parsed.pattern,
		message: parsed.message,
		action: parsed.action,
		tools: parsed.tools.length > 0 ? parsed.tools : undefined,
		enabled: parsed.enabled,
	};
}

/** The tool call that produced the latest tool result, if it can be located. */
export interface ToolCallInfo {
	name: string;
	/** `name + JSON.stringify(arguments)` — the string patterns match against. */
	argsText: string;
}

/**
 * Walk the session log backwards to the newest `tool/call` event and pull the
 * tool name + raw arguments JSON. dsh types the record flat
 * (`data.name` + `data.arguments`); returns undefined when no call exists,
 * in which case rules simply do not fire.
 */
export function extractLatestToolCall(agent: Agent): ToolCallInfo | undefined {
	const events = agent.session.events;
	for (let i = events.length - 1; i >= 0; i--) {
		const event = events[i];
		if (event.type !== 'tool/call') continue;
		const { name, arguments: args } = event.data;
		if (name.length === 0) continue;
		return { name, argsText: `${name} ${args}` };
	}
	return undefined;
}

/** Split enabled rules into fired warn/block buckets for the given tool call. */
export function matchRules(rules: AdvisorRule[], tool: ToolCallInfo): { warn: AdvisorRule[]; block: AdvisorRule[] } {
	const warn: AdvisorRule[] = [];
	const block: AdvisorRule[] = [];
	for (const rule of rules) {
		if (rule.enabled === false) continue;
		if (rule.tools && rule.tools.length > 0) {
			const lower = tool.name.toLowerCase();
			if (!rule.tools.some((entry) => lower.includes(entry.toLowerCase()))) continue;
		}
		let regex: RegExp;
		try {
			regex = new RegExp(rule.pattern, 'i');
		} catch {
			continue; // invalid pattern: skip silently, the author sees no crash
		}
		if (regex.test(tool.argsText)) (rule.action === 'block' ? block : warn).push(rule);
	}
	return { warn, block };
}
