declare module 'vscode' {
  export interface Disposable { dispose(): any }
  export interface Uri { readonly fsPath: string; readonly scheme: string; toString(): string }
  export namespace Uri { export function file(path: string): Uri }
  export class Position { constructor(line: number, character: number); readonly line: number; readonly character: number }
  export class Range { constructor(start: Position, end: Position); readonly start: Position; readonly end: Position }
  export enum DiagnosticSeverity { Error = 0, Warning = 1, Information = 2, Hint = 3 }
  export class Diagnostic { constructor(range: Range, message: string, severity?: DiagnosticSeverity); source?: string }
  export interface DiagnosticCollection extends Disposable {
    set(uri: Uri, diagnostics: readonly Diagnostic[] | undefined): void;
    delete(uri: Uri): void;
    clear(): void;
  }
  export class SnippetString { constructor(value?: string); value: string }
  export enum CompletionItemKind { Method = 1, Function = 2, Class = 6, Module = 8, Property = 9, Keyword = 13, File = 16 }
  export class CompletionItem {
    constructor(label: string, kind?: CompletionItemKind);
    detail?: string;
    documentation?: string;
    insertText?: string | SnippetString;
  }
  export class MarkdownString {
    constructor(value?: string);
    value: string;
  }
  export class Hover {
    constructor(contents: MarkdownString | string, range?: Range);
  }
  export interface TextLine { readonly text: string }
  export interface TextDocument {
    readonly uri: Uri;
    readonly fileName: string;
    readonly languageId: string;
    readonly isUntitled: boolean;
    getText(range?: Range): string;
    lineAt(line: number): TextLine;
    getWordRangeAtPosition(position: Position, regex?: RegExp): Range | undefined;
  }
  export interface TextEditor { readonly document: TextDocument }
  export interface ExtensionContext { readonly subscriptions: Disposable[]; readonly extensionPath: string }
  export enum ViewColumn { Active = -1, Beside = -2, One = 1, Two = 2 }
  export interface Webview {
    html: string;
    postMessage(message: any): PromiseLike<boolean>;
    onDidReceiveMessage(listener: (e: any) => any): Disposable;
  }
  export interface WebviewPanel extends Disposable {
    readonly webview: Webview;
    reveal(viewColumn?: ViewColumn, preserveFocus?: boolean): void;
    onDidDispose(listener: () => any): Disposable;
  }
  export namespace languages {
    export function createDiagnosticCollection(name?: string): DiagnosticCollection;
    export function registerCompletionItemProvider(
      selector: string,
      provider: { provideCompletionItems(doc: TextDocument, pos: Position): CompletionItem[] | undefined },
      ...triggerCharacters: string[]
    ): Disposable;
    export function registerHoverProvider(
      selector: string,
      provider: { provideHover(doc: TextDocument, pos: Position): Hover | undefined },
    ): Disposable;
  }
  export namespace commands {
    export function registerCommand(command: string, callback: (...args: any[]) => any): Disposable;
  }
  export namespace workspace {
    export const textDocuments: readonly TextDocument[];
    export function getConfiguration(section?: string): { get<T>(key: string, defaultValue: T): T };
    export function onDidOpenTextDocument(listener: (doc: TextDocument) => any): Disposable;
    export function onDidChangeTextDocument(listener: (e: { document: TextDocument }) => any): Disposable;
    export function onDidSaveTextDocument(listener: (doc: TextDocument) => any): Disposable;
    export function onDidCloseTextDocument(listener: (doc: TextDocument) => any): Disposable;
  }
  export namespace window {
    export const activeTextEditor: TextEditor | undefined;
    export function onDidChangeActiveTextEditor(listener: (editor: TextEditor | undefined) => any): Disposable;
    export function createWebviewPanel(viewType: string, title: string, showOptions: ViewColumn, options?: { enableScripts?: boolean; retainContextWhenHidden?: boolean }): WebviewPanel;
    export function showSaveDialog(options: { defaultUri?: Uri; filters?: Record<string, string[]> }): PromiseLike<Uri | undefined>;
    export function showInformationMessage(msg: string): PromiseLike<string | undefined>;
    export function showErrorMessage(msg: string): PromiseLike<string | undefined>;
  }
}
