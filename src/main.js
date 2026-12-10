import { window, lsp, commands, workspace } from '@mscode/api';
import {
  SQL_WORKER_CODE,
  assembleSqlEngineSource,
  formatSqlDocument,
} from './workerEntry.js';
import {
  SQL_CHECK_CMD,
  SQL_SERVER_CMD,
  buildSqlPostInstall,
} from './server/nodeScriptBuilder.js';

const SQL_LANGS = ['sql'];
const SQL_FILE_RE = /\.(sql|ddl|dml)$/i;

export function buildServerConfig() {
  return {
    packages: ['nodejs'],
    prootPackages: ['nodejs'],
    postInstall: buildSqlPostInstall(assembleSqlEngineSource),
    checkCmd: SQL_CHECK_CMD,
    serverCmd: SQL_SERVER_CMD,
    workerCode: SQL_WORKER_CODE,
    serverModeSetting: 'sql.server.mode',
    defaultMode: 'terminal',
    resolveOptions: (settings) => {
      const s = settings || {};
      const opts = {
        hover: s['lsp.sql.enabled'] !== false,
        completion: s['lsp.sql.enabled'] !== false,
        linting: s['lsp.sql.enabled'] !== false,
        inlayHints: s['sql.inlayHints.columnTypes'] !== false,
        dialect: s['sql.dialect'] || 'postgresql',
        tabSize: s['sql.format.indentSize'] ?? 2,
        'sql.dialect': s['sql.dialect'] || 'postgresql',
        'sql.lint.requireWhereOnWrite': s['sql.lint.requireWhereOnWrite'] !== false,
        'sql.lint.warnSelectStar': s['sql.lint.warnSelectStar'] !== false,
        'sql.lint.checkSchema': s['sql.lint.checkSchema'] !== false,
        'sql.format.keywordCase': s['sql.format.keywordCase'] || 'upper',
        'sql.format.indentSize': s['sql.format.indentSize'] ?? 2,
        'sql.inlayHints.columnTypes': s['sql.inlayHints.columnTypes'] !== false,
      };
      return {
        ...opts,
        initializationOptions: opts,
      };
    },
  };
}

export function activate(context) {
  const reg = lsp.registerServer(SQL_LANGS, buildServerConfig());
  if (reg && typeof reg.dispose === 'function') context.subscriptions.push(reg);
  else context.subscriptions.push({ dispose: () => lsp.unregisterServer(SQL_LANGS) });

  const getStatusCfg = () => {
    const cfg = workspace.getConfiguration?.('sql');
    return {
      enabled: cfg?.get?.('statusBar.enabled', true) !== false,
      dialect: cfg?.get?.('dialect', 'postgresql') || 'postgresql',
      mode: cfg?.get?.('server.mode', 'terminal') || 'terminal',
    };
  };

  let lastState = { languageId: 'sql', state: 'ready', detail: '' };
  let activeEventIsSql = false;

  const isSqlTabActive = (tabOverride, hasTabOverride = false) => {
    if (hasTabOverride && !tabOverride) return false;
    const tab = tabOverride ?? window.activeTab;
    if (tab && tab.type && tab.type !== 'code') return false;
    const ed = window.activeTextEditor;
    const docLang = ed?.document?.languageId;
    const tabLang = tab?.languageId;
    if (docLang === 'sql' || tabLang === 'sql') return true;
    const docPath = String(ed?.document?.fsPath || ed?.document?.fileName || ed?.document?.uri || '');
    const tabPath = String(tab?.filePath || tab?.path || tab?.title || '');
    if (SQL_FILE_RE.test(docPath) || SQL_FILE_RE.test(tabPath)) return true;
    return activeEventIsSql && !docLang && !tabLang && !docPath && !tabPath;
  };

  const openLspControls = async () => {
    const cfg = getStatusCfg();
    const picked = await window.showQuickPick?.(
      [
        { id: 'restart', label: 'Restart SQL Server', leftIcon: 'refresh', description: `Mode: ${cfg.mode}` },
        { id: 'start', label: 'Start SQL Server', leftIcon: 'play', description: 'Start or resume SQL LSP' },
        { id: 'stop', label: 'Stop SQL Server', leftIcon: 'debug-stop', description: 'Stop active SQL LSP' },
        { id: 'dialect', label: 'Select SQL Dialect', leftIcon: 'database', description: `Current: ${cfg.dialect}` },
        { id: 'mode', label: 'Switch Server Mode', leftIcon: 'arrow-swap', description: cfg.mode === 'terminal' ? 'Switch to Web Worker' : 'Switch to Terminal' },
        { id: 'format', label: 'Format Document', leftIcon: 'symbol-keyword', description: 'Format active SQL query' },
      ],
      { placeHolder: 'SQL Language Server' },
    );
    if (!picked) return;
    const map = {
      restart: 'sql.restartServer',
      start: 'sql.startServer',
      stop: 'sql.stopServer',
      dialect: 'sql.selectDialect',
      mode: 'sql.selectServerMode',
      format: 'sql.formatDocument',
    };
    if (map[picked.id]) void commands.executeCommand(map[picked.id]);
  };

  const startCmd = commands.registerCommand('sql.startServer', async () => {
    renderStatus({ languageId: 'sql', state: 'starting' });
    const r = lsp.registerServer(SQL_LANGS, buildServerConfig());
    if (r?.dispose) context.subscriptions.push(r);
    try { await lsp.startServer?.('sql'); } catch (_) {}
    try { globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-start', { detail: { langs: SQL_LANGS } })); } catch (_) {}
    window.showInformationMessage('SQL language server starting…');
  });

  const stopCmd = commands.registerCommand('sql.stopServer', () => {
    try {
      lsp.stopServer?.('sql');
      globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-stop', { detail: { langs: SQL_LANGS } }));
    } catch (_) {}
    renderStatus({ languageId: 'sql', state: 'stopped' });
    window.showInformationMessage('SQL language server stopped.');
  });

  const restartCmd = commands.registerCommand('sql.restartServer', () => {
    renderStatus({ languageId: 'sql', state: 'starting' });
    try {
      lsp.stopServer?.('sql');
      lsp.unregisterServer?.(SQL_LANGS);
    } catch (_) {}
    const r = lsp.registerServer(SQL_LANGS, buildServerConfig());
    if (r?.dispose) context.subscriptions.push(r);
    try { globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-restart', { detail: { langs: SQL_LANGS } })); } catch (_) {}
    window.showInformationMessage('SQL language server restarting…');
  });

  const modeCmd = commands.registerCommand('sql.selectServerMode', () => {
    const cfg = workspace.getConfiguration?.('sql');
    const cur = cfg?.get?.('server.mode', 'terminal') || 'terminal';
    const next = cur === 'terminal' ? 'web-worker' : 'terminal';
    cfg?.update?.('server.mode', next);
    try { globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-restart', { detail: { langs: SQL_LANGS, mode: next } })); } catch (_) {}
    window.showInformationMessage(`SQL LSP mode switched to ${next}.`);
  });

  const dialectCmd = commands.registerCommand('sql.selectDialect', async () => {
    const picked = await window.showQuickPick?.(
      [
        { id: 'postgresql', label: 'PostgreSQL', description: 'SERIAL, JSONB, RETURNING, DATE_TRUNC' },
        { id: 'mysql', label: 'MySQL / MariaDB', description: 'AUTO_INCREMENT, IFNULL, ENGINE' },
        { id: 'sqlite', label: 'SQLite', description: 'AUTOINCREMENT, PRAGMA' },
        { id: 'ansi', label: 'ANSI SQL', description: 'Standard portable SQL' },
      ],
      { placeHolder: 'Select Active SQL Dialect' },
    );
    if (!picked) return;
    workspace.getConfiguration?.('sql')?.update?.('dialect', picked.id);
    renderStatus(lastState);
    window.showInformationMessage(`SQL dialect set to ${picked.label}.`);
  });

  const formatCmd = commands.registerCommand('sql.formatDocument', () => {
    const editor = window.activeTextEditor;
    if (!editor?.document) return window.showErrorMessage('No active SQL file.');
    const text = editor.document.getText();
    const lines = text.split('\n');
    const cfg = workspace.getConfiguration?.('sql');
    const keywordCase = cfg?.get?.('format.keywordCase', 'upper') || 'upper';
    const indentSize = cfg?.get?.('format.indentSize', 2) || 2;
    const formatted = formatSqlDocument(text, keywordCase, indentSize);
    editor.edit((eb) => {
      eb.replace(1, 1, lines.length, lines[lines.length - 1].length + 1, formatted);
    });
    window.showInformationMessage('SQL document formatted.');
  });

  const actionsCmd = commands.registerCommand('sql.lspActions', openLspControls);

  const initialCfg = getStatusCfg();
  const statusBar = window.statusBar?.registerItem?.({
    id: 'sql-lsp-status',
    alignment: 'right',
    priority: 87,
    icon: 'database',
    label: `{SQL:${initialCfg.dialect}}`,
    when: "activeTabType == 'code'",
    hidden: !initialCfg.enabled || !isSqlTabActive(),
    tooltip: `SQL Language Server (${initialCfg.dialect}, ${initialCfg.mode}) — Click for controls`,
    command: 'sql.lspActions',
    onClick: () => {
      void openLspControls();
    },
  });
  if (statusBar) context.subscriptions.push(statusBar);

  function renderStatus(detail, tabOverride, hasTabOverride = false) {
    if (!statusBar?.update) return;
    const cfg = getStatusCfg();
    const visible = cfg.enabled && isSqlTabActive(tabOverride, hasTabOverride);
    if (!visible) {
      statusBar.update({ hidden: true });
      return;
    }
    const state = detail?.state || 'ready';
    if (state === 'starting') {
      statusBar.update({
        hidden: false,
        label: '{SQL} Starting…',
        icon: 'sync',
        spin: true,
        color: undefined,
        tooltip: 'Starting SQL Language Server…',
      });
    } else if (state === 'stopped') {
      statusBar.update({
        hidden: false,
        label: '{SQL} Off',
        icon: 'debug-stop',
        spin: false,
        color: undefined,
        tooltip: 'SQL Language Server Stopped (Click for options)',
      });
    } else if (state === 'error') {
      statusBar.update({
        hidden: false,
        label: '{SQL} Error',
        icon: 'error',
        spin: false,
        color: 'var(--ms-error, #f14c4c)',
        tooltip: detail?.detail || 'SQL Language Server Error',
      });
    } else {
      statusBar.update({
        hidden: false,
        label: `{SQL:${cfg.dialect}}`,
        icon: 'database',
        spin: false,
        color: undefined,
        tooltip: detail?.detail || `SQL Language Server (${cfg.dialect}, ${cfg.mode}) — Click for controls`,
      });
    }
  }

  const onLspStatus = (ev) => {
    const detail = ev?.detail;
    if (!detail) return;
    if (detail.languageId !== 'sql') {
      activeEventIsSql = false;
      renderStatus(lastState);
      return;
    }
    activeEventIsSql = true;
    lastState = detail;
    renderStatus(detail);
  };

  if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.addEventListener === 'function') {
    globalThis.window.addEventListener('ms-lsp-status-changed', onLspStatus);
    context.subscriptions.push({
      dispose: () => globalThis.window.removeEventListener('ms-lsp-status-changed', onLspStatus),
    });
  }

  const tabSub = window.onDidChangeActiveTab?.((tab) => {
    activeEventIsSql = false;
    renderStatus(lastState, tab, true);
  });
  if (tabSub?.dispose) context.subscriptions.push(tabSub);

  const editorSub = window.onDidChangeActiveTextEditor?.(() => {
    renderStatus(lastState);
  });
  if (editorSub?.dispose) context.subscriptions.push(editorSub);

  const cfgSub = workspace.onDidChangeConfiguration?.(() => renderStatus(lastState));
  if (cfgSub?.dispose) context.subscriptions.push(cfgSub);

  context.subscriptions.push(startCmd, stopCmd, restartCmd, modeCmd, dialectCmd, formatCmd, actionsCmd);
}

export function deactivate() {
  try { lsp.unregisterServer(SQL_LANGS); } catch (_) {}
}
