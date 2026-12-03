import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { calculateTurnCost, parseTranscriptUsage } from './pricing.mjs';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  gray: '\x1b[90m',
};

const paint = (text, ...codes) => (codes.length ? `${codes.join('')}${text}${ANSI.reset}` : text);

function isWideCodePoint(cp) {
  return (
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0x303e) ||
    (cp >= 0x3040 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe10 && cp <= 0xfe6f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    cp >= 0x20000
  );
}

/**
 * Compute terminal display width after stripping ANSI sequences.
 */
export function displayWidth(str) {
  const plain = String(str || '').replace(/\x1b\[[0-9;]*m/g, '');
  let width = 0;
  for (const ch of plain) {
    const cp = ch.codePointAt(0);
    width += cp !== undefined && isWideCodePoint(cp) ? 2 : 1;
  }
  return width;
}

function fmtTok(n) {
  const val = Number.isFinite(n) && n > 0 ? n : 0;
  if (val < 1000) return String(Math.round(val));
  if (val < 1e6) return `${(val / 1e3).toFixed(1)}K`;
  return `${(val / 1e6).toFixed(2)}M`;
}

function formatCtxPct(usedPct) {
  if (!Number.isFinite(usedPct)) return paint('--%', ANSI.gray);
  const clamped = Math.max(0, Math.min(100, usedPct));
  const color = clamped >= 80 ? ANSI.red : clamped >= 60 ? ANSI.yellow : ANSI.green;
  return paint(`${usedPct.toFixed(1)}%`, color);
}

function formatMode(rawMode) {
  const raw = typeof rawMode === 'string' ? rawMode.trim() : '';
  if (!raw) return '';
  const map = {
    plan: '规划',
    auto: '自动',
    'accept-edits': '自动编辑',
  };
  const label = map[raw.toLowerCase()] || raw;
  return ` ${paint(`[${label}]`, ANSI.magenta)}`;
}

function formatModel(model) {
  const base = String(model?.display_name || model?.id || '未选模型').trim() || '未选模型';
  const effort = typeof model?.effort === 'string' ? model.effort.trim() : '';
  if (effort && !base.toLowerCase().includes(effort.toLowerCase())) {
    return `${base} (${effort})`;
  }
  return base;
}

function resolveCostInfo(data, modelRaw, transcript, cwStats) {
  if (Number.isFinite(data?.cost?.total_usd)) {
    return {
      totalUsd: data.cost.total_usd,
      subUsd: Number.isFinite(data.cost?.subagent_usd) ? data.cost.subagent_usd : 0,
      estimated: Boolean(data.cost?.estimated),
    };
  }

  if (transcript && transcript.pricedTurns > 0) {
    return {
      totalUsd: transcript.totalUsd,
      subUsd: 0,
      estimated: true,
    };
  }

  const { totalIn, totalOut, cur, curCacheRead, curCacheWrite } = cwStats;
  if (totalIn + totalOut > 0) {
    const estIn = cur ? Math.max(0, totalIn - curCacheRead - curCacheWrite) : totalIn;
    const estCost = calculateTurnCost({
      model: modelRaw,
      inputTokens: estIn,
      cacheReadTokens: cur ? curCacheRead : 0,
      cacheWriteTokens: cur ? curCacheWrite : 0,
      outputTokens: totalOut,
    });
    if (Number.isFinite(estCost)) {
      return {
        totalUsd: estCost,
        subUsd: 0,
        estimated: true,
      };
    }
  }

  return { totalUsd: null, subUsd: 0, estimated: false };
}

function formatCost(costInfo) {
  const { totalUsd, subUsd, estimated } = costInfo;
  if (totalUsd === null || !Number.isFinite(totalUsd)) return paint('--', ANSI.gray);
  const prefix = estimated ? '~' : '';
  const mainFmt = totalUsd < 0.01 ? totalUsd.toFixed(4) : totalUsd < 1 ? totalUsd.toFixed(3) : totalUsd.toFixed(2);
  let out = `${prefix}$${mainFmt}`;
  if (subUsd > 0) {
    const subFmt = subUsd < 1 ? subUsd.toFixed(3) : subUsd.toFixed(2);
    out += ` (+$${subFmt} 子代理)`;
  }
  return paint(out, ANSI.cyan);
}

function pickBucket(entries, exactKey, pattern) {
  const exact = entries.find(([k]) => k.toLowerCase() === exactKey);
  if (exact) return Math.round(exact[1] * 100);

  let minFrac = null;
  for (const [k, frac] of entries) {
    if (pattern.test(k) && (minFrac === null || frac < minFrac)) {
      minFrac = frac;
    }
  }
  return minFrac !== null ? Math.round(minFrac * 100) : null;
}

/**
 * Extract 5-hour and weekly quota percentages matched to the active model group.
 */
export function pickQuotaPair(quota, modelName = '') {
  if (!quota || typeof quota !== 'object') {
    return { fiveHour: null, weekly: null, otherPct: null };
  }

  const entries = [];
  for (const [key, entry] of Object.entries(quota)) {
    if (!entry || typeof entry !== 'object' || entry.disabled) continue;
    if (Number.isFinite(entry.remaining_fraction)) {
      entries.push([key, Math.max(0, Math.min(1, entry.remaining_fraction))]);
    }
  }
  if (!entries.length) {
    return { fiveHour: null, weekly: null, otherPct: null };
  }

  const isThirdParty = /claude|gpt|opus|sonnet|haiku|3p/i.test(String(modelName || ''));
  const pref = isThirdParty ? '3p-' : 'gemini-';

  const fiveHour = pickBucket(entries, `${pref}5h`, /5h|5[-_]?hour|five[-_]?hour/i);
  const weekly = pickBucket(entries, `${pref}weekly`, /week|7d/i);

  if (fiveHour !== null || weekly !== null) {
    return { fiveHour, weekly, otherPct: null };
  }

  let minFrac = null;
  for (const [, frac] of entries) {
    if (minFrac === null || frac < minFrac) minFrac = frac;
  }
  return {
    fiveHour: null,
    weekly: null,
    otherPct: minFrac !== null ? Math.round(minFrac * 100) : null,
  };
}

function colorQuotaPct(pct) {
  const color = pct < 20 ? ANSI.red : pct < 50 ? ANSI.yellow : ANSI.green;
  return paint(`${pct}%`, color);
}

function formatQuotaPair(pair, compact) {
  const { fiveHour, weekly, otherPct } = pair;
  if (fiveHour !== null && weekly !== null) {
    return compact
      ? `5h:${colorQuotaPct(fiveHour)} 周:${colorQuotaPct(weekly)}`
      : `5h ${colorQuotaPct(fiveHour)} 周 ${colorQuotaPct(weekly)}`;
  }
  if (fiveHour !== null) {
    return compact ? `5h:${colorQuotaPct(fiveHour)}` : `5h ${colorQuotaPct(fiveHour)}`;
  }
  if (weekly !== null) {
    return compact ? `周:${colorQuotaPct(weekly)}` : `周 ${colorQuotaPct(weekly)}`;
  }
  if (otherPct !== null) {
    return compact ? `额${colorQuotaPct(otherPct)}` : `配额 ${colorQuotaPct(otherPct)}`;
  }
  return '';
}

function formatCacheHit(hitPct) {
  if (!Number.isFinite(hitPct)) return paint('--%', ANSI.gray);
  const color = hitPct >= 70 ? ANSI.green : hitPct >= 30 ? ANSI.yellow : ANSI.gray;
  return paint(`${hitPct.toFixed(1)}%`, color);
}

/**
 * Render a single-line Chinese status bar string tailored to terminal width.
 */
export function render(data) {
  const termWidth = Number.isFinite(data?.terminal_width) && data.terminal_width > 0 ? data.terminal_width : 100;
  const sep = paint(' | ', ANSI.dim);

  const modelRaw = String(data?.model?.display_name || data?.model?.id || '');
  const modelText = paint(formatModel(data?.model), ANSI.bold);
  const cycleMode = formatMode(data?.cycle_mode);

  const cw = data?.context_window || {};
  const totalIn = Number.isFinite(cw.total_input_tokens) ? cw.total_input_tokens : 0;
  const totalOut = Number.isFinite(cw.total_output_tokens) ? cw.total_output_tokens : 0;
  const ctxSize = Number.isFinite(cw.context_window_size) && cw.context_window_size > 0 ? cw.context_window_size : 0;
  const usedPct = Number.isFinite(cw.used_percentage) ? cw.used_percentage : null;

  const cur = cw.current_usage && typeof cw.current_usage === 'object' ? cw.current_usage : null;
  const curIn = Number.isFinite(cur?.input_tokens) ? cur.input_tokens : 0;
  const curCacheRead = Number.isFinite(cur?.cache_read_input_tokens) ? cur.cache_read_input_tokens : 0;
  const curCacheWrite = Number.isFinite(cur?.cache_creation_input_tokens) ? cur.cache_creation_input_tokens : 0;
  const curPromptIn = curIn + curCacheRead + curCacheWrite;

  const needTranscript = !Number.isFinite(data?.cost?.total_usd) || curPromptIn === 0;
  const transcript = needTranscript ? parseTranscriptUsage(data?.transcript_path, modelRaw) : null;

  let cacheHitPct = null;
  let cacheTok = 0;
  if (cur && curPromptIn > 0) {
    cacheHitPct = (curCacheRead / curPromptIn) * 100;
    cacheTok = curCacheRead;
  } else if (transcript) {
    const tDenom = transcript.totalInput + transcript.totalCacheRead + transcript.totalCacheWrite;
    if (tDenom > 0) {
      cacheHitPct = (transcript.totalCacheRead / tDenom) * 100;
      cacheTok = transcript.totalCacheRead;
    }
  }

  const costInfo = resolveCostInfo(data, modelRaw, transcript, {
    totalIn,
    totalOut,
    cur,
    curCacheRead,
    curCacheWrite,
  });

  const usedTok = ctxSize > 0 && usedPct !== null ? Math.round((ctxSize * usedPct) / 100) : curPromptIn;
  const pctStr = formatCtxPct(usedPct);
  const costStr = formatCost(costInfo);
  const quotaPair = pickQuotaPair(data?.quota, modelRaw);
  const quotaFull = formatQuotaPair(quotaPair, false);
  const quotaCompact = formatQuotaPair(quotaPair, true);

  const ctxDetail = ctxSize > 0 ? ` (${fmtTok(usedTok)}/${fmtTok(ctxSize)})` : '';
  const hasCache = cacheHitPct !== null;
  const hitStr = hasCache ? formatCacheHit(cacheHitPct) : paint('--', ANSI.gray);
  const cacheFull = hasCache ? `缓存 ${hitStr} (${fmtTok(cacheTok)})` : `缓存 ${paint('--', ANSI.gray)}`;

  const tier1 = [
    `${modelText}${cycleMode}`,
    `上下文 ${pctStr}${ctxDetail}`,
    `Token 入${fmtTok(totalIn)} 出${fmtTok(totalOut)}`,
    cacheFull,
    `费用 ${costStr}`,
    ...(quotaFull ? [quotaFull] : []),
  ].join(sep);

  const tier2 = [
    modelText,
    `上下文 ${pctStr}`,
    `入${fmtTok(totalIn)} 出${fmtTok(totalOut)}`,
    `缓存 ${hitStr}`,
    costStr,
    ...(quotaCompact ? [quotaCompact] : []),
  ].join(sep);

  const tier3 = [
    `上下文${pctStr}`,
    `入${fmtTok(totalIn)}/出${fmtTok(totalOut)}`,
    `缓${hitStr}`,
    costStr,
    ...(quotaCompact ? [quotaCompact] : []),
  ].join(sep);

  const tier4 = [
    `上下文${pctStr}`,
    `入${fmtTok(totalIn)}/出${fmtTok(totalOut)}`,
    `缓${hitStr}`,
    costStr,
  ].join(sep);

  for (const candidate of [tier1, tier2, tier3, tier4]) {
    if (displayWidth(candidate) <= termWidth) return candidate;
  }
  return tier4;
}

function isDirectRun() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

function main() {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    return;
  }
  if (!raw || !raw.trim()) return;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }
  if (!data || typeof data !== 'object') return;
  process.stdout.write(`${render(data)}\n`);
}

if (isDirectRun()) {
  main();
}
