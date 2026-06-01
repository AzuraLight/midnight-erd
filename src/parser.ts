// SQL DDL → schema model.
// Handles the dbdiagram.io / MySQL export style used in this repo:
//   CREATE TABLE `t` ( `col` type ... PRIMARY KEY, PRIMARY KEY (a, b), ... );
//   ALTER TABLE `t` COMMENT = '...';
//   ALTER TABLE `t` ADD FOREIGN KEY (`a`, `b`) REFERENCES `o` (`c`, `d`);
// Inline column-level REFERENCES and inline FOREIGN KEY are also supported.

export interface Column {
  name: string;
  type: string;
  pk: boolean;
  fk: boolean;
  nullable: boolean;
  comment?: string;
}

export interface Ref {
  fromTable: string;
  fromCols: string[];
  toTable: string;
  toCols: string[];
}

export interface Table {
  name: string;
  comment?: string;
  columns: Column[];
}

export interface Schema {
  tables: Table[];
  refs: Ref[];
}

// Remove `-- ` line comments and /* */ block comments while preserving
// the contents of '...' and `...` quoted strings.
function stripComments(sql: string): string {
  let out = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "'" || c === '`') {
      const quote = c;
      out += c;
      i++;
      while (i < n) {
        out += sql[i];
        // '' / `` escaping
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) {
            out += sql[i + 1];
            i += 2;
            continue;
          }
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === '-' && next === '-') {
      while (i < n && sql[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

// Given an index pointing at '(', return the substring inside the balanced
// parentheses (string- and paren-aware).
function extractBalanced(str: string, openIdx: number): string {
  let depth = 0;
  let i = openIdx;
  const n = str.length;
  let inString: string | null = null;
  let start = openIdx + 1;
  while (i < n) {
    const c = str[i];
    if (inString) {
      if (c === inString) {
        if (str[i + 1] === inString) {
          i += 2;
          continue;
        }
        inString = null;
      }
      i++;
      continue;
    }
    if (c === "'" || c === '`') {
      inString = c;
    } else if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth--;
      if (depth === 0) return str.slice(start, i);
    }
    i++;
  }
  return str.slice(start);
}

// Split a CREATE TABLE body on top-level commas (string- and paren-aware).
function splitTopLevel(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inString: string | null = null;
  let cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (inString) {
      cur += c;
      if (c === inString) {
        if (body[i + 1] === inString) {
          cur += body[i + 1];
          i++;
          continue;
        }
        inString = null;
      }
      continue;
    }
    if (c === "'" || c === '`') {
      inString = c;
      cur += c;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}

function unquote(s: string): string {
  return s.replace(/`/g, '').trim();
}

function colList(s: string): string[] {
  return s
    .split(',')
    .map((c) => unquote(c))
    .filter(Boolean);
}

function matchComment(def: string): string | undefined {
  const m = def.match(/\bCOMMENT\s+'((?:[^']|'')*)'/i);
  return m ? m[1].replace(/''/g, "'").trim() : undefined;
}

function parseTableBody(name: string, body: string, refs: Ref[]): Table {
  const columns: Column[] = [];
  const pkCols = new Set<string>();
  const fkCols = new Set<string>();

  for (const rawPart of splitTopLevel(body)) {
    const part = rawPart.trim();
    if (!part) continue;

    // composite PRIMARY KEY (a, b)
    const pkM = part.match(/^PRIMARY\s+KEY\s*\(([^)]*)\)/i);
    if (pkM) {
      colList(pkM[1]).forEach((c) => pkCols.add(c));
      continue;
    }

    // table-level / inline FOREIGN KEY (a) REFERENCES o (b)
    const fkM = part.match(
      /(?:CONSTRAINT\s+`?\w+`?\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+`?(\w+)`?\s*\(([^)]*)\)/i
    );
    if (fkM && /^(?:CONSTRAINT|FOREIGN)/i.test(part)) {
      const fromCols = colList(fkM[1]);
      fromCols.forEach((c) => fkCols.add(c));
      refs.push({ fromTable: name, fromCols, toTable: fkM[2], toCols: colList(fkM[3]) });
      continue;
    }

    // skip standalone index / unique / key declarations
    if (/^(UNIQUE\s+)?(KEY|INDEX)\b/i.test(part) || /^UNIQUE\b/i.test(part)) continue;
    if (/^(CONSTRAINT|CHECK)\b/i.test(part)) continue;

    // column definition — starts with `name` or bare identifier
    const nameM = part.match(/^`([^`]+)`|^(\w+)/);
    if (!nameM) continue;
    const colName = nameM[1] || nameM[2];
    if (!colName) continue;

    const rest = part.slice(nameM[0].length).trim();
    const typeM = rest.match(/^([A-Za-z]+\s*(?:\([^)]*\))?(?:\s+unsigned)?)/i);
    const type = typeM ? typeM[1].trim() : '';

    const pk = /\bPRIMARY\s+KEY\b/i.test(part);
    if (pk) pkCols.add(colName);

    // inline column REFERENCES
    const inlineRef = part.match(/REFERENCES\s+`?(\w+)`?\s*\(([^)]*)\)/i);
    if (inlineRef) {
      fkCols.add(colName);
      refs.push({
        fromTable: name,
        fromCols: [colName],
        toTable: inlineRef[1],
        toCols: colList(inlineRef[2]),
      });
    }

    columns.push({
      name: colName,
      type,
      pk,
      fk: false,
      nullable: !/\bNOT\s+NULL\b/i.test(part),
      comment: matchComment(part),
    });
  }

  for (const col of columns) {
    if (pkCols.has(col.name)) {
      col.pk = true;
      col.nullable = false; // primary-key columns are NOT NULL by definition
    }
    if (fkCols.has(col.name)) col.fk = true;
  }

  return { name, columns };
}

export function parseSql(sql: string): Schema {
  const clean = stripComments(sql);
  const tables: Table[] = [];
  const refs: Ref[] = [];
  const byName = new Map<string, Table>();

  const createRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?`?(\w+)`?\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = createRe.exec(clean))) {
    const openIdx = m.index + m[0].length - 1; // points at '('
    const body = extractBalanced(clean, openIdx);
    const table = parseTableBody(m[1], body, refs);
    tables.push(table);
    byName.set(table.name, table);
  }

  // ALTER TABLE `t` COMMENT = '...'
  const commentRe = /ALTER\s+TABLE\s+`?(\w+)`?\s+COMMENT\s*=\s*'((?:[^']|'')*)'/gi;
  while ((m = commentRe.exec(clean))) {
    const t = byName.get(m[1]);
    if (t) t.comment = m[2].replace(/''/g, "'").trim();
  }

  // ALTER TABLE `t` ADD FOREIGN KEY (...) REFERENCES `o` (...)
  const alterFkRe =
    /ALTER\s+TABLE\s+`?(\w+)`?\s+ADD\s+(?:CONSTRAINT\s+`?\w+`?\s+)?FOREIGN\s+KEY\s*\(([^)]*)\)\s*REFERENCES\s+`?(\w+)`?\s*\(([^)]*)\)/gi;
  while ((m = alterFkRe.exec(clean))) {
    const fromTable = m[1];
    const fromCols = colList(m[2]);
    refs.push({ fromTable, fromCols, toTable: m[3], toCols: colList(m[4]) });
    const t = byName.get(fromTable);
    if (t) {
      const set = new Set(fromCols);
      t.columns.forEach((c) => {
        if (set.has(c.name)) c.fk = true;
      });
    }
  }

  return { tables, refs };
}
