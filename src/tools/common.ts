import type { CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { DATE_PRESETS, type DateRange, type IsoDate } from "../admob/dates.js";
import { formatError } from "../errors.js";

export const accountIdSchema = z
  .string()
  .optional()
  .describe(
    "AdMob publisher ID, e.g. pub-1234567890123456. Optional: defaults to ADMOB_ACCOUNT_ID or the only account.",
  );

export const dateRangeSchema = z
  .object({
    preset: z
      .enum(DATE_PRESETS)
      .optional()
      .describe(
        "Relative range in the account time zone. last_N_days end yesterday (today excluded).",
      ),
    start_date: z.string().optional().describe("YYYY-MM-DD, inclusive. Use instead of preset."),
    end_date: z.string().optional().describe("YYYY-MM-DD, inclusive. Defaults to today."),
  })
  .optional()
  .describe("Date range. Defaults to last_7_days.");

export const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

export function ok(text: string, structured: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent: structured };
}

/** Runs a handler and converts thrown errors into tool errors the agent can read. */
export async function safely(handler: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await handler();
  } catch (err) {
    return { isError: true, content: [{ type: "text", text: formatError(err) }] };
  }
}

export function rangeText(range: DateRange): string {
  return range.start === range.end ? range.start : `${range.start} → ${range.end}`;
}

/** Note about AdMob data latency when a range touches the last two days. */
export function freshnessNote(
  range: DateRange,
  today: IsoDate,
  yesterday: IsoDate,
): string | undefined {
  if (range.end >= today) return "Today's data is incomplete and keeps changing.";
  if (range.end >= yesterday)
    return "Yesterday's data may still be updating (AdMob finalizes estimates over ~24-48h).";
  return undefined;
}
