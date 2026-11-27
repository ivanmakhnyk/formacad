// A small Markdown renderer for the docs pages (headings, paragraphs, lists, tables, code, links).
// Forma/Swift code blocks are highlighted with the same highlighter as the playground.

import { escapeHtml, highlight } from './highlight.js';

export interface Heading { level: number; id: string; text: string }

export function slug(text: string): string {
  return text.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
}

export function inline(text: string, rewriteLink: (href: string) => string = (h) => h): string {
  const codes: string[] = [];
  let s = text.replace(/`([^`]+)`/g, (_, c) => { codes.push(`<code>${escapeHtml(c)}</code>`); return `\u0000${codes.length - 1}\u0000`; });
  s = escapeHtml(s);
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => `<img src="${rewriteLink(src)}" alt="${alt}" loading="lazy">`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t, href) => `<a href="${rewriteLink(href)}">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  s = s.replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:!?]|$)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
}

export function renderMarkdown(md: string, rewriteLink?: (href: string) => string): { html: string; headings: Heading[] } {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const headings: Heading[] = [];
  let i = 0;
  const para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '), rewriteLink)}</p>`);
    para.length = 0;
  };
  while (i < lines.length) {
    const line = lines[i];
    const fence = /^```(\w*)\s*$/.exec(line);
    if (fence) {
      flush();
      const lang = fence[1];
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      const code = body.join('\n');
      const inner = lang === 'swift' || lang === 'forma'
        ? highlight(code)
        : escapeHtml(code);
      out.push(`<pre class="code${lang === 'swift' || lang === 'forma' ? ' forma' : ''}"><code>${inner}</code></pre>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = h[1].length;
      const html = inline(h[2], rewriteLink);
      const id = slug(h[2]);
      headings.push({ level, id, text: html.replace(/<[^>]+>/g, '') });
      out.push(`<h${level} id="${id}">${html}</h${level}>`);
      i++;
      continue;
    }
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1])) {
      flush();
      const cells = (l: string) => l.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(cells(lines[i++]));
      out.push('<div class="table-wrap"><table><thead><tr>' + head.map((c) => `<th>${inline(c, rewriteLink)}</th>`).join('')
        + '</tr></thead><tbody>' + rows.map((r) => '<tr>' + r.map((c) => `<td>${inline(c, rewriteLink)}</td>`).join('') + '</tr>').join('')
        + '</tbody></table></div>');
      continue;
    }
    const li = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
    if (li) {
      flush();
      // collect the whole list (items may be continued by indented lines)
      const items: { indent: number; ordered: boolean; text: string }[] = [];
      while (i < lines.length) {
        const m = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m) {
          items.push({ indent: m[1].length, ordered: /\d/.test(m[2]), text: m[3] });
          i++;
        } else if (/^\s{2,}\S/.test(lines[i]) && items.length) {
          items[items.length - 1].text += ' ' + lines[i].trim();
          i++;
        } else break;
      }
      const build = (start: number, indent: number): [string, number] => {
        const ordered = items[start].ordered;
        let html = ordered ? '<ol>' : '<ul>';
        let k = start;
        while (k < items.length && items[k].indent >= indent) {
          if (items[k].indent > indent) {
            const [sub, next] = build(k, items[k].indent);
            html = html.replace(/<\/li>$/, sub + '</li>');
            k = next;
            continue;
          }
          html += `<li>${inline(items[k].text, rewriteLink)}</li>`;
          k++;
        }
        return [html + (ordered ? '</ol>' : '</ul>'), k];
      };
      out.push(build(0, items[0].indent)[0]);
      continue;
    }
    if (/^\s*$/.test(line)) { flush(); i++; continue; }
    if (/^---+\s*$/.test(line)) { flush(); out.push('<hr>'); i++; continue; }
    para.push(line.trim());
    i++;
  }
  flush();
  return { html: out.join('\n'), headings };
}
