import type { ReactNode } from 'react';

function renderTextWithEmphasis(text: string, keyPrefix: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((part, index) => {
    const key = `${keyPrefix}-text-${index}`;
    return part.startsWith('**') && part.endsWith('**')
      ? <strong key={key} className="font-semibold text-slate-100">{part.slice(2, -2)}</strong>
      : <span key={key}>{part}</span>;
  });
}

function isSafeImageUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (
      url.hostname === 'static.pw.live' ||
      url.hostname.endsWith('.cloudfront.net')
    );
  } catch {
    return false;
  }
}

function renderLine(line: string, lineIndex: number): ReactNode {
  const tokenPattern = /(!?)\[([^\]]*)\]\((https:\/\/[^)\s]+)\)|(https:\/\/[^\s<>)]+)/g;
  const parts: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenPattern.exec(line)) !== null) {
    if (match.index > cursor) {
      parts.push(...renderTextWithEmphasis(line.slice(cursor, match.index), `line-${lineIndex}-${cursor}`));
    }

    const isImage = match[1] === '!';
    const label = match[2];
    const url = match[3] || match[4] || '';
    const trailingPunctuation = match[4]?.match(/[.,!?]+$/)?.[0] || '';
    const cleanUrl = trailingPunctuation ? url.slice(0, -trailingPunctuation.length) : url;
    const key = `line-${lineIndex}-link-${match.index}`;

    if (isImage && isSafeImageUrl(cleanUrl)) {
      parts.push(
        <a key={key} href={cleanUrl} target="_blank" rel="noreferrer" className="my-2 block">
          <img
            src={cleanUrl}
            alt={label || 'Question image'}
            loading="lazy"
            className="max-h-[420px] max-w-full rounded-lg border border-slate-600/50 object-contain"
          />
        </a>,
      );
    } else {
      parts.push(
        <a key={key} href={cleanUrl} target="_blank" rel="noreferrer" className="break-all text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:text-sky-200">
          {label || cleanUrl}
        </a>,
      );
    }
    if (trailingPunctuation) parts.push(<span key={`${key}-punct`}>{trailingPunctuation}</span>);
    cursor = match.index + match[0].length;
  }

  if (cursor < line.length) parts.push(...renderTextWithEmphasis(line.slice(cursor), `line-${lineIndex}-${cursor}`));
  return parts.length ? <>{parts}</> : <br />;
}

export function ChatMessageContent({ content }: { content: string }) {
  const normalized = content
    .replace(/^\s{0,3}#{1,6}\s*/gm, '')
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '');

  return (
    <div className="space-y-1.5 whitespace-pre-wrap break-words">
      {normalized.split('\n').map((line, index) => (
        <div key={index} className="min-h-[1.25rem]">{renderLine(line, index)}</div>
      ))}
    </div>
  );
}
