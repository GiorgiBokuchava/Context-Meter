/**
 * Parses Google batchexecute response bodies and extracts inner RPC payloads.
 * Detection is structural (wrb.fr envelopes) — no hardcoded RPC identifiers.
 *
 * Framed format:
 *   )]}'
 *   <byte-length>
 *   <json>
 *   <byte-length>
 *   <json>
 */
import { geminiDebug } from "./geminiDebug";

export interface BatchExecutePayload {
  innerJson: unknown;
  rpcId: string | null;
}

export interface BatchParseDiagnostics {
  frameCount: number;
  frameLengths: number[];
  jsonParseFailures: string[];
  wrbFrRecords: Array<{ rpcId: string | null; source: "frame" | "fallback" }>;
  usedFallback: boolean;
}

const ANTI_XSSI_PREFIX = ")]}'";
const WRB_FR_MARKER = '"wrb.fr"';

function isWhitespaceByte(byte: number): boolean {
  return byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d;
}

function indexOfByte(bytes: Uint8Array, target: number, from = 0): number {
  for (let index = from; index < bytes.length; index += 1) {
    if (bytes[index] === target) return index;
  }
  return -1;
}

function stripAntiXssiPrefix(text: string): string {
  if (!text.startsWith(ANTI_XSSI_PREFIX)) return text;

  let offset = ANTI_XSSI_PREFIX.length;
  while (offset < text.length && isWhitespaceByte(text.charCodeAt(offset))) {
    offset += 1;
  }
  return text.slice(offset);
}

interface LengthFrameParseResult {
  frames: unknown[];
  frameLengths: number[];
  jsonParseFailures: string[];
}

function parseLengthPrefixedFrames(text: string): LengthFrameParseResult {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const bytes = encoder.encode(text);

  const frames: unknown[] = [];
  const frameLengths: number[] = [];
  const jsonParseFailures: string[] = [];

  let offset = 0;

  while (offset < bytes.length) {
    while (offset < bytes.length && isWhitespaceByte(bytes[offset])) {
      offset += 1;
    }
    if (offset >= bytes.length) break;

    const lineEnd = indexOfByte(bytes, 0x0a, offset);
    if (lineEnd < 0) break;

    const lengthLine = decoder.decode(bytes.slice(offset, lineEnd)).trim();
    const length = Number.parseInt(lengthLine, 10);

    if (Number.isNaN(length) || length <= 0) {
      offset = lineEnd + 1;
      continue;
    }

    const frameStart = lineEnd + 1;
    const frameEnd = frameStart + length;

    if (frameEnd > bytes.length) {
      jsonParseFailures.push(
        `frame length ${length} exceeds remaining bytes (${bytes.length - frameStart} left)`,
      );
      break;
    }

    frameLengths.push(length);
    const frameText = decoder.decode(bytes.slice(frameStart, frameEnd));

    try {
      frames.push(JSON.parse(frameText));
    } catch (error) {
      jsonParseFailures.push(
        `frame #${frames.length + 1} len=${length}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }

    offset = frameEnd;
  }

  if (frames.length === 0) {
    const trimmed = text.trim();
    if (trimmed.startsWith("[")) {
      try {
        frames.push(JSON.parse(trimmed));
        frameLengths.push(trimmed.length);
      } catch (error) {
        jsonParseFailures.push(
          `single-document fallback: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  return { frames, frameLengths, jsonParseFailures };
}

function extractBalancedJsonArray(text: string, startIndex: number): string | null {
  if (text[startIndex] !== "[") return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === "\\" && inString) {
      escaped = true;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) continue;

    if (char === "[") depth += 1;
    else if (char === "]") {
      depth -= 1;
      if (depth === 0) {
        return text.slice(startIndex, index + 1);
      }
    }
  }

  return null;
}

function pushWrbFrRecord(
  node: unknown[],
  results: BatchExecutePayload[],
  wrbFrRecords: BatchParseDiagnostics["wrbFrRecords"],
  source: "frame" | "fallback",
): void {
  if (node.length < 3 || node[0] !== "wrb.fr" || typeof node[1] !== "string") {
    return;
  }

  const rpcId = node[1];
  const rawInner = node[2];

  if (typeof rawInner === "string") {
    try {
      results.push({ rpcId, innerJson: JSON.parse(rawInner) });
      wrbFrRecords.push({ rpcId, source });
    } catch {
      // Inner string is not JSON.
    }
    return;
  }

  if (rawInner !== null && rawInner !== undefined) {
    results.push({ rpcId, innerJson: rawInner });
    wrbFrRecords.push({ rpcId, source });
  }
}

function collectWrbFrPayloads(
  node: unknown,
  results: BatchExecutePayload[],
  wrbFrRecords: BatchParseDiagnostics["wrbFrRecords"],
  source: "frame" | "fallback",
): void {
  if (!Array.isArray(node)) return;

  if (node.length >= 3 && node[0] === "wrb.fr") {
    pushWrbFrRecord(node, results, wrbFrRecords, source);
  }

  for (const child of node) {
    collectWrbFrPayloads(child, results, wrbFrRecords, source);
  }
}

function extractWrbFrFallback(rawText: string): {
  payloads: BatchExecutePayload[];
  wrbFrRecords: BatchParseDiagnostics["wrbFrRecords"];
} {
  const payloads: BatchExecutePayload[] = [];
  const wrbFrRecords: BatchParseDiagnostics["wrbFrRecords"] = [];
  let searchFrom = 0;

  while (searchFrom < rawText.length) {
    const markerIndex = rawText.indexOf(WRB_FR_MARKER, searchFrom);
    if (markerIndex < 0) break;

    let start = markerIndex;
    while (start > 0 && rawText[start] !== "[") {
      start -= 1;
    }

    const jsonChunk = extractBalancedJsonArray(rawText, start);
    searchFrom = markerIndex + WRB_FR_MARKER.length;

    if (!jsonChunk) continue;

    try {
      const parsed = JSON.parse(jsonChunk);
      collectWrbFrPayloads(parsed, payloads, wrbFrRecords, "fallback");
    } catch {
      // Try next marker occurrence.
    }
  }

  return { payloads, wrbFrRecords };
}

function dedupePayloads(payloads: BatchExecutePayload[]): BatchExecutePayload[] {
  const seen = new Set<string>();
  const deduped: BatchExecutePayload[] = [];

  for (const payload of payloads) {
    const key = `${payload.rpcId ?? ""}:${JSON.stringify(payload.innerJson).slice(0, 120)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(payload);
  }

  return deduped;
}

export function parseBatchExecuteResponse(
  rawText: string,
): BatchExecutePayload[] {
  const { payloads } = parseBatchExecuteResponseWithDiagnostics(rawText);
  return payloads;
}

export function parseBatchExecuteResponseWithDiagnostics(
  rawText: string,
): { payloads: BatchExecutePayload[]; diagnostics: BatchParseDiagnostics } {
  const stripped = stripAntiXssiPrefix(rawText);
  const { frames, frameLengths, jsonParseFailures } =
    parseLengthPrefixedFrames(stripped);

  const payloads: BatchExecutePayload[] = [];
  const wrbFrRecords: BatchParseDiagnostics["wrbFrRecords"] = [];

  for (const frame of frames) {
    collectWrbFrPayloads(frame, payloads, wrbFrRecords, "frame");
  }

  let usedFallback = false;

  if (payloads.length === 0 && rawText.includes(WRB_FR_MARKER)) {
    const fallback = extractWrbFrFallback(rawText);
    payloads.push(...fallback.payloads);
    wrbFrRecords.push(...fallback.wrbFrRecords);
    usedFallback = fallback.payloads.length > 0;
  }

  const deduped = dedupePayloads(payloads);

  geminiDebug("PARSE FRAMES", {
    strippedBytes: stripped.length,
    frameCount: frames.length,
    frameLengths,
    jsonParseFailures,
  });

  geminiDebug("PARSE WRB.FR", {
    recordCount: wrbFrRecords.length,
    records: wrbFrRecords,
    usedFallback,
    payloadCount: deduped.length,
  });

  return {
    payloads: deduped,
    diagnostics: {
      frameCount: frames.length,
      frameLengths,
      jsonParseFailures,
      wrbFrRecords,
      usedFallback,
    },
  };
}
