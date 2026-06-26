import * as vscode from 'vscode';
import { parseSql } from './parser';

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    vscode.commands.registerCommand('midnightErd.open', (uri?: vscode.Uri) => openDiagram(context, uri))
  );
}

export function deactivate() {}

async function resolveSqlDocument(uri?: vscode.Uri): Promise<vscode.TextDocument | undefined> {
  if (uri) {
    return vscode.workspace.openTextDocument(uri);
  }
  const active = vscode.window.activeTextEditor?.document;
  if (active && (active.languageId === 'sql' || active.fileName.endsWith('.sql'))) {
    return active;
  }
  const found = await vscode.workspace.findFiles('**/*.sql', '**/node_modules/**', 10);
  if (found.length === 0) {
    vscode.window.showWarningMessage(vscode.l10n.t('No .sql file found in the workspace.'));
    return undefined;
  }
  if (found.length === 1) {
    return vscode.workspace.openTextDocument(found[0]);
  }
  const pick = await vscode.window.showQuickPick(
    found.map((f) => ({ label: vscode.workspace.asRelativePath(f), uri: f })),
    { placeHolder: vscode.l10n.t('Select a .sql file to diagram') }
  );
  return pick ? vscode.workspace.openTextDocument(pick.uri) : undefined;
}

async function openDiagram(context: vscode.ExtensionContext, uri?: vscode.Uri) {
  const doc = await resolveSqlDocument(uri);
  if (!doc) return;

  const panel = vscode.window.createWebviewPanel(
    'midnightErd',
    `Midnight ERD: ${pathName(doc.uri)}`,
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, 'media')],
    }
  );

  const stateKey = `layout:${doc.uri.toString()}`;

  const send = () => {
    const schema = parseSql(doc.getText());
    panel.webview.postMessage({
      type: 'schema',
      schema,
      title: pathName(doc.uri),
      layout: context.globalState.get(stateKey),
      strings: {
        stats: vscode.l10n.t('{0} tables · {1} relations'),
        matches: vscode.l10n.t('{0} / {1} matched'),
      },
    });
  };

  panel.webview.html = buildHtml(panel.webview, context.extensionUri);

  // Re-parse on save of the same document.
  const saveSub = vscode.workspace.onDidSaveTextDocument((saved) => {
    if (saved.uri.toString() === doc.uri.toString()) send();
  });
  panel.onDidDispose(() => saveSub.dispose());

  panel.webview.onDidReceiveMessage(async (msg) => {
    if (!msg) return;
    if (msg.type === 'ready') {
      send();
    } else if (msg.type === 'saveLayout') {
      await context.globalState.update(stateKey, msg.layout);
    } else if (msg.type === 'clearLayout') {
      await context.globalState.update(stateKey, undefined);
    } else if (msg.type === 'export') {
      await exportDiagram(doc.uri, msg.format, msg.data);
    }
  });
}

async function exportDiagram(source: vscode.Uri, format: string, data: string) {
  const base = pathName(source).replace(/\.sql$/i, '');
  const dir = source.with({ path: source.path.replace(/[^/]+$/, '') });
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.joinPath(dir, `${base}.${format}`),
    filters: { [format.toUpperCase()]: [format] },
  });
  if (!target) return;

  const bytes =
    format === 'png'
      ? Buffer.from(data.replace(/^data:image\/png;base64,/, ''), 'base64')
      : Buffer.from(data, 'utf8');
  await vscode.workspace.fs.writeFile(target, bytes);
  vscode.window.showInformationMessage(
    vscode.l10n.t('Exported to {0}', vscode.workspace.asRelativePath(target))
  );
}

function pathName(uri: vscode.Uri): string {
  const parts = uri.path.split('/');
  return parts[parts.length - 1] || uri.path;
}

function buildHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = makeNonce();
  const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'main.js'));
  const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', 'style.css'));
  const csp = [
    `default-src 'none'`,
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');

  const t = {
    fit: escapeHtml(vscode.l10n.t('Fit')),
    fitTitle: escapeHtml(vscode.l10n.t('Fit to view')),
    reset: escapeHtml(vscode.l10n.t('Reset')),
    resetTitle: escapeHtml(vscode.l10n.t('Reset layout')),
    pngTitle: escapeHtml(vscode.l10n.t('Export PNG')),
    svgTitle: escapeHtml(vscode.l10n.t('Export SVG')),
    mdTitle: escapeHtml(vscode.l10n.t('Export data dictionary (Markdown)')),
    search: escapeHtml(vscode.l10n.t('Search tables…')),
  };

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="${csp}" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Midnight ERD</title>
</head>
<body>
  <div id="toolbar">
    <span id="title"></span>
    <input id="search" type="text" placeholder="${t.search}" aria-label="${t.search}" />
    <button id="fit" class="icon-btn" title="${t.fitTitle}" aria-label="${t.fit}">⤢</button>
    <button id="reset" class="icon-btn" title="${t.resetTitle}" aria-label="${t.reset}">↺</button>
    <button id="export-png" title="${t.pngTitle}">PNG</button>
    <button id="export-svg" title="${t.svgTitle}">SVG</button>
    <button id="export-md" title="${t.mdTitle}">MD</button>
    <span id="stats"></span>
  </div>
  <svg id="canvas" xmlns="http://www.w3.org/2000/svg"></svg>
  <div id="tooltip" hidden></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function makeNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}
