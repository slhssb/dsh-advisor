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
export declare const RuleSchema: z<Schemastery.ObjectS<{
    id: z<string, string>;
    pattern: z<string, string>;
    message: z<string, string>;
    action: z<"warn" | "block", "warn" | "block">;
    tools: z<string[], string[]>;
    enabled: z<boolean, boolean>;
}>, Schemastery.ObjectT<{
    id: z<string, string>;
    pattern: z<string, string>;
    message: z<string, string>;
    action: z<"warn" | "block", "warn" | "block">;
    tools: z<string[], string[]>;
    enabled: z<boolean, boolean>;
}>>;
/**
 * Parse and validate a raw config entry into an {@link AdvisorRule}. Returns
 * undefined for malformed entries (missing fields, bad action) so callers can
 * skip them with a warning instead of crashing.
 */
export declare function parseRule(raw: unknown): AdvisorRule | undefined;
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
export declare function extractLatestToolCall(agent: Agent): ToolCallInfo | undefined;
/** Split enabled rules into fired warn/block buckets for the given tool call. */
export declare function matchRules(rules: AdvisorRule[], tool: ToolCallInfo): {
    warn: AdvisorRule[];
    block: AdvisorRule[];
};
