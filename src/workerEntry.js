// SQL LSP Worker Entrypoint: composes modular LSP subsystems into both
// a Web Worker self-contained script (`SQL_WORKER_CODE`) and callable `sqlLspWorkerMain`.

import { createSqlConstants } from './lsp/constants.js';
import { createSqlTextUtils } from './lsp/textUtils.js';
import { createSqlTokenizer } from './lsp/tokenizer.js';
import { createSqlSchema } from './lsp/schema.js';
import { createSqlAnalyzer } from './lsp/analyzer.js';
import { createSqlFormatter } from './lsp/formatter.js';
import { createCompletionProvider } from './lsp/providers/completionProvider.js';
import { createIntelligenceProviders } from './lsp/providers/intelligenceProviders.js';
import { sqlServerBootstrap } from './lsp/serverEngine.js';

export function assembleSqlEngineSource() {
  return [
    '(function(hostBridge) {',
    '  "use strict";',
    `  const _createConstants = ${createSqlConstants.toString()};`,
    `  const _createTextUtils = ${createSqlTextUtils.toString()};`,
    `  const _createTokenizer = ${createSqlTokenizer.toString()};`,
    `  const _createSchema = ${createSqlSchema.toString()};`,
    `  const _createAnalyzer = ${createSqlAnalyzer.toString()};`,
    `  const _createFormatter = ${createSqlFormatter.toString()};`,
    `  const _createCompletion = ${createCompletionProvider.toString()};`,
    `  const _createIntelligence = ${createIntelligenceProviders.toString()};`,
    `  const _bootstrap = ${sqlServerBootstrap.toString()};`,
    '  const constants = _createConstants();',
    '  const textUtils = _createTextUtils(constants);',
    '  const tokenizer = _createTokenizer(constants);',
    '  const schema = _createSchema({ textUtils, tokenizer });',
    '  const analyzer = _createAnalyzer({ constants, textUtils, tokenizer, schema });',
    '  const formatter = _createFormatter({ constants, tokenizer });',
    '  const completionProvider = _createCompletion({ constants, textUtils });',
    '  const intelligenceProviders = _createIntelligence({ constants, textUtils });',
    '  return _bootstrap(hostBridge, {',
    '    textUtils,',
    '    analyzer,',
    '    formatter,',
    '    completionProvider,',
    '    intelligenceProviders,',
    '  });',
    '})',
  ].join('\n');
}

export function sqlLspWorkerMain(hostBridge) {
  const constants = createSqlConstants();
  const textUtils = createSqlTextUtils(constants);
  const tokenizer = createSqlTokenizer(constants);
  const schema = createSqlSchema({ textUtils, tokenizer });
  const analyzer = createSqlAnalyzer({ constants, textUtils, tokenizer, schema });
  const formatter = createSqlFormatter({ constants, tokenizer });
  const completionProvider = createCompletionProvider({ constants, textUtils });
  const intelligenceProviders = createIntelligenceProviders({ constants, textUtils });

  return sqlServerBootstrap(hostBridge, {
    textUtils,
    analyzer,
    formatter,
    completionProvider,
    intelligenceProviders,
  });
}

export function formatSqlDocument(text, keywordCase = 'upper', indentSize = 2) {
  const constants = createSqlConstants();
  const tokenizer = createSqlTokenizer(constants);
  const { formatSqlText } = createSqlFormatter({ constants, tokenizer });
  return formatSqlText(text, keywordCase, indentSize);
}

export const SQL_WORKER_CODE = `${assembleSqlEngineSource()}();`;
