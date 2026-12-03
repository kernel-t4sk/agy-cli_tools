import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateTurnCost, normalizeModelKey, parseTranscriptUsage } from '../statusline/pricing.mjs';
import { displayWidth, pickQuotaPair, render } from '../statusline/render.mjs';

const REPO_ROOT = resolve(fileURLToPath(import.meta.url), '..', '..');
const RENDER_SCRIPT = join(REPO_ROOT, 'statusline', 'render.mjs');
const stripAnsi = s => String(s || '').replace(/\x1b\[[0-9;]*m/g, '');

test('normalizeModelKey and calculateTurnCost handle standard and orchestrator labels', () => {
  assert.equal(normalizeModelKey('Gemini 4 Hydrogen (High)'), 'gemini-4-hydrogen');
  assert.equal(normalizeModelKey('gemini-4-neon-high'), 'gemini-4-neon');
  assert.equal(normalizeModelKey('Claude Opus 5.5 (Thinking)'), 'claude-opus-5-5');
  assert.equal(normalizeModelKey('Orchestrator (Neon)'), 'gemini-4-neon');

  const cost = calculateTurnCost({
    model: 'gemini-4-hydrogen-high',
    inputTokens: 1_000_000,
    cacheReadTokens: 1_000_000,
    outputTokens: 1_000_000,
  });
  assert.ok(Math.abs(cost - (1.5 + 0.075 + 7.5)) < 1e-9);
});

test('pickQuotaPair distinguishes Gemini vs 3P 5h and weekly buckets', () => {
  const quota = {
    'gemini-5h': { remaining_fraction: 0.8728 },
    'gemini-weekly': { remaining_fraction: 0.9694 },
    '3p-5h': { remaining_fraction: 0.42 },
    '3p-weekly': { remaining_fraction: 0.65 },
  };

  assert.deepEqual(pickQuotaPair(quota, 'Gemini 4 Neon (High)'), {
    fiveHour: 87,
    weekly: 97,
    otherPct: null,
  });
  assert.deepEqual(pickQuotaPair(quota, 'Claude Opus 5.5 (Thinking)'), {
    fiveHour: 42,
    weekly: 65,
    otherPct: null,
  });
});

test('native cost.total_usd takes precedence over transcript and context_window estimates', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cli-tools-'));
  try {
    const transcriptPath = join(dir, 'transcript.jsonl');
    writeFileSync(
      transcriptPath,
      `${JSON.stringify({ model: 'gemini-4-neon-high', input_tokens: 500000, cache_read_tokens: 0, output_tokens: 100000 })}\n`
    );

    const out = stripAnsi(
      render({
        model: { display_name: 'Gemini 4 Neon (High)' },
        transcript_path: transcriptPath,
        context_window: {
          total_input_tokens: 500000,
          total_output_tokens: 100000,
          context_window_size: 1048576,
          used_percentage: 25,
          current_usage: { input_tokens: 50000, output_tokens: 1000, cache_read_input_tokens: 50000, cache_creation_input_tokens: 0 },
        },
        cost: { total_usd: 0.4213, subagent_usd: 0, estimated: false },
        quota: { 'gemini-5h': { remaining_fraction: 0.87 }, 'gemini-weekly': { remaining_fraction: 0.97 } },
        terminal_width: 160,
      })
    );

    assert.match(out, /费用 \$0\.421/);
    assert.doesNotMatch(out, /~\$/);
    assert.match(out, /5h 87% 周 97%/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing cost computes exact per-turn cache-aware cost from transcript.jsonl', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-cli-tools-'));
  try {
    const transcriptPath = join(dir, 'transcript.jsonl');
    const lines = [
      // Hydrogen: 100k in * 1.5 + 200k cache * 0.075 + 10k out * 7.5 = (0.15 + 0.015 + 0.075) = 0.24
      { model: 'gemini-4-hydrogen-high', input_tokens: 100_000, cache_read_tokens: 200_000, output_tokens: 10_000 },
      // Neon: 100k in * 3 + 400k cache * 0.15 + 20k out * 15 = (0.30 + 0.06 + 0.30) = 0.66
      { model: 'gemini-4-neon-high', input_tokens: 100_000, cache_read_tokens: 400_000, output_tokens: 20_000 },
    ];
    writeFileSync(transcriptPath, lines.map(l => JSON.stringify(l)).join('\n'));

    const parsed = parseTranscriptUsage(transcriptPath);
    assert.equal(parsed.turns, 2);
    assert.equal(parsed.pricedTurns, 2);
    assert.ok(Math.abs(parsed.totalUsd - 0.9) < 1e-9);

    const out = stripAnsi(
      render({
        model: { display_name: 'Gemini 4 Neon (High)' },
        transcript_path: transcriptPath,
        context_window: {
          total_input_tokens: 800_000,
          total_output_tokens: 30_000,
          context_window_size: 1048576,
          used_percentage: 20,
          current_usage: null,
        },
        quota: { 'gemini-5h': { remaining_fraction: 0.87 }, 'gemini-weekly': { remaining_fraction: 0.97 } },
        terminal_width: 160,
      })
    );

    assert.match(out, /费用 ~\$0\.900/);
    // When current_usage is null, cache hit falls back to transcript: 600k / 800k = 75.0%
    assert.match(out, /缓存 75\.0% \(600\.0K\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing cost and missing transcript_path falls back to context_window estimation', () => {
  const out = stripAnsi(
    render({
      model: { display_name: 'Gemini 4 Neon (High)' },
      transcript_path: '/nonexistent/path/transcript.jsonl',
      context_window: {
        total_input_tokens: 100_000,
        total_output_tokens: 10_000,
        context_window_size: 1048576,
        used_percentage: 10,
        current_usage: { input_tokens: 20_000, cache_read_input_tokens: 80_000, cache_creation_input_tokens: 0, output_tokens: 500 },
      },
      terminal_width: 160,
    })
  );

  // estIn = 100k - 80k = 20k -> 0.06, cache = 80k -> 0.012, out = 10k -> 0.15 => total 0.222
  assert.match(out, /费用 ~\$0\.222/);
});

test('single-line compaction across 140, 105, 80, and 60 columns never wraps or uses middle dot', () => {
  const base = {
    model: { display_name: 'Gemini 4 Argon (Medium)', effort: 'medium' },
    cycle_mode: 'plan',
    context_window: {
      total_input_tokens: 88244,
      total_output_tokens: 61074,
      context_window_size: 1048576,
      used_percentage: 14.24,
      current_usage: { input_tokens: 63382, output_tokens: 346, cache_creation_input_tokens: 0, cache_read_input_tokens: 20857 },
    },
    cost: { total_usd: 0.4213, subagent_usd: 0, estimated: false },
    quota: { 'gemini-5h': { remaining_fraction: 0.87 }, 'gemini-weekly': { remaining_fraction: 0.97 } },
  };

  for (const width of [140, 105, 80, 60]) {
    const out = stripAnsi(render({ ...base, terminal_width: width }));
    assert.equal(out.includes('\n'), false, `width=${width} should be single line`);
    assert.equal(out.includes('\u00b7'), false, 'must not contain middle dot');
    assert.ok(displayWidth(out) <= width, `width=${width} got dw=${displayWidth(out)}: ${out}`);
  }
});

test('startup payload, empty stdin, and malformed JSON exit 0 cleanly without NaN or undefined', () => {
  const startupOut = stripAnsi(
    render({
      model: { display_name: 'Gemini 4 Neon (High)' },
      context_window: { total_input_tokens: 0, total_output_tokens: 0, context_window_size: 1048576, used_percentage: 0, current_usage: null },
      terminal_width: 140,
    })
  );
  assert.equal(startupOut.includes('NaN'), false);
  assert.equal(startupOut.includes('undefined'), false);
  assert.match(startupOut, /缓存 -- \| 费用 --/);

  for (const badInput of ['', '   \n', '{invalid-json']) {
    const stdout = execFileSync(process.execPath, [RENDER_SCRIPT], { input: badInput, encoding: 'utf8' });
    assert.equal(stdout, '');
  }
});
