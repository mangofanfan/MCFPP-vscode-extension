import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as vscode from 'vscode';
import { requestResource } from '../language-server';

interface Problem { start: number; end: number; message: string }
interface Destination { path: string; entry?: string; offset: number }
interface Information { start: number; end: number; markdown: string; destination?: Destination }
interface Proposal {
  label: string; insert: string; detail: string; category: string; documentation: string; start: number; end: number;
}
interface Highlight { start: number; end: number; type: string }

const language = 'mcfpp-shader';
const shaderLanguages = new Set(['plaintext', 'hlsl', 'glsl']);
const archiveScheme = 'mcfpp-shader-archive';
const shaderFile = /\.(vsh|fsh|glsl)$/;
const effectFile = /[\\/]post_effect[\\/].*\.json$/;
const metadataFile = /^(mcfpp\.toml|mcfpp\.json|pack\.mcmeta)$/;
const watchedFiles = '**/{*.vsh,*.fsh,*.glsl,*.json,*.zip,*.jar,*.png,mcfpp.toml,pack.mcmeta}';
const selector: vscode.DocumentSelector = [
  { scheme: 'file', language },
  ...['**/*.vsh', '**/*.fsh', '**/*.glsl', '**/post_effect/**/*.json'].map(pattern => ({ scheme: 'file', pattern })),
];
const tokenTypes = ['keyword', 'type', 'number', 'comment', 'macro', 'operator', 'string'];
const legend = new vscode.SemanticTokensLegend(tokenTypes);
const kinds: Record<string, vscode.CompletionItemKind> = {
  keyword: vscode.CompletionItemKind.Keyword,
  function: vscode.CompletionItemKind.Function,
  variable: vscode.CompletionItemKind.Variable,
  type: vscode.CompletionItemKind.Struct,
  field: vscode.CompletionItemKind.Field,
  reference: vscode.CompletionItemKind.Reference,
};

const offsets = (doc: vscode.TextDocument, start: number, end: number) =>
  new vscode.Range(doc.positionAt(start), doc.positionAt(end));
const uri = (file: vscode.Uri) => pathToFileURL(file.fsPath).href;
const supported = (doc: vscode.TextDocument) =>
  doc.uri.scheme === 'file' && (shaderFile.test(doc.uri.fsPath) || effectFile.test(doc.uri.fsPath));

async function query<T>(doc: vscode.TextDocument, operation: string, offset = 0, token?: vscode.CancellationToken) {
  if (!supported(doc)) return undefined;
  const overlays: Record<string, string> = {};
  for (const open of vscode.workspace.textDocuments) {
    if (open === doc || open.uri.scheme !== 'file' || !open.isDirty) continue;
    if (supported(open) || metadataFile.test(path.basename(open.uri.fsPath))) overlays[uri(open.uri)] = open.getText();
  }
  const roots = vscode.workspace.workspaceFolders?.filter(folder => folder.uri.scheme === 'file').map(folder => uri(folder.uri)) ?? [];
  const setting = vscode.workspace.getConfiguration('mcfpp', doc.uri).get<string>('shader.minecraftClient')?.trim();
  const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
  const client = setting && !path.isAbsolute(setting) && folder ? path.resolve(folder.uri.fsPath, setting) : setting;
  return requestResource<T>('mcfpp/shader', {
    uri: uri(doc.uri), text: doc.getText(), offset, locale: vscode.env.language, operation, roots, overlays, client,
  }, token);
}

function archiveUri(target: Destination) {
  return vscode.Uri.from({
    scheme: archiveScheme, path: '/' + target.entry, query: JSON.stringify({ path: target.path, entry: target.entry }),
  });
}

class ShaderArchive implements vscode.FileSystemProvider {
  private readonly changes = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  readonly onDidChangeFile = this.changes.event;
  dispose() { this.changes.dispose(); }
  watch() { return new vscode.Disposable(() => {}); }

  async stat(uri: vscode.Uri): Promise<vscode.FileStat> {
    return { type: vscode.FileType.File, ctime: 0, mtime: 0, size: (await this.readFile(uri)).length, permissions: vscode.FilePermission.Readonly };
  }
  async readFile(uri: vscode.Uri) {
    const data = await requestResource<string>('mcfpp/shaderArchiveEntry', JSON.parse(uri.query));
    if (data == null) throw vscode.FileSystemError.FileNotFound(uri);
    return Buffer.from(data, 'base64');
  }
  readDirectory(): [string, vscode.FileType][] { return []; }
  createDirectory(): never { throw vscode.FileSystemError.NoPermissions(); }
  writeFile(): never { throw vscode.FileSystemError.NoPermissions(); }
  delete(): never { throw vscode.FileSystemError.NoPermissions(); }
  rename(): never { throw vscode.FileSystemError.NoPermissions(); }
}

export function registerShaders(context: vscode.ExtensionContext) {
  const diagnostics = vscode.languages.createDiagnosticCollection('minecraft-shader');
  const archive = new ShaderArchive();
  const watcher = vscode.workspace.createFileSystemWatcher(watchedFiles);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let pendingIndex = false;
  let pendingAnalysis = false;
  let runningDiagnostics: vscode.CancellationTokenSource | undefined;
  const previousLanguages = new Map<string, string>();

  function schedule(reindex = false, invalidateAnalysis = false) {
    pendingIndex ||= reindex;
    pendingAnalysis ||= reindex || invalidateAnalysis;
    runningDiagnostics?.cancel();
    generation++;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const epoch = generation;
      const reindex = pendingIndex;
      const invalidate = pendingAnalysis;
      pendingIndex = pendingAnalysis = false;
      const current = new vscode.CancellationTokenSource();
      runningDiagnostics = current;
      void update(epoch, reindex, invalidate, current.token).catch(error => {
        if (!current.token.isCancellationRequested) console.warn('MCFPP shader diagnostics', error);
      }).finally(() => {
        if (runningDiagnostics === current) runningDiagnostics = undefined;
        current.dispose();
      });
    }, 180);
  }

  async function update(epoch: number, reindex: boolean, invalidate: boolean, token: vscode.CancellationToken) {
    if (invalidate) await requestResource('mcfpp/shadersChanged', { reindex });
    const active = vscode.window.activeTextEditor?.document;
    const documents = vscode.workspace.textDocuments.filter(supported);
    if (active && documents.includes(active)) documents.unshift(...documents.splice(documents.indexOf(active), 1));
    for (const doc of documents) {
      if (token.isCancellationRequested) return;
      if (doc.isClosed) continue;
      const version = doc.version;
      const result = await query<Problem[]>(doc, 'diagnostics', 0, token);
      if (epoch !== generation || token.isCancellationRequested) return;
      if (doc.version !== version || doc.isClosed) continue;
      if (result == null) {
        diagnostics.delete(doc.uri);
        const original = previousLanguages.get(doc.uri.toString());
        if (doc.languageId === language && original) {
          previousLanguages.delete(doc.uri.toString());
          await vscode.languages.setTextDocumentLanguage(doc, original);
        }
        continue;
      }
      if (shaderLanguages.has(doc.languageId) && shaderFile.test(doc.uri.fsPath)) {
        previousLanguages.set(doc.uri.toString(), doc.languageId);
        await vscode.languages.setTextDocumentLanguage(doc, language);
        continue;
      }
      diagnostics.set(doc.uri, result.map(problem => {
        const diagnostic = new vscode.Diagnostic(offsets(doc, problem.start, problem.end), problem.message);
        diagnostic.source = 'Minecraft Shader';
        return diagnostic;
      }));
    }
  }

  context.subscriptions.push(diagnostics, archive, watcher,
    vscode.workspace.registerFileSystemProvider(archiveScheme, archive, { isReadonly: true }),
    watcher.onDidCreate(file => { if (relevantFile(file)) schedule(true); }),
    watcher.onDidDelete(file => { if (relevantFile(file)) schedule(true); }),
    watcher.onDidChange(file => {
      if (metadataFile.test(path.basename(file.fsPath)) || /\.(zip|jar)$/.test(file.fsPath)) schedule(true);
      else if (shaderFile.test(file.fsPath) || effectFile.test(file.fsPath)) schedule(false, true);
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => schedule(true)),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('mcfpp.shader.minecraftClient')) schedule(true);
    }),
    vscode.workspace.onDidOpenTextDocument(doc => {
      if (supported(doc)) schedule();
      if (doc.uri.scheme === archiveScheme && doc.languageId !== language && shaderFile.test(doc.uri.path)) {
        void vscode.languages.setTextDocumentLanguage(doc, language);
      }
    }),
    vscode.workspace.onDidCloseTextDocument(doc => {
      if (supported(doc)) { diagnostics.delete(doc.uri); schedule(); }
    }),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.uri.scheme !== 'file' || !event.contentChanges.length) return;
      if (metadataFile.test(path.basename(event.document.uri.fsPath))) schedule(true);
      else if (supported(event.document)) schedule();
    }),
    vscode.languages.registerCompletionItemProvider(selector, {
      async provideCompletionItems(doc, position, token) {
        const result = await query<Proposal[]>(doc, 'completion', doc.offsetAt(position), token);
        if (token.isCancellationRequested) return;
        return result?.map(proposal => {
          const item = new vscode.CompletionItem(proposal.label, kinds[proposal.category]);
          item.detail = proposal.detail;
          item.insertText = proposal.insert;
          item.range = offsets(doc, proposal.start, proposal.end);
          if (proposal.documentation) item.documentation = new vscode.MarkdownString(proposal.documentation);
          return item;
        });
      },
    }, '.', '#', '<', '"', '/', ':'),
    vscode.languages.registerHoverProvider(selector, {
      async provideHover(doc, position, token) {
        const result = await query<Information>(doc, 'information', doc.offsetAt(position), token);
        if (!token.isCancellationRequested && result)
          return new vscode.Hover(new vscode.MarkdownString(result.markdown), offsets(doc, result.start, result.end));
      },
    }),
    vscode.languages.registerDefinitionProvider(selector, {
      async provideDefinition(doc, position, token) {
        const result = await query<Information>(doc, 'information', doc.offsetAt(position), token);
        const target = result?.destination;
        if (token.isCancellationRequested || !target) return;
        const destination = target.entry ? archiveUri(target) : vscode.Uri.file(target.path);
        const origin = new vscode.Position(0, 0);
        const point = target.offset === 0 ? origin : (await vscode.workspace.openTextDocument(destination)).positionAt(target.offset);
        return new vscode.Location(destination, point);
      },
    }),
    vscode.languages.registerDocumentSemanticTokensProvider(selector, {
      async provideDocumentSemanticTokens(doc, token) {
        if (!shaderFile.test(doc.uri.fsPath)) return;
        const result = await query<Highlight[]>(doc, 'highlights', 0, token);
        if (!result || token.isCancellationRequested) return;
        const builder = new vscode.SemanticTokensBuilder(legend);
        for (const highlight of result) {
          const range = offsets(doc, highlight.start, highlight.end);
          for (let line = range.start.line; line <= range.end.line; line++) {
            const start = line === range.start.line ? range.start.character : 0;
            const end = line === range.end.line ? range.end.character : doc.lineAt(line).text.length;
            if (end > start) builder.push(line, start, end - start, tokenTypes.indexOf(highlight.type));
          }
        }
        return builder.build();
      },
    }, legend),
    new vscode.Disposable(() => {
      if (timer) clearTimeout(timer);
      runningDiagnostics?.cancel();
    }),
  );
  schedule();
}

function relevantFile(file: vscode.Uri) {
  return shaderFile.test(file.fsPath) || effectFile.test(file.fsPath) || metadataFile.test(path.basename(file.fsPath)) ||
    /\.(zip|jar|png)$/.test(file.fsPath);
}
