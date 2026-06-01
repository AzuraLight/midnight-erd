# Changelog

All notable changes to **Midnight ERD** are documented here.

## [0.1.0]

Initial release.

- Parse MySQL-style DDL (`CREATE TABLE`, inline/composite `PRIMARY KEY`, column `COMMENT` incl. multi-line) into a schema model.
- `ALTER TABLE … COMMENT` → table comments; `ALTER TABLE … ADD FOREIGN KEY … REFERENCES …` → relationships (composite keys supported).
- ERD rendered as dependency-free SVG in a webview.
- **Crow's-foot notation** with cardinality inferred from FK nullability and key shape (one / many / optional).
- **Hover highlight** (related tables/edges emphasized, the rest dimmed) and animated **flow** on the active relationship.
- **Search** by table or column name; **Focus** a table to show only its neighbors (click to toggle, `Esc` / background click to exit).
- **Layout persistence** — dragged table positions are stored and restored.
- **Export** to PNG, SVG, and a Markdown **data dictionary** (table/column comments).
- **i18n** — English (default) and Korean, following the editor display language.
- Primary-key columns are reported as `NOT NULL` even when the DDL omits it.
