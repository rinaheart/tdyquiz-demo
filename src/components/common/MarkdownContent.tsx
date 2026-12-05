import React, { useMemo } from 'react';
import type { Token, Tokens } from 'marked';
import {
  isSafeMarkdownHref,
  isSummaryTableRow,
  tokenizeGfmMarkdown,
} from '../../utils/markdown';

interface MarkdownContentProps {
  content: string;
  className?: string;
  /** Compact spacing variant for dense teacher cards or explanation boxes */
  compact?: boolean;
}

function getAlignmentClass(align: 'left' | 'center' | 'right' | null | undefined): string {
  switch (align) {
    case 'center':
      return 'text-center';
    case 'right':
      return 'text-right';
    default:
      return 'text-left';
  }
}

function renderInlineTokens(tokens: Token[] | undefined, keyPrefix: string): React.ReactNode {
  if (!tokens || tokens.length === 0) {
    return null;
  }

  return tokens.map((token, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (token.type) {
      case 'text': {
        const textToken = token as Tokens.Text;
        if (textToken.tokens && textToken.tokens.length > 0) {
          return (
            <React.Fragment key={key}>
              {renderInlineTokens(textToken.tokens, key)}
            </React.Fragment>
          );
        }
        return <React.Fragment key={key}>{textToken.text}</React.Fragment>;
      }
      case 'escape': {
        const esc = token as Tokens.Escape;
        return <React.Fragment key={key}>{esc.text}</React.Fragment>;
      }
      case 'strong': {
        const strong = token as Tokens.Strong;
        return (
          <strong key={key} className="font-semibold text-[#172422]">
            {renderInlineTokens(strong.tokens, key)}
          </strong>
        );
      }
      case 'em': {
        const em = token as Tokens.Em;
        return (
          <em key={key} className="italic">
            {renderInlineTokens(em.tokens, key)}
          </em>
        );
      }
      case 'del': {
        const del = token as Tokens.Del;
        return (
          <del key={key} className="line-through">
            {renderInlineTokens(del.tokens, key)}
          </del>
        );
      }
      case 'codespan': {
        const code = token as Tokens.Codespan;
        return (
          <code
            key={key}
            className="rounded bg-[#F0F4F3] px-1.5 py-0.5 font-mono text-[0.9em] text-[#0B5D56]"
          >
            {code.text}
          </code>
        );
      }
      case 'br':
        return <br key={key} />;
      case 'link': {
        const link = token as Tokens.Link;
        const label = renderInlineTokens(link.tokens, key) ?? link.text;
        if (!isSafeMarkdownHref(link.href)) {
          return <span key={key}>{label}</span>;
        }
        return (
          <a
            key={key}
            href={link.href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[#0B5D56] underline underline-offset-2 hover:text-[#084741]"
          >
            {label}
          </a>
        );
      }
      case 'html': {
        const html = token as Tokens.HTML;
        if (/^<br\s*\/?>$/i.test(html.raw.trim())) {
          return <br key={key} />;
        }
        // Raw HTML tags are intentionally dropped to prevent XSS injection.
        return null;
      }
      default:
        return 'text' in token && typeof token.text === 'string' ? (
          <React.Fragment key={key}>{token.text}</React.Fragment>
        ) : null;
    }
  });
}

function renderBlockToken(
  token: Token,
  idx: number,
  compact: boolean,
): React.ReactNode {
  const key = `blk-${idx}`;

  switch (token.type) {
    case 'space':
      return null;

    case 'paragraph': {
      const p = token as Tokens.Paragraph;
      return (
        <p key={key} className="leading-relaxed">
          {p.tokens && p.tokens.length > 0
            ? renderInlineTokens(p.tokens, key)
            : p.text}
        </p>
      );
    }

    case 'heading': {
      const h = token as Tokens.Heading;
      return (
        <p key={key} className="font-semibold text-[#172422]">
          {renderInlineTokens(h.tokens, key)}
        </p>
      );
    }

    case 'table': {
      const table = token as Tokens.Table;
      return (
        <div
          key={key}
          data-testid="gfm-table-wrapper"
          className={`${compact ? 'my-2.5' : 'my-3.5'} w-full max-w-full overflow-x-auto rounded-lg border border-[#DFE6E3] bg-white`}
        >
          <table className="w-full min-w-[260px] border-collapse text-xs sm:text-sm tabular-nums">
            <thead>
              <tr className="border-b border-[#DFE6E3] bg-[#F6F8F7] text-[#172422]">
                {table.header.map((cell, colIdx) => (
                  <th
                    key={`${key}-th-${colIdx}`}
                    scope="col"
                    className={`border-r border-[#DFE6E3] last:border-r-0 px-3 py-2.5 font-semibold align-middle ${getAlignmentClass(table.align[colIdx] ?? cell.align)}`}
                  >
                    {cell.tokens && cell.tokens.length > 0
                      ? renderInlineTokens(cell.tokens, `${key}-th-${colIdx}`)
                      : cell.text}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EBF0EE]">
              {table.rows.map((row, rowIdx) => {
                const isTotalRow = isSummaryTableRow(row);
                return (
                  <tr
                    key={`${key}-tr-${rowIdx}`}
                    data-summary-row={isTotalRow ? 'true' : undefined}
                    className={
                      isTotalRow
                        ? 'bg-[#EBF5F3] font-semibold text-[#0B5D56]'
                        : 'bg-white text-[#172422] transition-colors hover:bg-[#F9FBFA]'
                    }
                  >
                    {row.map((cell, colIdx) => (
                      <td
                        key={`${key}-td-${rowIdx}-${colIdx}`}
                        className={`border-r border-[#EBF0EE] last:border-r-0 px-3 py-2 align-middle ${getAlignmentClass(table.align[colIdx] ?? cell.align)}`}
                      >
                        {cell.tokens && cell.tokens.length > 0
                          ? renderInlineTokens(
                              cell.tokens,
                              `${key}-td-${rowIdx}-${colIdx}`,
                            )
                          : cell.text}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    case 'list': {
      const list = token as Tokens.List;
      const ListTag = list.ordered ? 'ol' : 'ul';
      return (
        <ListTag
          key={key}
          className={`space-y-1 pl-5 ${list.ordered ? 'list-decimal' : 'list-disc'}`}
        >
          {list.items.map((item, itemIdx) => (
            <li key={`${key}-li-${itemIdx}`} className="leading-relaxed">
              {item.tokens && item.tokens.length > 0
                ? item.tokens.map((sub, subIdx) =>
                    sub.type === 'text' && 'tokens' in sub && Array.isArray(sub.tokens) ? (
                      <React.Fragment key={`${key}-li-${itemIdx}-${subIdx}`}>
                        {renderInlineTokens(
                          sub.tokens as Token[],
                          `${key}-li-${itemIdx}-${subIdx}`,
                        )}
                      </React.Fragment>
                    ) : (
                      renderBlockToken(sub, subIdx, true)
                    ),
                  )
                : item.text}
            </li>
          ))}
        </ListTag>
      );
    }

    case 'blockquote': {
      const quote = token as Tokens.Blockquote;
      return (
        <blockquote
          key={key}
          className="border-l-2 border-[#0B5D56] bg-[#F6F8F7] px-3 py-2 text-[#3A5A56]"
        >
          {quote.tokens.map((sub, subIdx) => renderBlockToken(sub, subIdx, true))}
        </blockquote>
      );
    }

    case 'code': {
      const code = token as Tokens.Code;
      return (
        <pre
          key={key}
          className="my-2 overflow-x-auto rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-3 font-mono text-xs text-[#172422]"
        >
          <code>{code.text}</code>
        </pre>
      );
    }

    case 'hr':
      return <hr key={key} className="my-3 border-[#EBF0EE]" />;

    case 'html': {
      const html = token as Tokens.HTML;
      if (/^<br\s*\/?>$/i.test(html.raw.trim())) {
        return <br key={key} />;
      }
      return null;
    }

    default:
      return 'text' in token && typeof token.text === 'string' ? (
        <p key={key} className="leading-relaxed">
          {token.text}
        </p>
      ) : null;
  }
}

/**
 * Safely renders GitHub Flavored Markdown (paragraphs, inline formatting, lists,
 * and responsive scrollable data tables) using pure React JSX elements without
 * dangerouslySetInnerHTML.
 */
export function MarkdownContent({
  content,
  className = '',
  compact = false,
}: MarkdownContentProps) {
  const tokens = useMemo(() => tokenizeGfmMarkdown(content), [content]);

  if (tokens.length === 0) {
    return null;
  }

  return (
    <div
      className={`${compact ? 'space-y-2' : 'space-y-2.5'} min-w-0 break-words ${className}`}
    >
      {tokens.map((token, idx) => renderBlockToken(token, idx, compact))}
    </div>
  );
}
