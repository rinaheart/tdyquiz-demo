import { marked, type Token, type Tokens } from 'marked';
import { normalizeEscapedNewlines } from './csvParser';

export interface ParsedMarkdownTable {
  headers: string[];
  align: Array<'left' | 'center' | 'right' | null>;
  rows: string[][];
}

const SCRIPT_OR_STYLE_BLOCK_RE = /<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi;

/**
 * Prepares imported/authored question text for safe GFM Markdown parsing:
 * 1. Converts literal "\n" escapes (from 1-line CSV exports) into real newlines.
 * 2. Strips dangerous raw HTML script/style/iframe blocks before lexing.
 */
export function normalizeMarkdownInput(rawText: string): string {
  if (!rawText) {
    return '';
  }
  return normalizeEscapedNewlines(rawText)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(SCRIPT_OR_STYLE_BLOCK_RE, '');
}

/**
 * Tokenizes normalized text with GitHub Flavored Markdown enabled (`gfm: true`).
 */
export function tokenizeGfmMarkdown(rawText: string): Token[] {
  const normalized = normalizeMarkdownInput(rawText);
  if (!normalized.trim()) {
    return [];
  }
  return marked.lexer(normalized, { gfm: true, breaks: false });
}

/**
 * Strict URL allowlist for Markdown links (blocks javascript:, data:, vbscript:, etc.).
 */
export function isSafeMarkdownHref(href: string | undefined | null): boolean {
  if (!href) {
    return false;
  }
  const trimmed = href.trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed.startsWith('#') || trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === 'https:' ||
      parsed.protocol === 'http:' ||
      parsed.protocol === 'mailto:'
    );
  } catch {
    return false;
  }
}

/**
 * Detects summary rows such as "Tổng", "**Tổng**", "Tổng cộng" for subtle row highlighting.
 */
export function isSummaryTableRow(cells: Array<{ text: string }>): boolean {
  const firstCell = cells[0]?.text ?? '';
  const plain = firstCell.replace(/[*_`~]/g, '').trim().toLowerCase();
  return plain === 'tổng' || plain.startsWith('tổng ') || plain.startsWith('tổng:');
}

/**
 * Extracts all GFM tables from a Markdown string for programmatic inspection & testing.
 */
export function extractMarkdownTables(rawText: string): ParsedMarkdownTable[] {
  const tokens = tokenizeGfmMarkdown(rawText);
  const tables: ParsedMarkdownTable[] = [];

  for (const token of tokens) {
    if (token.type === 'table') {
      const t = token as Tokens.Table;
      tables.push({
        headers: t.header.map((cell) => cell.text.trim()),
        align: t.align,
        rows: t.rows.map((row) => row.map((cell) => cell.text.trim())),
      });
    }
  }

  return tables;
}
