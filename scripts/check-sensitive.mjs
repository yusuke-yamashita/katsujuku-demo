#!/usr/bin/env node
/**
 * 松江算数活塾 サイト向け センシティブ情報・安全チェックスクリプト
 *
 * 使い方:
 *   node scripts/check-sensitive.mjs --staged                  # コミット予定(ステージ済)の差分を検査
 *   node scripts/check-sensitive.mjs --range base...head       # 指定コミット範囲(PR等)を検査
 *   node scripts/check-sensitive.mjs --all                     # 作業ツリー全体(staged + unstaged + untracked)を検査
 *   node scripts/check-sensitive.mjs --images-all              # public/images 配下の全画像からEXIF GPSを検査
 *   オプション:
 *     --json          機械処理向けのJSON形式で出力
 *     --fail-on-warn  警告(WARN)がある場合も終了コード1で終了する
 *
 * 終了コード:
 *   0: 問題なし（または --fail-on-warn 未指定で WARN のみ）
 *   1: 警告(WARN)あり（--fail-on-warn 指定時）
 *   2: 絶対NG(BLOCK)あり（秘密情報・禁止ファイル検出）
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

// ---------------------------------------------------------------------------
// 1. サイト固有のルール定義（必要に応じてここを調整できます）
// ---------------------------------------------------------------------------

/** 絶対にコミット禁止のファイル名パターン */
const FORBIDDEN_FILE_PATTERNS = [
  { regex: /(^|\/)\.dev\.vars(\..+)?$/i, label: 'Cloudflare ローカル秘密設定ファイル (.dev.vars)' },
  { regex: /(^|\/)\.env(\.(?!example$|sample$|template$).+)?$/i, label: '環境変数・秘密設定ファイル (.env)' },
  { regex: /\.(pem|key|p12|pfx|jks|keystore)$/i, label: '秘密鍵・証明書ファイル' },
  { regex: /(^|\/)(id_rsa|id_ed25519|id_dsa)$/i, label: 'SSH秘密鍵ファイル' },
  { regex: /(^|\/)(credentials|service[-_]?account).*\.json$/i, label: '認証情報JSONファイル' },
];

/** 絶対NG: テキスト差分内の秘密情報パターン */
const BLOCK_TEXT_PATTERNS = [
  {
    id: 'private-key',
    regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/,
    label: '秘密鍵（PRIVATE KEY）の本文',
  },
  {
    id: 'github-token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
    label: 'GitHub アクセストークン',
  },
  {
    id: 'aws-key',
    regex: /\bAKIA[0-9A-Z]{16}\b/,
    label: 'AWS アクセスキー',
  },
  {
    id: 'google-api-key',
    regex: /\bAIza[0-9A-Za-z_-]{35}\b/,
    label: 'Google API キー',
  },
  {
    id: 'openai-anthropic-key',
    regex: /\bsk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{24,}\b/,
    label: 'AI API シークレットキー',
  },
  {
    id: 'slack-token',
    regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/,
    label: 'Slack トークン',
  },
  {
    id: 'hardcoded-secret-assign',
    regex: /\b(?:BASIC_AUTH_PASS|CLOUDFLARE_API_TOKEN|API_SECRET|SECRET_KEY)\s*[:=]\s*["'][^"'$]{6,}["']/,
    label: '認証パスワードまたはAPIトークンの直書き',
  },
];

/** 要注意(WARN): 公開前に人間が確認すべき個人情報パターン */
const WARN_TEXT_PATTERNS = [
  {
    id: 'mobile-phone',
    regex: /(?<![0-9０-９])(?:0[789]0|０[７８９]０)[-\sー−‐]?(?:[0-9]{4}|[０-９]{4})[-\sー−‐]?(?:[0-9]{4}|[０-９]{4})(?![0-9０-９])/g,
    label: '個人の携帯電話番号らしい記載',
  },
  {
    id: 'email-address',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    label: 'メールアドレスの記載',
  },
];

/** 誤検知を防ぐ許可リスト（公式・サンプル表記など） */
const ALLOWED_EMAILS = new Set([
  'example@example.com',
  'test@example.com',
  'your-email@example.com',
]);

const ALLOWED_EMAIL_SUFFIXES = [
  '@users.noreply.github.com',
  '@example.com',
];

const ALLOWED_MOBILE_PHONES = new Set([
  // 公開許可済みの携帯番号があればハイフン抜き半角で登録
]);

/** 変更時に注意喚起する重要システムファイル */
const SENSITIVE_SYSTEM_PATHS = [
  { regex: /^worker\//, label: 'Cloudflare Workers（Basic認証・検索避け設定）' },
  { regex: /^wrangler\.jsonc$/, label: 'Cloudflare デプロイ・ドメイン設定' },
  { regex: /^\.github\/workflows\//, label: 'GitHub Actions 自動チェック設定' },
  { regex: /^\.agents\//, label: 'AI エージェント安全フック設定' },
  { regex: /^scripts\/check-sensitive\.mjs$/, label: 'センシティブ情報チェックスクリプト本体' },
  { regex: /^astro\.config\.mjs$/, label: 'Astro サイトビルド設定' },
];

/** 大きすぎるファイルの警告しきい値（2MB） */
const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

/** テキスト検査をスキップするファイル（バイナリやロックファイル・チェッカー自身） */
const SKIP_TEXT_SCAN_PATTERNS = [
  /^package-lock\.json$/,
  /^scripts\/check-sensitive\.mjs$/,
  /^\.agents\/scripts\/pre-tool-guard\.mjs$/,
  /\.(png|jpe?g|gif|webp|ico|svg|pdf|woff2?|ttf|mp4|mov|zip)$/i,
];

// ---------------------------------------------------------------------------
// 2. ユーティリティ
// ---------------------------------------------------------------------------

function runGit(args, cwd) {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf-8',
      maxBuffer: 20 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    if (err.stdout) return err.stdout.toString('utf-8');
    return '';
  }
}

function normalizeDigits(str) {
  return str
    .replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[^0-9]/g, '');
}

function maskValue(val) {
  if (val.length <= 8) return '***';
  return `${val.slice(0, 4)}***${val.slice(-3)}`;
}

/**
 * 外部ライブラリなしで JPEG の EXIF APP1 セグメントから GPSInfo IFD タグ (0x8825) の有無を検出する
 */
function jpegHasExifGps(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const stat = fs.fstatSync(fd);
    const readLen = Math.min(stat.size, 256 * 1024); // 先頭256KBでEXIFヘッダは十分収まる
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, 0);
    fs.closeSync(fd);

    // JPEG SOI marker: FF D8
    if (readLen < 12 || buf[0] !== 0xff || buf[1] !== 0xd8) return false;

    let offset = 2;
    while (offset + 4 < readLen) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      // SOS (Start of Scan) or EOI
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) {
        offset += 2;
        continue;
      }
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > readLen) break;

      // APP1 (0xE1) with "Exif\0\0"
      if (marker === 0xe1 && segLen > 14) {
        const header = buf.toString('ascii', offset + 4, offset + 10);
        if (header === 'Exif\0\0') {
          const tiffStart = offset + 10;
          const byteOrder = buf.toString('ascii', tiffStart, tiffStart + 2);
          const littleEndian = byteOrder === 'II';
          const bigEndian = byteOrder === 'MM';
          if (littleEndian || bigEndian) {
            const readU16 = (pos) =>
              littleEndian ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos);
            const readU32 = (pos) =>
              littleEndian ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos);

            const ifd0Rel = readU32(tiffStart + 4);
            const ifd0Pos = tiffStart + ifd0Rel;
            if (ifd0Pos + 2 < offset + 2 + segLen) {
              const numEntries = readU16(ifd0Pos);
              for (let i = 0; i < numEntries; i++) {
                const entryPos = ifd0Pos + 2 + i * 12;
                if (entryPos + 12 > offset + 2 + segLen) break;
                const tag = readU16(entryPos);
                // Tag 0x8825 = GPSInfo IFD Pointer
                if (tag === 0x8825) {
                  return true;
                }
              }
            }
          }
        }
      }
      offset += 2 + segLen;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * PNG の eXIf チャンクに GPSInfo タグが含まれるかもチェック
 */
function pngHasExifGps(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length < 24 || buf.toString('hex', 0, 8) !== '89504e470d0a1a0a') return false;
    let offset = 8;
    while (offset + 12 <= buf.length) {
      const len = buf.readUInt32BE(offset);
      const type = buf.toString('ascii', offset + 4, offset + 8);
      if (type === 'eXIf' && offset + 8 + len <= buf.length) {
        const tiffStart = offset + 8;
        const byteOrder = buf.toString('ascii', tiffStart, tiffStart + 2);
        const littleEndian = byteOrder === 'II';
        if (littleEndian || byteOrder === 'MM') {
          const readU16 = (pos) => (littleEndian ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos));
          const readU32 = (pos) => (littleEndian ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos));
          const ifd0Pos = tiffStart + readU32(tiffStart + 4);
          if (ifd0Pos + 2 < tiffStart + len) {
            const count = readU16(ifd0Pos);
            for (let i = 0; i < count; i++) {
              const p = ifd0Pos + 2 + i * 12;
              if (p + 12 > tiffStart + len) break;
              if (readU16(p) === 0x8825) return true;
            }
          }
        }
      }
      offset += 12 + len;
    }
    return false;
  } catch {
    return false;
  }
}

function imageHasGpsMetadata(filePath) {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return jpegHasExifGps(filePath);
  if (lower.endsWith('.png')) return pngHasExifGps(filePath);
  return false;
}

// ---------------------------------------------------------------------------
// 3. 差分収集と検査
// ---------------------------------------------------------------------------

function parseUnifiedDiffAddedLines(diffText) {
  /** @type {Map<string, Array<{line: number, text: string}>>} */
  const addedByFile = new Map();
  let currentFile = null;
  let currentLine = 0;

  for (const rawLine of diffText.split('\n')) {
    if (rawLine.startsWith('+++ b/')) {
      currentFile = rawLine.slice(6).trim();
      if (!addedByFile.has(currentFile)) addedByFile.set(currentFile, []);
      continue;
    }
    if (rawLine.startsWith('+++ /dev/null')) {
      currentFile = null;
      continue;
    }
    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      currentLine = Number(hunkMatch[1]);
      continue;
    }
    if (!currentFile) continue;

    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      addedByFile.get(currentFile).push({ line: currentLine, text: rawLine.slice(1) });
      currentLine++;
    } else if (!rawLine.startsWith('-')) {
      currentLine++;
    }
  }
  return addedByFile;
}

function collectTargets(mode, range, cwd) {
  const changedFiles = new Set();
  const addedByFile = new Map();

  const mergeAdded = (map) => {
    for (const [file, lines] of map.entries()) {
      if (!addedByFile.has(file)) addedByFile.set(file, []);
      addedByFile.get(file).push(...lines);
    }
  };

  if (mode === 'staged') {
    const names = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR'], cwd)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    names.forEach((f) => changedFiles.add(f));
    const diff = runGit(['diff', '--cached', '-U0', '--no-color'], cwd);
    mergeAdded(parseUnifiedDiffAddedLines(diff));
  } else if (mode === 'range') {
    const names = runGit(['diff', '--name-only', '--diff-filter=ACMR', range], cwd)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    names.forEach((f) => changedFiles.add(f));
    const diff = runGit(['diff', '-U0', '--no-color', range], cwd);
    mergeAdded(parseUnifiedDiffAddedLines(diff));
  } else if (mode === 'all') {
    const stagedNames = runGit(['diff', '--cached', '--name-only', '--diff-filter=ACMR'], cwd)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const unstagedNames = runGit(['diff', '--name-only', '--diff-filter=ACMR'], cwd)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const untrackedNames = runGit(['ls-files', '--others', '--exclude-standard'], cwd)
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    [...stagedNames, ...unstagedNames, ...untrackedNames].forEach((f) => changedFiles.add(f));
    mergeAdded(parseUnifiedDiffAddedLines(runGit(['diff', '--cached', '-U0', '--no-color'], cwd)));
    mergeAdded(parseUnifiedDiffAddedLines(runGit(['diff', '-U0', '--no-color'], cwd)));

    for (const f of untrackedNames) {
      if (SKIP_TEXT_SCAN_PATTERNS.some((re) => re.test(f))) continue;
      const abs = path.join(cwd, f);
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
        const lines = fs
          .readFileSync(abs, 'utf-8')
          .split('\n')
          .map((text, idx) => ({ line: idx + 1, text }));
        addedByFile.set(f, lines);
      }
    }
  } else if (mode === 'images-all') {
    const imgDir = path.join(cwd, 'public', 'images');
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else changedFiles.add(path.relative(cwd, full).split(path.sep).join('/'));
      }
    };
    walk(imgDir);
  }

  return { changedFiles: [...changedFiles].sort(), addedByFile };
}

function runChecks(mode, range, cwd) {
  const { changedFiles, addedByFile } = collectTargets(mode, range, cwd);
  const blocks = [];
  const warnings = [];

  for (const file of changedFiles) {
    // A. 禁止ファイル名チェック
    for (const rule of FORBIDDEN_FILE_PATTERNS) {
      if (rule.regex.test(file)) {
        blocks.push({
          file,
          line: null,
          rule: 'forbidden-file',
          message: `${rule.label} はGitに記録できません`,
        });
      }
    }

    // B. 重要システムファイル変更チェック
    for (const rule of SENSITIVE_SYSTEM_PATHS) {
      if (rule.regex.test(file)) {
        warnings.push({
          file,
          line: null,
          rule: 'system-file',
          message: `システム設定（${rule.label}）に変更があります。意図した変更か確認してください`,
        });
      }
    }

    const absPath = path.join(cwd, file);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const size = fs.statSync(absPath).size;
      // C. 大容量ファイルチェック
      if (size > MAX_FILE_SIZE_BYTES) {
        const mb = (size / (1024 * 1024)).toFixed(2);
        warnings.push({
          file,
          line: null,
          rule: 'large-file',
          message: `ファイルサイズが ${mb} MB と大きめです（目安2MB以下）。画像を軽くしてから追加することをおすすめします`,
        });
      }

      // D. 写真の EXIF GPS 位置情報チェック
      if (imageHasGpsMetadata(absPath)) {
        warnings.push({
          file,
          line: null,
          rule: 'exif-gps',
          message: '写真ファイルに撮影場所のGPS位置情報（EXIF）が含まれています。プライバシー保護のため削除をおすすめします',
        });
      }
    }

    // E. テキスト追加行のスキャン
    if (SKIP_TEXT_SCAN_PATTERNS.some((re) => re.test(file))) continue;
    const addedLines = addedByFile.get(file) ?? [];

    for (const { line, text } of addedLines) {
      for (const rule of BLOCK_TEXT_PATTERNS) {
        const m = text.match(rule.regex);
        if (m) {
          blocks.push({
            file,
            line,
            rule: rule.id,
            message: `${rule.label} が含まれています（${maskValue(m[0])}）`,
          });
        }
      }

      for (const rule of WARN_TEXT_PATTERNS) {
        const matches = text.matchAll(rule.regex);
        for (const m of matches) {
          const raw = m[0];
          if (rule.id === 'email-address') {
            const lower = raw.toLowerCase();
            if (
              ALLOWED_EMAILS.has(lower) ||
              ALLOWED_EMAIL_SUFFIXES.some((sfx) => lower.endsWith(sfx))
            ) {
              continue;
            }
          }
          if (rule.id === 'mobile-phone') {
            const norm = normalizeDigits(raw);
            if (ALLOWED_MOBILE_PHONES.has(norm)) continue;
          }
          warnings.push({
            file,
            line,
            rule: rule.id,
            message: `${rule.label}が見つかりました（${maskValue(raw)}）。公開して問題ない連絡先か確認してください`,
          });
        }
      }
    }
  }

  return {
    mode,
    checkedFilesCount: changedFiles.length,
    blocks,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 4. CLI エントリポイント
// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
let mode = 'all';
let range = '';
let asJson = false;
let failOnWarn = false;
let cwd = process.cwd();

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--staged') mode = 'staged';
  else if (a === '--all') mode = 'all';
  else if (a === '--images-all') mode = 'images-all';
  else if (a === '--range' && args[i + 1]) {
    mode = 'range';
    range = args[++i];
  } else if (a === '--cwd' && args[i + 1]) {
    cwd = args[++i];
  } else if (a === '--json') asJson = true;
  else if (a === '--fail-on-warn') failOnWarn = true;
}

const result = runChecks(mode, range, cwd);

if (asJson) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else {
  const loc = (item) => (item.line ? `${item.file}:${item.line}` : item.file);
  if (result.blocks.length === 0 && result.warnings.length === 0) {
    console.log(
      `✅ 安全チェックOK（対象 ${result.checkedFilesCount} ファイル）：秘密情報・要注意項目は見つかりませんでした。`
    );
  } else {
    if (result.blocks.length > 0) {
      console.log(`\n🚫 【禁止】コミットできない項目が ${result.blocks.length} 件あります：`);
      for (const b of result.blocks) {
        console.log(`  - ${loc(b)} : ${b.message}`);
      }
    }
    if (result.warnings.length > 0) {
      console.log(`\n⚠️ 【要確認】公開前に確認してほしい項目が ${result.warnings.length} 件あります：`);
      for (const w of result.warnings) {
        console.log(`  - ${loc(w)} : ${w.message}`);
      }
    }
  }
}

if (result.blocks.length > 0) {
  process.exit(2);
}
if (failOnWarn && result.warnings.length > 0) {
  process.exit(1);
}
process.exit(0);
