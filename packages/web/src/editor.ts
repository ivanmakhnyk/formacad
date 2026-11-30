// A small, dependency-free code editor: a transparent <textarea> on top of a highlighted <pre>.

import { highlight } from './highlight.js';

export interface EditorError {
  line: number;
  col: number;
  message?: string;
}

export interface EditorOptions {
  onChange?: (value: string) => void;
  onRun?: () => void;
  readOnly?: boolean;
}

export interface EditorAdapter {
  value: string;
  focus(): void;
  setError(err: EditorError | null): void;
  goTo(line: number, col?: number): void;
  insertAtCursor(text: string): void;
  dispose?(): void;
}

export class CodeEditor implements EditorAdapter {
  readonly root: HTMLElement;
  private ta: HTMLTextAreaElement;
  private pre: HTMLElement;
  private gutter: HTMLElement;
  private error: EditorError | null = null;

  constructor(container: HTMLElement, private opts: EditorOptions = {}) {
    container.classList.add('code-editor');
    container.innerHTML = '<div class="ce-gutter" aria-hidden="true"></div>'
      + '<div class="ce-body"><pre class="ce-pre" aria-hidden="true"></pre>'
      + '<textarea class="ce-input" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off"></textarea></div>';
    this.root = container;
    this.gutter = container.querySelector('.ce-gutter')!;
    this.pre = container.querySelector('.ce-pre')!;
    this.ta = container.querySelector('.ce-input')!;
    this.ta.setAttribute('aria-label', 'Forma code');
    if (opts.readOnly) this.ta.readOnly = true;
    this.ta.addEventListener('input', () => this.changed());
    this.ta.addEventListener('scroll', () => this.syncScroll());
    this.ta.addEventListener('keydown', (e) => this.keydown(e));
  }

  get value(): string {
    return this.ta.value;
  }

  set value(v: string) {
    this.ta.value = v;
    this.error = null;
    this.render();
  }

  focus(): void {
    this.ta.focus();
  }

  /** Marks an error (1-based line and column) or clears it with null. */
  setError(err: EditorError | null): void {
    this.error = err;
    this.render();
  }

  /** Moves the caret to a line and column and scrolls it into view. */
  goTo(line: number, col = 1): void {
    const lines = this.ta.value.split('\n');
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) offset += lines[i].length + 1;
    offset += Math.max(0, col - 1);
    this.ta.focus();
    this.ta.setSelectionRange(offset, offset);
    const lineHeight = parseFloat(getComputedStyle(this.ta).lineHeight) || 20;
    const top = (line - 1) * lineHeight;
    if (top < this.ta.scrollTop || top > this.ta.scrollTop + this.ta.clientHeight - lineHeight * 2) {
      this.ta.scrollTop = Math.max(0, top - this.ta.clientHeight / 3);
    }
  }

  insertAtCursor(text: string): void {
    this.ta.focus();
    const { selectionStart: s, selectionEnd: e, value } = this.ta;
    this.ta.value = value.slice(0, s) + text + value.slice(e);
    this.ta.setSelectionRange(s + text.length, s + text.length);
    this.changed();
  }

  private changed(): void {
    this.error = null;
    this.render();
    this.opts.onChange?.(this.ta.value);
  }

  private render(): void {
    const v = this.ta.value;
    this.pre.innerHTML = highlight(v, this.error) + '<div class="l">&#8203;</div>';
    const n = v.split('\n').length;
    let g = '';
    for (let i = 1; i <= n; i++) g += `<div class="${this.error && this.error.line === i ? 'err' : ''}">${i}</div>`;
    this.gutter.innerHTML = g;
    this.syncScroll();
  }

  private syncScroll(): void {
    this.pre.style.transform = `translate(${-this.ta.scrollLeft}px, ${-this.ta.scrollTop}px)`;
    this.gutter.style.transform = `translateY(${-this.ta.scrollTop}px)`;
  }

  private replaceSelection(text: string, selStart: number, selEnd: number, newCaretStart: number, newCaretEnd = newCaretStart) {
    const v = this.ta.value;
    this.ta.value = v.slice(0, selStart) + text + v.slice(selEnd);
    this.ta.setSelectionRange(newCaretStart, newCaretEnd);
    this.changed();
  }

  private keydown(e: KeyboardEvent): void {
    if (this.opts.readOnly) return;
    const ta = this.ta;
    const v = ta.value;
    const s = ta.selectionStart, end = ta.selectionEnd;
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      this.opts.onRun?.();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const lineStart = v.lastIndexOf('\n', s - 1) + 1;
      if (s === end && !e.shiftKey) {
        this.replaceSelection('    ', s, end, s + 4);
        return;
      }
      // indent / unindent the selected lines
      const blockEnd = end > s && v[end - 1] === '\n' ? end - 1 : end;
      const lines = v.slice(lineStart, blockEnd).split('\n');
      const changed = lines.map((l) => (e.shiftKey ? l.replace(/^ {1,4}/, '') : '    ' + l)).join('\n');
      const firstDelta = e.shiftKey ? -(lines[0].length - lines[0].replace(/^ {1,4}/, '').length) : 4;
      this.replaceSelection(changed, lineStart, blockEnd, Math.max(lineStart, s + firstDelta),
        lineStart + changed.length);
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      const lineStart = v.lastIndexOf('\n', s - 1) + 1;
      const line = v.slice(lineStart, s);
      let indent = /^\s*/.exec(line)![0];
      if (/[{(\[]\s*$/.test(line)) indent += '    ';
      let after = '';
      if (/^\s*[})\]]/.test(v.slice(end)) && /[{(\[]\s*$/.test(line)) after = '\n' + indent.slice(4);
      this.replaceSelection('\n' + indent + after, s, end, s + 1 + indent.length);
      return;
    }
    if (e.key === '}' && s === end) {
      const lineStart = v.lastIndexOf('\n', s - 1) + 1;
      const before = v.slice(lineStart, s);
      if (/^ {4,}$/.test(before)) {
        e.preventDefault();
        this.replaceSelection(before.slice(4) + '}', lineStart, s, lineStart + before.length - 3);
      }
    }
  }
}
