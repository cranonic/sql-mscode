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
      const raw = settings || {};
      const langOverrides = raw['[sql]'] && typeof raw['[sql]'] === 'object' ? raw['[sql]'] : null;
      const s = langOverrides ? { ...raw, ...langOverrides } : raw;
      const enabled = s['lsp.sql.enabled'] !== false;
      const dialect = s['sql.dialect'] || 'postgresql';
      const indentSize = Number(s['sql.format.indentSize'] ?? s['editor.tabSize'] ?? 2) || 2;
      const opts = {
        hover: enabled && s['lsp.sql.hover'] !== false,
        completion: enabled && s['lsp.sql.completion'] !== false,
        linting: enabled && s['lsp.sql.linting'] !== false,
        inlayHints: enabled && s['lsp.sql.inlayHints'] !== false && s['sql.inlayHints.columnTypes'] !== false,
        dialect,
        tabSize: indentSize,
        'sql.dialect': dialect,
        'sql.lint.requireWhereOnWrite': s['sql.lint.requireWhereOnWrite'] !== false,
        'sql.lint.warnSelectStar': s['sql.lint.warnSelectStar'] !== false,
        'sql.lint.checkSchema': s['sql.lint.checkSchema'] !== false,
        'sql.format.keywordCase': s['sql.format.keywordCase'] || 'upper',
        'sql.format.indentSize': indentSize,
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
  let serverReg = lsp.registerServer(SQL_LANGS, buildServerConfig());
  context.subscriptions.push({
    dispose: () => {
      try {
        if (serverReg && typeof serverReg.dispose === 'function') serverReg.dispose();
        else lsp.unregisterServer(SQL_LANGS);
      } catch (_) {}
    },
  });

  const getStatusCfg = () => {
    const cfg = workspace.getConfiguration?.('sql', 'sql');
    return {
      enabled: cfg?.get?.('statusBar.enabled', true) !== false,
      dialect: cfg?.get?.('dialect', 'postgresql') || 'postgresql',
      mode: cfg?.get?.('server.mode', 'terminal') || 'terminal',
    };
  };

  const getSqlEngineSettingsSig = () => {
    const lspCfg = workspace.getConfiguration?.('lsp', 'sql');
    const sqlCfg = workspace.getConfiguration?.('sql', 'sql');
    const edCfg = workspace.getConfiguration?.('editor', 'sql');
    return JSON.stringify({
      enabled: lspCfg?.get?.('sql.enabled', true) !== false,
      linting: lspCfg?.get?.('sql.linting', true) !== false,
      hover: lspCfg?.get?.('sql.hover', true) !== false,
      completion: lspCfg?.get?.('sql.completion', true) !== false,
      inlayHintsLsp: lspCfg?.get?.('sql.inlayHints', true) !== false,
      mode: sqlCfg?.get?.('server.mode', 'terminal') || 'terminal',
      dialect: sqlCfg?.get?.('dialect', 'postgresql') || 'postgresql',
      requireWhereOnWrite: sqlCfg?.get?.('lint.requireWhereOnWrite', true) !== false,
      warnSelectStar: sqlCfg?.get?.('lint.warnSelectStar', true) !== false,
      checkSchema: sqlCfg?.get?.('lint.checkSchema', true) !== false,
      keywordCase: sqlCfg?.get?.('format.keywordCase', 'upper') || 'upper',
      indentSize: Number(sqlCfg?.get?.('format.indentSize', 2)) || 2,
      inlayColumnTypes: sqlCfg?.get?.('inlayHints.columnTypes', true) !== false,
      tabSize: Number(edCfg?.get?.('tabSize', 2)) || 2,
    });
  };

  let lastState = { languageId: 'sql', state: 'ready', detail: '' };
  let activeEventIsSql = false;
  let manuallyStopped = false;
  let pendingConfigRefresh = false;
  let suppressConfigRestart = false;
  let refreshTimer = null;
  let lastEngineSig = getSqlEngineSettingsSig();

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

  const dispatchSqlRestart = (extraDetail = {}) => {
    serverReg = lsp.registerServer(SQL_LANGS, buildServerConfig());
    try {
      globalThis.window?.dispatchEvent?.(
        new CustomEvent('ms-lsp-restart', { detail: { langs: SQL_LANGS, ...extraDetail } }),
      );
    } catch (_) {}
  };

  const triggerSqlServerRefresh = (delayMs = 120) => {
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      const lspEnabled = workspace.getConfiguration?.('lsp', 'sql')?.get?.('sql.enabled', true) !== false;
      if (!lspEnabled || manuallyStopped) return;
      serverReg = lsp.registerServer(SQL_LANGS, buildServerConfig());
      const shouldRestartNow = isSqlTabActive() || lastState.languageId === 'sql';
      if (shouldRestartNow) {
        pendingConfigRefresh = true;
        if (isSqlTabActive()) renderStatus({ languageId: 'sql', state: 'starting' });
        try {
          globalThis.window?.dispatchEvent?.(
            new CustomEvent('ms-lsp-restart', { detail: { langs: SQL_LANGS } }),
          );
        } catch (_) {}
      } else {
        pendingConfigRefresh = true;
      }
    }, delayMs);
  };

  context.subscriptions.push({
    dispose: () => {
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
    },
  });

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
    manuallyStopped = false;
    pendingConfigRefresh = false;
    renderStatus({ languageId: 'sql', state: 'starting' });
    serverReg = lsp.registerServer(SQL_LANGS, buildServerConfig());
    try { await lsp.startServer?.('sql'); } catch (_) {}
    try { globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-start', { detail: { langs: SQL_LANGS } })); } catch (_) {}
    window.showInformationMessage('SQL language server starting…');
  });

  const stopCmd = commands.registerCommand('sql.stopServer', () => {
    manuallyStopped = true;
    pendingConfigRefresh = false;
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    try {
      lsp.stopServer?.('sql');
      globalThis.window?.dispatchEvent?.(new CustomEvent('ms-lsp-stop', { detail: { langs: SQL_LANGS } }));
    } catch (_) {}
    renderStatus({ languageId: 'sql', state: 'stopped' });
    window.showInformationMessage('SQL language server stopped.');
  });

  const restartCmd = commands.registerCommand('sql.restartServer', () => {
    manuallyStopped = false;
    pendingConfigRefresh = false;
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    renderStatus({ languageId: 'sql', state: 'starting' });
    try {
      lsp.stopServer?.('sql');
      lsp.unregisterServer?.(SQL_LANGS);
    } catch (_) {}
    dispatchSqlRestart();
    window.showInformationMessage('SQL language server restarting…');
  });

  const modeCmd = commands.registerCommand('sql.selectServerMode', () => {
    const cfg = workspace.getConfiguration?.('sql');
    const cur = cfg?.get?.('server.mode', 'terminal') || 'terminal';
    const next = cur === 'terminal' ? 'web-worker' : 'terminal';
    suppressConfigRestart = true;
    try {
      cfg?.update?.('server.mode', next);
    } finally {
      suppressConfigRestart = false;
    }
    lastEngineSig = getSqlEngineSettingsSig();
    manuallyStopped = false;
    pendingConfigRefresh = false;
    if (refreshTimer) {
      clearTimeout(refreshTimer);
      refreshTimer = null;
    }
    renderStatus({ languageId: 'sql', state: 'starting' });
    dispatchSqlRestart({ mode: next });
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
    const prevDialect = getStatusCfg().dialect;
    suppressConfigRestart = true;
    try {
      workspace.getConfiguration?.('sql')?.update?.('dialect', picked.id);
    } finally {
      suppressConfigRestart = false;
    }
    lastEngineSig = getSqlEngineSettingsSig();
    renderStatus(lastState);
    if (picked.id !== prevDialect && !manuallyStopped) {
      manuallyStopped = false;
      pendingConfigRefresh = false;
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      if (isSqlTabActive()) renderStatus({ languageId: 'sql', state: 'starting' });
      dispatchSqlRestart();
    }
    window.showInformationMessage(`SQL dialect set to ${picked.label}.`);
  });

  const formatCmd = commands.registerCommand('sql.formatDocument', () => {
    const editor = window.activeTextEditor;
    if (!editor?.document) return window.showErrorMessage('No active SQL file.');
    const text = editor.document.getText();
    const lines = text.split('\n');
    const cfg = workspace.getConfiguration?.('sql', editor.document);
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
        tooltip: `SQL Language Server (${cfg.dialect}, ${cfg.mode}) — Click for controls`,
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

    if (detail.state === 'starting') {
      manuallyStopped = false;
      pendingConfigRefresh = false;
    } else if (detail.state === 'stopped') {
      const lspEnabled = workspace.getConfiguration?.('lsp', 'sql')?.get?.('sql.enabled', true) !== false;
      if (lspEnabled) manuallyStopped = true;
    } else if (detail.state === 'ready') {
      manuallyStopped = false;
      if (pendingConfigRefresh && detail.mode !== 'web-worker') {
        pendingConfigRefresh = false;
        setTimeout(() => {
          dispatchSqlRestart();
        }, 20);
      } else {
        pendingConfigRefresh = false;
      }
    }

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

  const cfgSub = workspace.onDidChangeConfiguration?.(() => {
    renderStatus(lastState);
    const nextSig = getSqlEngineSettingsSig();
    if (nextSig === lastEngineSig) return;
    lastEngineSig = nextSig;
    if (suppressConfigRestart) return;

    const lspEnabled = workspace.getConfiguration?.('lsp', 'sql')?.get?.('sql.enabled', true) !== false;
    if (!lspEnabled) {
      pendingConfigRefresh = false;
      if (refreshTimer) {
        clearTimeout(refreshTimer);
        refreshTimer = null;
      }
      serverReg = lsp.registerServer(SQL_LANGS, buildServerConfig());
      return;
    }

    if (!manuallyStopped) {
      triggerSqlServerRefresh();
    }
  });
  if (cfgSub?.dispose) context.subscriptions.push(cfgSub);

  context.subscriptions.push(startCmd, stopCmd, restartCmd, modeCmd, dialectCmd, formatCmd, actionsCmd);
}

export function deactivate() {
  try { lsp.unregisterServer(SQL_LANGS); } catch (_) {}
}
