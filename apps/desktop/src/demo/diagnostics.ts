//! Derives cost and diagnostic fixtures from the same call records viewed on the Calls page.
import type { ConversationCost, LlmCall, ModelPrice } from "../shared/api";
import { callTokens } from "../features/calls/callMetrics.ts";

type Pricing = (call: LlmCall) => ModelPrice | undefined;
const sum = <T>(rows: T[], n: (row: T) => number | null | undefined) => rows.reduce((a, r) => a + (n(r) ?? 0), 0);
const ratio = (a: number, b: number) => b ? a / b : null;
export function responseChunks(c: LlmCall) {
  if (!c.detailed) return [];
  const first = (c.ttfb_ms ?? 0) + 10, text = c.ttft_ms ?? first;
  const duration = c.duration_ms ?? text;
  const times = [first, c.ttfr_ms ?? first, text];
  for (const fraction of [.03, .08, .15, .25, .4, .46, .62, .7, .85, 1]) {
    times.push(Math.round(text + (duration - text) * fraction));
  }
  return times.filter((time) => time <= duration).map((time, i) => {
    const event = i === 0
      ? "response.created"
      : i === times.length - 1 && c.duration_ms !== null
      ? "response.completed"
      : "response.output_text.delta";
    const payload = event.endsWith(".delta")
      ? { type: event, delta: ["Example ", "response ", "chunk "][i % 3] }
      : { type: event, response: { id: "demo-" + c.call_id, model: c.model_id, status: c.status } };
    const data = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    return { seq: i + 1, received_offset_ms: time, data, byte_count: new TextEncoder().encode(data).length };
  });
}

export function estimatedCost(c: LlmCall, price?: ModelPrice) {
  if (!price) return null;
  const tokens = callTokens(c);
  return ((tokens.input ?? 0) * price.input_per_million +
    tokens.read * (price.cache_read_per_million ?? price.input_per_million) +
    tokens.write * (price.cache_write_per_million ?? price.input_per_million) +
    (tokens.output ?? 0) * price.output_per_million) / 1e6;
}
export function conversationCost(id: string, rows: LlmCall[], pricing: Pricing): ConversationCost {
  const calls = rows.map((c) => {
    const p = pricing(c);
    return {
      call_id: c.call_id,
      run_id: c.run_id,
      status: c.status,
      model_display_name: c.display_name,
      created_at_ms: c.created_at_ms,
      ttft_ms: c.ttft_ms,
      duration_ms: c.duration_ms,
      input_tokens: callTokens(c).totalInput,
      output_tokens: c.output_tokens,
      cache_read_tokens: c.cache_read_tokens,
      estimated_cost: estimatedCost(c, p),
      currency: p?.currency ?? null,
      error_message: c.error_message,
    };
  });
  const currencies = [...new Set(calls.flatMap((c) => c.currency ?? []))];
  const by_model = [...new Set(rows.map((c) => c.model_hash))].map((hash) => {
    const group = rows.filter((c) => c.model_hash === hash), price = pricing(group[0]);
    return {
      model_hash: hash,
      display_name: group[0].display_name,
      calls: group.length,
      input_tokens: sum(group, (c) => callTokens(c).totalInput),
      cache_read_tokens: sum(group, (c) => c.cache_read_tokens),
      output_tokens: sum(group, (c) => c.output_tokens),
      avg_ttft_ms: ratio(sum(group, (c) => c.ttft_ms), group.filter((c) => c.ttft_ms !== null).length),
      total_cost: price ? sum(group, (c) => estimatedCost(c, price)) : null,
      currency: price?.currency ?? null,
    };
  });
  const tools = new Map<string, number>();
  rows.forEach((c) => {
    for (let i = 0; i < (c.launched_tool_count ?? 0); i++) {
      const name = ["Read", "Shell", "Grep"][i % 3];
      tools.set(name, (tools.get(name) ?? 0) + 1);
    }
  });
  return {
    conversation_id: id,
    run_count: new Set(rows.map((c) => c.run_id)).size,
    call_count: rows.length,
    total_input_tokens: sum(calls, (c) => c.input_tokens),
    total_output_tokens: sum(calls, (c) => c.output_tokens),
    total_cache_read_tokens: sum(calls, (c) => c.cache_read_tokens),
    total_cache_write_tokens: sum(rows, (c) => c.cache_write_tokens),
    cache_hit_ratio: ratio(sum(calls, (c) => c.cache_read_tokens), sum(calls, (c) => c.input_tokens)),
    total_duration_ms: sum(calls, (c) => c.duration_ms),
    costs_by_currency: currencies.map((currency) => ({
      currency,
      total_cost: sum(calls.filter((c) => c.currency === currency), (c) => c.estimated_cost),
    })),
    by_model,
    tool_hotspots: [...tools].map(([tool_name, invocations], i) => ({
      tool_name,
      invocations,
      total_result_bytes: invocations * (1040 + i * 88),
      avg_duration_ms: 86 + i * 32,
    })),
    calls,
  };
}
