function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function textToHtmlParagraphs(text: string): string {
  return escapeHtmlAttr(text).replace(/\r?\n/g, '<br>');
}

/**
 * Copies a clickable HTML hyperlink (<a href="...">label</a>) into the clipboard
 * so Gmail, Outlook, Apple Mail or Word paste the clean label instead of the raw host URL.
 * Also supports surrounding text lines when provided.
 */
export async function copyMaskedLinkHtml(options: {
  url: string;
  linkLabel: string;
  plainTextFallback: string;
  htmlBefore?: string;
  htmlAfter?: string;
}): Promise<boolean> {
  const safeHref = escapeHtmlAttr(options.url);
  const safeLabel = escapeHtmlAttr(options.linkLabel);
  const anchorHtml = `<a href="${safeHref}" style="color:#0a5b9c;font-weight:600;text-decoration:underline;">${safeLabel}</a>`;

  const htmlParts: string[] = [];
  if (options.htmlBefore) {
    htmlParts.push(textToHtmlParagraphs(options.htmlBefore));
  }
  htmlParts.push(anchorHtml);
  if (options.htmlAfter) {
    htmlParts.push(textToHtmlParagraphs(options.htmlAfter));
  }
  const fullHtml = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#0f172a;line-height:1.5;">${htmlParts.join('<br>')}</div>`;

  try {
    if (
      typeof ClipboardItem !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function'
    ) {
      const item = new ClipboardItem({
        'text/html': new Blob([fullHtml], { type: 'text/html' }),
        'text/plain': new Blob([options.plainTextFallback], {
          type: 'text/plain',
        }),
      });
      await navigator.clipboard.write([item]);
      return true;
    }
  } catch {
    // Fallback below
  }

  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(options.plainTextFallback);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}
