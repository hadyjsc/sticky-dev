export interface CsvData {
  rows: string[][];
  truncated: boolean;
}

const DELIMITER_CANDIDATES = [",", ";", "\t", "|"] as const;
const SNIFF_ROW_LIMIT = 8;

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function parseRows(source: string, delimiter: string, maxRows: number): CsvData {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let truncated = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true;
    } else if (char === delimiter) {
      row.push(field);
      field = "";
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && source[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      if (rows.length >= maxRows) {
        truncated = index < source.length - 1;
        break;
      }
    } else {
      field += char;
    }
  }

  if (!truncated && (field.length > 0 || row.length > 0)) {
    if (rows.length < maxRows) {
      row.push(field);
      rows.push(row);
    } else {
      truncated = true;
    }
  }

  return { rows, truncated };
}

function scoreDelimiter(
  source: string,
  delimiter: string,
): { consistency: number; columns: number } | null {
  const { rows } = parseRows(source, delimiter, SNIFF_ROW_LIMIT);
  const nonEmpty = rows.filter((row) => row.some((cell) => cell.trim().length > 0));
  if (nonEmpty.length === 0) {
    return null;
  }
  const counts = new Map<number, number>();
  for (const row of nonEmpty) {
    counts.set(row.length, (counts.get(row.length) ?? 0) + 1);
  }
  let columns = 0;
  let best = 0;
  for (const [count, frequency] of counts) {
    if (frequency > best || (frequency === best && count > columns)) {
      best = frequency;
      columns = count;
    }
  }
  if (columns <= 1) {
    return null;
  }
  return { consistency: best / nonEmpty.length, columns };
}

export function sniffDelimiter(text: string): string {
  const source = stripBom(text);
  let best: { delimiter: string; consistency: number; columns: number } | null = null;
  for (const delimiter of DELIMITER_CANDIDATES) {
    const score = scoreDelimiter(source, delimiter);
    if (!score) {
      continue;
    }
    if (
      !best ||
      score.consistency > best.consistency ||
      (score.consistency === best.consistency && score.columns > best.columns)
    ) {
      best = { delimiter, ...score };
    }
  }
  return best?.delimiter ?? ",";
}

export function parseCsv(text: string, maxRows = 2000): CsvData {
  const source = stripBom(text);
  return parseRows(source, sniffDelimiter(source), maxRows);
}
