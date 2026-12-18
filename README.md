# Midnight ERD

> **Deprecated.** Midnight ERD is no longer maintained. Development continues as **Crowfoot — ERD from SQL** at [AzuraLight/crowfoot](https://github.com/AzuraLight/crowfoot).

> Read your SQL schema after dark.

A VS Code extension that turns SQL DDL (`CREATE TABLE` + `FOREIGN KEY`) into an interactive ERD, rendered as dependency-free SVG in a webview.

![Midnight ERD](media/icon.png)

## Features

- **DDL parsing** — `CREATE TABLE`, inline & composite `PRIMARY KEY`, column `COMMENT` (multi-line included), `ALTER TABLE … COMMENT`, and `ALTER TABLE … ADD FOREIGN KEY … REFERENCES …` (composite keys supported).
- **Layered auto-layout** — tables flow left-to-right by FK depth (referenced tables on the left) and are ordered to minimize edge crossings.
- **Crow's-foot notation** — cardinality (one / many / optional) inferred from FK nullability and key shape.
- **Hover highlight** — related tables and edges are emphasized while the rest dim, with an animated *flow* on the active relationship.
- **Search & Focus** — filter by table/column name (matching rows highlighted, `Enter` zooms to matches); click a table to show only its neighbors (`Esc` or background click to exit).
- **Layout persistence** — dragged positions are saved and restored.
- **Export** — PNG, SVG, and a Markdown **data dictionary** (comments become documentation).
- **Per-prefix header colors** — tables grouped by name prefix, each prefix assigned a stable color from a fixed palette.
- **i18n** — English (default) and Korean, following the editor display language.

## Usage

Open a `.sql` file, then run **Midnight ERD: Show Diagram** via:

- the editor title-bar button,
- the Command Palette, or
- right-click on a `.sql` file in the Explorer.

If no `.sql` file is active, the workspace is searched (you pick one when several exist).

Toolbar: search box · **⤢** fit · **↺** reset layout · **PNG** / **SVG** / **MD** export.

## Supported SQL style

dbdiagram.io / MySQL export style — backtick identifiers, with tables and foreign keys split into `ALTER TABLE` statements. Inline column `REFERENCES` and inline `FOREIGN KEY` are also handled.

## Localization (i18n)

UI strings live in two places. To add a language `xx`, drop an `*.xx.json` into each:

| Area | Base (English) | Korean | Covers |
|---|---|---|---|
| Declarative contributions | `package.nls.json` | `package.nls.ko.json` | command titles, marketplace description |
| Runtime + webview | `l10n/bundle.l10n.json` | `l10n/bundle.l10n.ko.json` | warnings, QuickPick, toolbar, stats |

Code calls `vscode.l10n.t('English source')`; webview strings are translated by the extension and injected per locale.

## Development

```bash
npm install
npm run compile      # or: npm run watch
```

Press `F5` to launch an Extension Development Host, open a `.sql` file, and run the command. The webview assets live in `media/` (no bundler — served as-is).

See [PUBLISHING.md](PUBLISHING.md) to package and publish.

## License

[MIT](LICENSE) © AzuraLight
