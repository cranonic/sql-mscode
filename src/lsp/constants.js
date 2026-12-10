// SQL dialect keywords, types, statement starters, and built-in function metadata.

export function createSqlConstants() {
  'use strict';

  const SQL_KEYWORDS = new Set([
    'SELECT', 'DISTINCT', 'FROM', 'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER', 'NATURAL',
    'ON', 'USING', 'GROUP', 'BY', 'HAVING', 'ORDER', 'ASC', 'DESC', 'NULLS', 'FIRST', 'LAST', 'LIMIT', 'OFFSET',
    'FETCH', 'NEXT', 'ONLY', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE', 'MERGE', 'REPLACE', 'UPSERT',
    'RETURNING', 'CONFLICT', 'DO', 'NOTHING', 'EXCLUDED', 'CREATE', 'ALTER', 'DROP', 'TRUNCATE', 'TABLE', 'VIEW',
    'MATERIALIZED', 'INDEX', 'TRIGGER', 'FUNCTION', 'PROCEDURE', 'SCHEMA', 'DATABASE', 'IF', 'NOT', 'EXISTS',
    'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'UNIQUE', 'CHECK', 'DEFAULT', 'CONSTRAINT', 'CASCADE', 'RESTRICT',
    'ADD', 'COLUMN', 'RENAME', 'TO', 'WITH', 'RECURSIVE', 'AS', 'UNION', 'ALL', 'INTERSECT', 'EXCEPT', 'CASE',
    'WHEN', 'THEN', 'ELSE', 'END', 'AND', 'OR', 'IN', 'IS', 'NULL', 'TRUE', 'FALSE', 'LIKE', 'ILIKE', 'SIMILAR',
    'BETWEEN', 'OVER', 'PARTITION', 'ROWS', 'RANGE', 'FILTER', 'WITHIN', 'BEGIN', 'START', 'COMMIT', 'ROLLBACK',
    'TRANSACTION', 'SAVEPOINT', 'RELEASE', 'EXPLAIN', 'ANALYZE', 'QUERY', 'PLAN', 'PRAGMA', 'AUTOINCREMENT',
    'AUTO_INCREMENT', 'SERIAL', 'BIGSERIAL', 'SMALLSERIAL', 'IDENTITY', 'GENERATED', 'ALWAYS', 'STORED',
    'VIRTUAL', 'STRICT', 'WITHOUT', 'ROWID', 'ENGINE', 'SHOW', 'TABLES', 'DATABASES', 'DESCRIBE', 'USE',
    'VACUUM', 'REINDEX', 'ATTACH', 'DETACH', 'TEMP', 'TEMPORARY', 'CONCURRENTLY', 'GRANT', 'REVOKE', 'COMMENT',
    'CALL', 'COPY', 'PREPARE', 'EXECUTE', 'DEALLOCATE', 'DECLARE', 'CLOSE', 'LOCK', 'UNLOCK',
  ]);

  const STATEMENT_STARTERS = new Set([
    'SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'REPLACE', 'UPSERT', 'CREATE', 'ALTER', 'DROP',
    'TRUNCATE', 'BEGIN', 'START', 'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'RELEASE', 'EXPLAIN', 'ANALYZE', 'PRAGMA',
    'SHOW', 'DESCRIBE', 'DESC', 'USE', 'SET', 'GRANT', 'REVOKE', 'VACUUM', 'REINDEX', 'ATTACH', 'DETACH',
    'CALL', 'DO', 'VALUES', 'COMMENT', 'LOCK', 'UNLOCK', 'COPY', 'REFRESH', 'DECLARE', 'FETCH', 'CLOSE',
    'PREPARE', 'EXECUTE', 'DEALLOCATE', 'CASE',
  ]);

  const CLAUSE_KEYWORDS = new Set([
    'FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'FETCH', 'UNION', 'INTERSECT', 'EXCEPT',
    'RETURNING', 'SET', 'VALUES', 'INTO', 'ON', 'USING', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS',
  ]);

  const TABLE_CTX_KW = new Set([
    'FROM', 'JOIN', 'INTO', 'TABLE', 'VIEW', 'EXISTS', 'UPDATE', 'TRUNCATE', 'REFERENCES', 'DROP', 'ALTER', 'CREATE',
  ]);

  const FORMAT_CLAUSE_BREAKS = new Set([
    'SELECT', 'FROM', 'WHERE', 'GROUP', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET',
    'UNION', 'VALUES', 'SET', 'RETURNING', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'JOIN',
  ]);

  const SQL_TYPES = [
    'INTEGER', 'INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'NUMERIC', 'REAL', 'DOUBLE', 'FLOAT',
    'BOOLEAN', 'BOOL', 'VARCHAR', 'CHAR', 'TEXT', 'DATE', 'TIME', 'DATETIME', 'TIMESTAMP', 'TIMESTAMPTZ',
    'INTERVAL', 'UUID', 'JSON', 'JSONB', 'BYTEA', 'BLOB', 'SERIAL', 'BIGSERIAL', 'SMALLSERIAL', 'INET',
  ];

  const SQL_FUNCTIONS = {
    COUNT: { sig: 'COUNT(expression | *) -> BIGINT', params: ['expression'], doc: 'Counts the number of non-null rows matched.' },
    SUM: { sig: 'SUM(expression) -> NUMERIC', params: ['expression'], doc: 'Computes the sum of non-null numeric values.' },
    AVG: { sig: 'AVG(expression) -> NUMERIC', params: ['expression'], doc: 'Computes the arithmetic mean of non-null numeric values.' },
    MIN: { sig: 'MIN(expression) -> T', params: ['expression'], doc: 'Returns the minimum value across rows.' },
    MAX: { sig: 'MAX(expression) -> T', params: ['expression'], doc: 'Returns the maximum value across rows.' },
    COALESCE: { sig: 'COALESCE(value1, value2, ...)', params: ['value1', 'value2', '...more'], doc: 'Returns the first non-null argument.' },
    NULLIF: { sig: 'NULLIF(expr1, expr2)', params: ['expr1', 'expr2'], doc: 'Returns NULL if expr1 equals expr2, otherwise returns expr1.' },
    CAST: { sig: 'CAST(expression AS data_type)', params: ['expression AS data_type'], doc: 'Converts an expression to the target SQL type.' },
    LOWER: { sig: 'LOWER(text) -> TEXT', params: ['text'], doc: 'Converts text to lower case.' },
    UPPER: { sig: 'UPPER(text) -> TEXT', params: ['text'], doc: 'Converts text to upper case.' },
    LENGTH: { sig: 'LENGTH(text) -> INTEGER', params: ['text'], doc: 'Returns the number of characters or bytes in text.' },
    TRIM: { sig: 'TRIM([chars FROM] text) -> TEXT', params: ['text'], doc: 'Removes leading/trailing whitespace or specified characters.' },
    SUBSTRING: { sig: 'SUBSTRING(text, start, length) -> TEXT', params: ['text', 'start', 'length'], doc: 'Extracts a substring starting at a 1-based position.' },
    CONCAT: { sig: 'CONCAT(val1, val2, ...) -> TEXT', params: ['val1', 'val2'], doc: 'Concatenates values into a single string.' },
    REPLACE: { sig: 'REPLACE(text, from, to) -> TEXT', params: ['text', 'from', 'to'], doc: 'Replaces all occurrences of a substring.' },
    ROUND: { sig: 'ROUND(number, digits) -> NUMERIC', params: ['number', 'digits'], doc: 'Rounds a numeric value to the specified decimal places.' },
    ABS: { sig: 'ABS(number) -> NUMERIC', params: ['number'], doc: 'Returns the absolute value of a number.' },
    NOW: { sig: 'NOW() -> TIMESTAMP', params: [], doc: 'Returns the current date and time with time zone.' },
    DATE_TRUNC: { sig: "DATE_TRUNC('unit', timestamp) -> TIMESTAMP", params: ['unit', 'timestamp'], doc: 'Truncates a date/timestamp to the specified precision (PostgreSQL).' },
    EXTRACT: { sig: 'EXTRACT(field FROM source) -> NUMERIC', params: ['field FROM source'], doc: 'Extracts a date/time field such as YEAR, MONTH, or DAY.' },
    ROW_NUMBER: { sig: 'ROW_NUMBER() OVER (PARTITION BY ... ORDER BY ...)', params: [], doc: 'Assigns a sequential integer to each row in a window partition.' },
    RANK: { sig: 'RANK() OVER (PARTITION BY ... ORDER BY ...)', params: [], doc: 'Computes the rank with gaps for ties in an ordered partition.' },
    DENSE_RANK: { sig: 'DENSE_RANK() OVER (PARTITION BY ... ORDER BY ...)', params: [], doc: 'Computes the rank without gaps for ties in an ordered partition.' },
    LAG: { sig: 'LAG(expression, offset, default) OVER (...)', params: ['expression', 'offset', 'default'], doc: 'Accesses a row prior to the current row in the window partition.' },
    LEAD: { sig: 'LEAD(expression, offset, default) OVER (...)', params: ['expression', 'offset', 'default'], doc: 'Accesses a row following the current row in the window partition.' },
    STRING_AGG: { sig: 'STRING_AGG(expression, delimiter) -> TEXT', params: ['expression', 'delimiter'], doc: 'Concatenates non-null input values into a string separated by delimiter.' },
    JSON_BUILD_OBJECT: { sig: 'JSON_BUILD_OBJECT(key1, val1, ...) -> JSON', params: ['key1', 'val1'], doc: 'Builds a JSON object from alternating key/value pairs (PostgreSQL).' },
    JSON_EXTRACT: { sig: 'JSON_EXTRACT(json_doc, path)', params: ['json_doc', 'path'], doc: 'Extracts data from a JSON document using a path expression (MySQL/SQLite).' },
    IFNULL: { sig: 'IFNULL(expr1, expr2)', params: ['expr1', 'expr2'], doc: 'Returns expr1 if not null, otherwise expr2 (MySQL/SQLite).' },
  };

  return {
    SQL_KEYWORDS,
    STATEMENT_STARTERS,
    CLAUSE_KEYWORDS,
    TABLE_CTX_KW,
    FORMAT_CLAUSE_BREAKS,
    SQL_TYPES,
    SQL_FUNCTIONS,
  };
}
