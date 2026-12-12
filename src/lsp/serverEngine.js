// Transport-agnostic JSON-RPC 2.0 SQL Language Server loop (Web Worker + Node stdio).

export function sqlServerBootstrap(hostBridge, modules) {
  'use strict';

  const bridge = hostBridge || {
    post: (msg) => {
      if (typeof self !== 'undefined' && typeof self.postMessage === 'function') {
        self.postMessage(msg);
      }
    },
    bind: (onMsg) => {
      if (typeof self !== 'undefined') {
        self.onmessage = (ev) => onMsg(ev && ev.data);
      }
    },
    close: () => {
      try {
        if (typeof self !== 'undefined' && typeof self.close === 'function') self.close();
      } catch (_) {}
    },
  };

  const {
    textUtils,
    analyzer,
    formatter,
    completionProvider,
    intelligenceProviders,
  } = modules;

  const docs = new Map();
  const workspaceDocs = new Map();
  const extraSchemaTables = new Map();

  let settings = {
    dialect: 'postgresql',
    linting: true,
    requireWhereOnWrite: true,
    warnSelectStar: true,
    checkSchema: true,
    keywordCase: 'upper',
    indentSize: 2,
    inlayColumnTypes: true,
  };

  function post(msg) {
    bridge.post(msg);
  }
  function sendNotification(method, params) {
    post({ jsonrpc: '2.0', method, params });
  }
  function sendResult(id, result) {
    post({ jsonrpc: '2.0', id, result });
  }
  function sendError(id, code, message) {
    post({ jsonrpc: '2.0', id, error: { code, message } });
  }

  function getAnalysis(uri) {
    const doc = docs.get(uri);
    if (!doc) return null;
    if (!doc.analysis) {
      doc.analysis = analyzer.analyzeSql(uri, doc.text, {
        settings,
        workspaceDocs,
        extraSchemaTables,
      });
    }
    return doc.analysis;
  }

  function analyzeAndPublish(uri) {
    const doc = docs.get(uri);
    if (!doc) return;
    doc.analysis = analyzer.analyzeSql(uri, doc.text, {
      settings,
      workspaceDocs,
      extraSchemaTables,
    });
    sendNotification('textDocument/publishDiagnostics', {
      uri,
      diagnostics: settings.linting ? doc.analysis.diagnostics : [],
    });
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const initOpts = cfg.initializationOptions && typeof cfg.initializationOptions === 'object' ? cfg.initializationOptions : {};
    const nestedSql = cfg.sql && typeof cfg.sql === 'object' ? cfg.sql : {};
    const flat = (k, nestedVal, fb) => {
      if (cfg[k] !== undefined) return cfg[k];
      if (initOpts[k] !== undefined) return initOpts[k];
      if (nestedVal !== undefined) return nestedVal;
      return fb;
    };
    settings = {
      dialect: flat('sql.dialect', nestedSql.dialect ?? cfg.dialect ?? initOpts.dialect, settings.dialect),
      linting: flat('lsp.sql.linting', cfg.linting ?? initOpts.linting, settings.linting) !== false,
      requireWhereOnWrite: flat('sql.lint.requireWhereOnWrite', nestedSql.lint?.requireWhereOnWrite, settings.requireWhereOnWrite) !== false,
      warnSelectStar: flat('sql.lint.warnSelectStar', nestedSql.lint?.warnSelectStar, settings.warnSelectStar) !== false,
      checkSchema: flat('sql.lint.checkSchema', nestedSql.lint?.checkSchema, settings.checkSchema) !== false,
      keywordCase: flat('sql.format.keywordCase', nestedSql.format?.keywordCase, settings.keywordCase),
      indentSize: Number(flat('sql.format.indentSize', nestedSql.format?.indentSize ?? cfg.tabSize ?? cfg['editor.tabSize'], settings.indentSize)) || 2,
      inlayColumnTypes: flat('sql.inlayHints.columnTypes', nestedSql.inlayHints?.columnTypes ?? cfg.inlayHints, settings.inlayColumnTypes) !== false,
    };
  }

  bridge.bind(function (msg) {
    if (!msg || typeof msg !== 'object') return;
    const { id, method, params } = msg;

    try {
      if (method === 'initialize') {
        applyConfig(params?.initializationOptions);
        if (typeof bridge.onInitialize === 'function') {
          try {
            bridge.onInitialize(params, {
              syncFile: (uri, text) => {
                if (uri && typeof text === 'string') workspaceDocs.set(uri, text);
              },
              registerExternalSchema: (tables) => {
                if (!Array.isArray(tables)) return;
                for (const tbl of tables) {
                  const tName = tbl?.tableName || tbl?.name;
                  if (!tName) continue;
                  const cols = new Map();
                  for (const c of tbl.columns || []) {
                    const cName = c?.columnName || c?.name;
                    if (!cName) continue;
                    cols.set(cName.toLowerCase(), {
                      name: cName,
                      type: c.type || c.dataType || 'ANY',
                      pk: Boolean(c.pk || c.isPrimaryKey),
                      nullable: c.nullable !== false,
                    });
                  }
                  extraSchemaTables.set(tName.toLowerCase(), {
                    name: tName,
                    kind: 'table',
                    uri: null,
                    range: null,
                    columns: cols,
                  });
                }
              },
            });
          } catch (_) {}
        }
        sendResult(id, {
          capabilities: {
            textDocumentSync: 1,
            completionProvider: { triggerCharacters: ['.'] },
            hoverProvider: true,
            signatureHelpProvider: { triggerCharacters: ['(', ','] },
            definitionProvider: true,
            referencesProvider: true,
            documentHighlightProvider: true,
            documentSymbolProvider: true,
            renameProvider: true,
            foldingRangeProvider: true,
            codeActionProvider: { codeActionKinds: ['quickfix'] },
            documentFormattingProvider: true,
            inlayHintProvider: true,
          },
        });
        return;
      }
      if (method === 'initialized') return;
      if (method === 'shutdown') {
        if (id != null) sendResult(id, null);
        return;
      }
      if (method === 'exit') {
        bridge.close?.();
        return;
      }
      if (method === 'mscode/syncFiles' || method === 'mscode/syncWorkspaceFiles') {
        for (const f of params?.files || []) {
          if (f?.uri && typeof f.text === 'string') workspaceDocs.set(f.uri, f.text);
        }
        for (const u of params?.removeUris || []) {
          workspaceDocs.delete(u);
        }
        return;
      }
      if (method === 'workspace/didChangeConfiguration') {
        applyConfig(params?.settings);
        for (const [u, d] of docs.entries()) {
          if (d) d.analysis = null;
          analyzeAndPublish(u);
        }
        return;
      }
      if (method === 'textDocument/didOpen') {
        const td = params?.textDocument;
        if (td?.uri) {
          docs.set(td.uri, { uri: td.uri, text: td.text || '', version: td.version || 1 });
          workspaceDocs.set(td.uri, td.text || '');
          analyzeAndPublish(td.uri);
        }
        return;
      }
      if (method === 'textDocument/didChange') {
        const uri = params?.textDocument?.uri;
        const changes = params?.contentChanges;
        if (uri && Array.isArray(changes) && changes.length) {
          const prev = docs.get(uri) || { uri, text: '', version: 1 };
          prev.text = changes[changes.length - 1].text;
          docs.set(uri, prev);
          workspaceDocs.set(uri, prev.text);
          analyzeAndPublish(uri);
        }
        return;
      }
      if (method === 'textDocument/didSave') {
        const uri = params?.textDocument?.uri;
        if (uri) {
          if (typeof params.text === 'string') {
            const prev = docs.get(uri) || { uri, text: params.text, version: 1 };
            prev.text = params.text;
            docs.set(uri, prev);
            workspaceDocs.set(uri, prev.text);
          }
          analyzeAndPublish(uri);
        }
        return;
      }
      if (method === 'textDocument/didClose') {
        if (params?.textDocument?.uri) docs.delete(params.textDocument.uri);
        return;
      }
      if (id == null) return;

      const docUri = params?.textDocument?.uri;
      switch (method) {
        case 'textDocument/completion':
          sendResult(id, completionProvider.handleCompletion(params, getAnalysis(docUri), settings));
          break;
        case 'textDocument/hover':
          sendResult(id, intelligenceProviders.handleHover(params, getAnalysis(docUri), settings));
          break;
        case 'textDocument/signatureHelp':
          sendResult(id, intelligenceProviders.handleSignatureHelp(params, getAnalysis(docUri)));
          break;
        case 'textDocument/definition':
          sendResult(id, intelligenceProviders.handleDefinition(params, getAnalysis(docUri)));
          break;
        case 'textDocument/references':
          sendResult(id, intelligenceProviders.handleReferences(params, getAnalysis(docUri)));
          break;
        case 'textDocument/documentHighlight':
          sendResult(id, intelligenceProviders.handleDocumentHighlight(params, getAnalysis(docUri)));
          break;
        case 'textDocument/documentSymbol': {
          const an = getAnalysis(docUri);
          sendResult(id, an ? an.outlineTree : []);
          break;
        }
        case 'textDocument/rename':
          sendResult(id, intelligenceProviders.handleRename(params, getAnalysis(docUri)));
          break;
        case 'textDocument/foldingRange': {
          const an = getAnalysis(docUri);
          sendResult(
            id,
            an
              ? an.blockRanges
                  .map((r) => ({
                    startLine: textUtils.offsetToPos(an.offsets, r.start).line,
                    endLine: textUtils.offsetToPos(an.offsets, r.end).line,
                  }))
                  .filter((r) => r.endLine > r.startLine)
              : [],
          );
          break;
        }
        case 'textDocument/codeAction':
          sendResult(id, intelligenceProviders.handleCodeAction(params, getAnalysis(docUri)));
          break;
        case 'textDocument/formatting': {
          const doc = docs.get(docUri);
          if (!doc) {
            sendResult(id, []);
            break;
          }
          const formatted = formatter.formatSqlText(doc.text, settings.keywordCase, settings.indentSize);
          if (formatted === doc.text) {
            sendResult(id, []);
            break;
          }
          const offsets = textUtils.buildLineOffsets(doc.text);
          sendResult(id, [{ range: textUtils.makeRange(offsets, 0, doc.text.length), newText: formatted }]);
          break;
        }
        case 'textDocument/inlayHint':
          sendResult(id, intelligenceProviders.handleInlayHints(params, getAnalysis(docUri), settings));
          break;
        default:
          sendResult(id, null);
      }
    } catch (err) {
      if (id != null) sendError(id, -32603, err && err.message ? err.message : String(err));
    }
  });
}
