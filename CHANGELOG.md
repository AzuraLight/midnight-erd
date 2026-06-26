# Changelog

All notable changes to **Midnight ERD** are documented here.

## [0.2.0]

### Added

- **Layered auto-layout** — tables are placed in columns by FK depth (referenced tables to the left) and ordered within each column by neighbor barycenter, sharply reducing edge crossings versus the previous grid.
- **Search** now highlights the matching column rows, shows a live match count (`N / M matched`), and zooms the view to the matches on `Enter`.

### Changed

- **Per-prefix header colors** are derived from a stable hash into a fixed palette, so any schema's prefixes get distinct colors (previously a small hardcoded prefix→color map).

### Fixed

- Crow's-foot markers now sit flush with their table — the relationship line joins the foot's apex instead of cutting through it.
- Command palette entry no longer shows a duplicated "Midnight ERD:" prefix.
- `Fit` no longer produces a degenerate zoom for single-table or not-yet-laid-out schemas (guarded divisors).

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
