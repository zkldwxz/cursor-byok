//! Wire types for the desktop diagnostic and provider management endpoints.
export type FaultMode = "error" | "timeout" | "stall" | "garbage";
export interface FaultInput {
  model_hash: string;
  mode: FaultMode;
  status_code: number;
  after_ms: number;
  message?: string | null;
}
export interface FaultRule extends FaultInput {
  hit_count: number;
  message: string | null;
}
export interface Faults {
  rules: FaultRule[];
}
export interface PresetInput {
  name: string;
  note?: string;
  model_hashes: string[];
}
export interface ProviderPreset extends PresetInput {
  id: string;
  note: string;
  updated_at_ms: number;
}
export interface Presets {
  active_preset_id: string | null;
  presets: ProviderPreset[];
}
export interface CostCall {
  call_id: string;
  run_id: string | null;
  model_display_name: string;
  status: string;
  created_at_ms: number;
  duration_ms: number | null;
  ttft_ms: number | null;
  input_tokens: number | null;
  cache_read_tokens: number | null;
  output_tokens: number | null;
  estimated_cost: number | null;
  currency: string | null;
  error_message: string | null;
}
export interface ConversationCost {
  conversation_id: string;
  run_count: number;
  call_count: number;
  total_input_tokens: number;
  total_cache_read_tokens: number;
  total_cache_write_tokens: number;
  total_output_tokens: number;
  cache_hit_ratio: number | null;
  total_duration_ms: number;
  costs_by_currency: { currency: string; total_cost: number }[];
  by_model: {
    model_hash: string | null;
    display_name: string;
    calls: number;
    input_tokens: number;
    cache_read_tokens: number;
    output_tokens: number;
    avg_ttft_ms: number | null;
    total_cost: number | null;
    currency: string | null;
  }[];
  tool_hotspots: { tool_name: string; invocations: number; total_result_bytes: number; avg_duration_ms: number | null }[];
  calls: CostCall[];
}
export interface DiagnosticPack {
  exported_at_ms: number;
  version: string;
  conversation_id: string;
  cost: ConversationCost;
  calls: unknown[];
  traces: unknown[];
  redacted: true;
}
