#!/usr/bin/env node
/**
 * Antigravity PreToolUse フック用 安全ガードスクリプト
 *
 * run_command の実行直前に呼び出され、以下を自動検査します：
 *  1. main/master への直接 push・強制 push・破壊的コマンドを即ブロック (deny)
 *  2. git commit 実行前にステージ済みの差分を検査し、
 *     秘密情報があればブロック (deny)、要注意情報があれば必ず確認画面を表示 (force_ask)
 *  3. git push 実行前に origin/main...HEAD の差分を検査し、同様にブロック/確認を行う
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT_FALLBACK = path.resolve(__dirname, '../..');

function respond(payload) {
  process.stdout.write(JSON.stringify(payload) + '\n');
  process.exit(0);
}

function getCurrentBranch(cwd) {
  try {
    return execFileSync('git', ['branch', '--show-current'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return '';
  }
}

function hasRef(ref, cwd) {
  try {
    execFileSync('git', ['rev-parse', '--verify', ref], {
      cwd,
      stdio: ['ignore', 'ignore', 'ignore'],
    });
    return true;
  } catch {
    return false;
  }
}

function runSensitiveChecker(extraArgs, cwd) {
  const checkerPath = path.join(cwd, 'scripts', 'check-sensitive.mjs');
  if (!fs.existsSync(checkerPath)) return null;
  try {
    const out = execFileSync(process.execPath, [checkerPath, ...extraArgs, '--cwd', cwd, '--json'], {
      cwd,
      encoding: 'utf-8',
      maxBuffer: 10 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return JSON.parse(out);
  } catch (err) {
    // 終了コード 1 や 2 の場合も stdout に JSON が出ている
    if (err.stdout) {
      try {
        return JSON.parse(err.stdout.toString('utf-8'));
      } catch {
        return null;
      }
    }
    return null;
  }
}

function formatItems(items, limit = 6) {
  const lines = items.slice(0, limit).map((it) => {
    const loc = it.line ? `${it.file}:${it.line}` : it.file;
    return `・${loc} — ${it.message}`;
  });
  if (items.length > limit) {
    lines.push(`・ほか ${items.length - limit} 件`);
  }
  return lines.join('\n');
}

function main() {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf-8');
  } catch {
    respond({ decision: 'allow' });
  }

  let input;
  try {
    input = JSON.parse(raw || '{}');
  } catch {
    respond({ decision: 'allow' });
  }

  const toolName = input?.toolCall?.name ?? '';
  if (toolName !== 'run_command') {
    respond({ decision: 'allow' });
  }

  const cmd = String(input?.toolCall?.args?.CommandLine ?? '').trim();
  if (!cmd) {
    respond({ decision: 'allow' });
  }

  const cwd =
    typeof input?.cwd === 'string' && fs.existsSync(input.cwd)
      ? input.cwd
      : REPO_ROOT_FALLBACK;

  // 1. 破壊的・危険な操作をブロック
  if (/\bgit\s+reset\s+--hard\b/.test(cmd)) {
    respond({
      decision: 'force_ask',
      reason:
        '⚠️ 記録していない変更をすべて消去するコマンド（git reset --hard）が実行されようとしています。本当に実行してよいか確認してください。',
    });
  }

  if (/\bgit\s+push\b/.test(cmd)) {
    // 強制プッシュを禁止
    if (/\s(--force|-f|--force-with-lease)\b/.test(cmd)) {
      respond({
        decision: 'deny',
        reason:
          '🚫 GitHub の履歴を上書きする強制アップロード（git push --force）は安全のため禁止しています。',
      });
    }

    // main / master への直接プッシュを禁止
    const currentBranch = getCurrentBranch(cwd);
    const pushesExplicitMain =
      /\bgit\s+push\b[^\n;|&]*\b(main|master)\b/.test(cmd) ||
      /\bgit\s+push\b[^\n;|&]*:(main|master)\b/.test(cmd);
    const pushesImplicitOnMain =
      (currentBranch === 'main' || currentBranch === 'master') &&
      !/\bgit\s+push\b[^\n;|&]*\borigin\s+(?!main\b|master\b)[A-Za-z0-9._/-]+/.test(cmd);

    if (pushesExplicitMain || pushesImplicitOnMain) {
      respond({
        decision: 'deny',
        reason:
          '🚫 本番用の main ブランチへの直接アップロード（git push）は安全のため禁止しています。作業用ブランチを作って PR（公開の確認依頼）経由で反映してください。',
      });
    }

    // 作業ブランチへの push 前に未反映コミットの安全チェック
    if (hasRef('origin/main', cwd)) {
      const report = runSensitiveChecker(['--range', 'origin/main...HEAD'], cwd);
      if (report?.blocks?.length > 0) {
        respond({
          decision: 'deny',
          reason: `🚫 GitHub へのアップロードを止めました。秘密情報や禁止ファイルが含まれています：\n${formatItems(report.blocks)}`,
        });
      }
      if (report?.warnings?.length > 0) {
        respond({
          decision: 'force_ask',
          reason: `⚠️ GitHub へアップロードする前に確認してほしい内容があります：\n${formatItems(report.warnings)}\n\nこのまま作業ブランチへアップロードしてよろしいですか？`,
        });
      }
    }
  }

  // 2. git commit 実行前のセンシティブ情報チェック
  if (/\bgit\s+commit\b/.test(cmd)) {
    const usesAllFlag = /\bgit\s+commit\b[^\n;|&]*\s(-[A-Za-z]*a|--all)\b/.test(cmd);
    const report = runSensitiveChecker([usesAllFlag ? '--all' : '--staged'], cwd);
    if (report?.blocks?.length > 0) {
      respond({
        decision: 'deny',
        reason: `🚫 コミット（変更の記録）を止めました。秘密情報や禁止ファイルが含まれています：\n${formatItems(report.blocks)}\n\n原因を取り除いてからやり直してください。`,
      });
    }
    if (report?.warnings?.length > 0) {
      respond({
        decision: 'force_ask',
        reason: `⚠️ コミット（変更の記録）の前に確認してほしい内容が見つかりました：\n${formatItems(report.warnings)}\n\n公開しても問題ない内容であれば「許可」を押して続けてください。`,
      });
    }
  }

  respond({ decision: 'allow' });
}

main();
