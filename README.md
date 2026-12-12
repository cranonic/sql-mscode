# SQL Language Server for Mono Studio

Dialect-aware SQL language server (PostgreSQL, MySQL, SQLite, ANSI) with multi-file DDL schema indexing.

## Features  

- Multi-file `CREATE TABLE`, `ALTER TABLE`, `CREATE VIEW`, and `WITH` CTE schema inference
- Schema-aware qualified (`alias.column`) and unqualified column completions
- Safety and schema diagnostics (missing `WHERE` on `UPDATE`/`DELETE`, `SELECT *`, unknown columns, unclosed strings/parens)
- Function signature help (`COUNT`, `COALESCE`, `DATE_TRUNC`, `ROW_NUMBER`, etc.) and rich hover docs
- Quick fixes (uppercase SQL keywords, expand `SELECT *` from table schema, add `WHERE` clause)
- Go to definition, Find references, Outline symbols, Rename, Folding, Inlay column type hints, Formatting
- Status bar `{SQL}` controls and dialect switcher