import { readFileSync, statSync } from 'node:fs';

const MAX_TRANSCRIPT_BYTES = 32 * 1024 * 1024;

// Official standard API list prices, USD per 1M tokens.
export const DEFAULT_RATES = Object.freeze({
  'gemini-4-carbon': Object.freeze({ input: 4, cache: 0.2, output: 20 }),
  'gemini-4-argon': Object.freeze({ input: 4, cache: 0.2, output: 20 }),
  'gemini-4-neon': Object.freeze({ input: 3, cache: 0.15, output: 15 }),
  'gemini-4-hydrogen': Object.freeze({ input: 1.5, cache: 0.075, output: 7.5 }),
  'gemini-3-1-pro': Object.freeze({ input: 1.25, cache: 0.125, output: 10 }),
  'gemini-3-pro': Object.freeze({ input: 1.25, cache: 0.125, output: 10 }),
  'gemini-2-5-pro': Object.freeze({ input: 1.25, cache: 0.125, output: 10 }),
  'gemini-3-8-flash': Object.freeze({ input: 0.3, cache: 0.03, output: 2.5 }),
  'gemini-3-7-flash': Object.freeze({ input: 0.3, cache: 0.03, output: 2.5 }),
  'gemini-3-6-flash': Object.freeze({ input: 0.3, cache: 0.03, output: 2.5 }),
  'gemini-3-5-flash': Object.freeze({ input: 0.3, cache: 0.03, output: 2.5 }),
  'gemini-3-flash': Object.freeze({ input: 0.3, cache: 0.03, output: 2.5 }),
  'gemini-2-5-flash': Object.freeze({ input: 0.3, cache: 0.03, output: 2.5 }),
  'claude-opus-5-5': Object.freeze({ input: 4, cache: 0.2, cacheWrite: 5, output: 20 }),
  'claude-sonnet-5-5': Object.freeze({ input: 2, cache: 0.1, cacheWrite: 2.5, output: 10 }),
  'claude-opus-4-6': Object.freeze({ input: 5, cache: 0.5, cacheWrite: 6.25, output: 25 }),
  'claude-opus-4-5': Object.freeze({ input: 5, cache: 0.5, cacheWrite: 6.25, output: 25 }),
  'claude-sonnet-4-6': Object.freeze({ input: 3, cache: 0.3, cacheWrite: 3.75, output: 15 }),
  'claude-sonnet-4-5': Object.freeze({ input: 3, cache: 0.3, cacheWrite: 3.75, output: 15 }),
  'claude-haiku-4-5': Object.freeze({ input: 1, cache: 0.1, cacheWrite: 1.25, output: 5 }),
  'gpt-oss-120b': Object.freeze({ input: 0.15, cache: 0.0375, output: 0.6 }),
});

/**
 * Normalize model display names or IDs (including Orchestrator labels and effort suffixes)
 * into a canonical key matching DEFAULT_RATES.
 */
export function normalizeModelKey(label) {
  const raw = String(label || '').trim();
  if (!raw) return '';

  if (/orchestrator/i.test(raw)) {
    const claude = raw.match(/claude[\s-]*(opus|sonnet|haiku)[\s-]*(\d+)[.-](\d+)/i);
    if (claude) return `claude-${claude[1].toLowerCase()}-${claude[2]}-${claude[3]}`;
    const flash = raw.match(/gemini[\s-]*(\d+(?:\.\d+)?)[\s-]*flash/i);
    if (flash) return `gemini-${flash[1].replace(/\./g, '-')}-flash`;
    if (/neon/i.test(raw)) return 'gemini-4-neon';
    if (/argon/i.test(raw)) return 'gemini-4-argon';
    if (/carbon/i.test(raw)) return 'gemini-4-carbon';
    if (/hydrogen/i.test(raw)) return 'gemini-4-hydrogen';
    return 'gemini-4-hydrogen';
  }

  let key = raw
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .trim()
    .replace(/[\s.]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  const effortSuffixRe = /-(?:low|medium|high|xhigh|max|thinking)$/;
  while (effortSuffixRe.test(key)) {
    key = key.replace(effortSuffixRe, '');
  }
  return key;
}

/**
 * Resolve pricing rates by exact match or longest prefix match.
 */
export function resolveModelRate(modelLabel) {
  const key = normalizeModelKey(modelLabel);
  if (!key) return null;
  if (DEFAULT_RATES[key]) return DEFAULT_RATES[key];

  let bestKey = '';
  for (const candidate of Object.keys(DEFAULT_RATES)) {
    if (key.startsWith(`${candidate}-`) && candidate.length > bestKey.length) {
      bestKey = candidate;
    }
  }
  return bestKey ? DEFAULT_RATES[bestKey] : null;
}

function nonNeg(value) {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Calculate USD cost for a single turn/request with cache-aware pricing.
 */
export function calculateTurnCost({
  model,
  inputTokens = 0,
  cacheReadTokens = 0,
  cacheWriteTokens = 0,
  outputTokens = 0,
} = {}) {
  const rate = resolveModelRate(model);
  if (!rate) return null;

  const inTok = nonNeg(inputTokens);
  const cacheRead = nonNeg(cacheReadTokens);
  const cacheWrite = nonNeg(cacheWriteTokens);
  const outTok = nonNeg(outputTokens);
  const writeRate = Number.isFinite(rate.cacheWrite) ? rate.cacheWrite : rate.input;

  const usd = (
    inTok * rate.input +
    cacheRead * rate.cache +
    cacheWrite * writeRate +
    outTok * rate.output
  ) / 1e6;

  return Number.isFinite(usd) ? usd : null;
}

/**
 * Parse a JSONL transcript file to aggregate session tokens and exact per-turn cost.
 */
export function parseTranscriptUsage(transcriptPath, fallbackModel = '') {
  if (typeof transcriptPath !== 'string' || !transcriptPath.trim()) return null;
  const path = transcriptPath.trim();

  let stat;
  try {
    stat = statSync(path);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_TRANSCRIPT_BYTES) return null;

  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    return null;
  }

  let totalInput = 0;
  let totalCacheRead = 0;
  let totalCacheWrite = 0;
  let totalOutput = 0;
  let totalUsd = 0;
  let pricedTurns = 0;
  let turns = 0;

  for (const line of raw.split('\n')) {
    if (!line) continue;
    if (
      !line.includes('"input_tokens"') &&
      !line.includes('"output_tokens"') &&
      !line.includes('"cache_read_tokens"') &&
      !line.includes('"cache_read_input_tokens"')
    ) {
      continue;
    }

    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!entry || typeof entry !== 'object') continue;

    const inputTokens = nonNeg(entry.input_tokens);
    const cacheReadTokens = nonNeg(entry.cache_read_tokens ?? entry.cache_read_input_tokens);
    const cacheWriteTokens = nonNeg(entry.cache_creation_input_tokens ?? entry.cache_write_tokens);
    const outputTokens = nonNeg(entry.output_tokens);

    if (inputTokens === 0 && cacheReadTokens === 0 && cacheWriteTokens === 0 && outputTokens === 0) {
      continue;
    }

    turns++;
    totalInput += inputTokens;
    totalCacheRead += cacheReadTokens;
    totalCacheWrite += cacheWriteTokens;
    totalOutput += outputTokens;

    const turnCost = calculateTurnCost({
      model: entry.model || fallbackModel,
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens,
    });
    if (turnCost !== null) {
      totalUsd += turnCost;
      pricedTurns++;
    }
  }

  if (turns === 0) return null;
  return {
    totalInput,
    totalCacheRead,
    totalCacheWrite,
    totalOutput,
    totalUsd,
    pricedTurns,
    turns,
  };
}
