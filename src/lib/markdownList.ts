export type ListAction = "bullet" | "numbered" | "subitem" | "outdent";

export interface ListEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

const BULLET_RE = /^(\s*)([-*+])(\s+)(.*)$/;
const NUMBERED_RE = /^(\s*)(\d+)([.)])(\s+)(.*)$/;

function lineStartFor(value: string, position: number): number {
  if (position <= 0) {
    return 0;
  }
  return value.lastIndexOf("\n", position - 1) + 1;
}

function lineBounds(value: string, start: number, end: number): { from: number; to: number } {
  const from = lineStartFor(value, start);
  const effectiveEnd = end > start && value[end - 1] === "\n" ? end - 1 : end;
  const nextBreak = value.indexOf("\n", effectiveEnd);
  return { from, to: nextBreak === -1 ? value.length : nextBreak };
}

function mapColumn(oldLine: string, newLine: string, column: number): number {
  const oldLength = oldLine.length;
  const newLength = newLine.length;
  const clamped = Math.max(0, Math.min(column, oldLength));
  let prefix = 0;
  const maxPrefix = Math.min(oldLength, newLength);
  while (prefix < maxPrefix && oldLine[prefix] === newLine[prefix]) {
    prefix += 1;
  }
  if (clamped <= prefix) {
    return clamped;
  }
  let suffix = 0;
  const maxSuffix = Math.min(oldLength - prefix, newLength - prefix);
  while (
    suffix < maxSuffix &&
    oldLine[oldLength - 1 - suffix] === newLine[newLength - 1 - suffix]
  ) {
    suffix += 1;
  }
  if (clamped >= oldLength - suffix) {
    return clamped + (newLength - oldLength);
  }
  return prefix + Math.min(clamped - prefix, Math.max(0, newLength - suffix - prefix));
}

function removeMarker(line: string): string | null {
  const bullet = line.match(BULLET_RE);
  if (bullet) {
    return `${bullet[1]}${bullet[4]}`;
  }
  const numbered = line.match(NUMBERED_RE);
  if (numbered) {
    return `${numbered[1]}${numbered[5]}`;
  }
  return null;
}

function applyToLines(
  value: string,
  start: number,
  end: number,
  transform: (lines: string[]) => string[],
): ListEdit {
  const { from, to } = lineBounds(value, start, end);
  const block = value.slice(from, to);
  const lines = block.split("\n");
  const nextLines = transform(lines);
  const nextBlock = nextLines.join("\n");
  const nextValue = value.slice(0, from) + nextBlock + value.slice(to);

  const oldStarts: number[] = [];
  let oldOffset = 0;
  for (const line of lines) {
    oldStarts.push(oldOffset);
    oldOffset += line.length + 1;
  }
  const newStarts: number[] = [];
  let newOffset = 0;
  for (const line of nextLines) {
    newStarts.push(newOffset);
    newOffset += line.length + 1;
  }

  const mapOffset = (position: number): number => {
    const relative = Math.max(0, Math.min(position - from, block.length));
    let index = 0;
    for (let candidate = 0; candidate < lines.length; candidate += 1) {
      if (relative <= oldStarts[candidate] + lines[candidate].length) {
        index = candidate;
        break;
      }
      index = candidate;
    }
    const column = relative - oldStarts[index];
    const mappedColumn = mapColumn(lines[index], nextLines[index], column);
    return from + newStarts[index] + Math.min(mappedColumn, nextLines[index].length);
  };

  return {
    value: nextValue,
    selectionStart: mapOffset(start),
    selectionEnd: mapOffset(end),
  };
}

export function applyListAction(
  value: string,
  start: number,
  end: number,
  action: ListAction,
): ListEdit {
  return applyToLines(value, start, end, (lines) => {
    const nonEmpty = lines.filter((line) => line.trim().length > 0);

    if (action === "outdent") {
      return lines.map((line) => {
        if (line.startsWith("\t")) {
          return line.slice(1);
        }
        return line.replace(/^ {1,2}/, "");
      });
    }

    if (action === "subitem") {
      if (lines.length === 1 && lines[0].trim().length === 0) {
        return ["  - "];
      }
      return lines.map((line) => {
        if (line.trim().length === 0) {
          return line;
        }
        if (BULLET_RE.test(line) || NUMBERED_RE.test(line)) {
          return `  ${line}`;
        }
        return line.replace(/^(\s*)(.*)$/, "$1  - $2");
      });
    }

    if (action === "bullet") {
      const allBullets = nonEmpty.length > 0 && nonEmpty.every((line) => BULLET_RE.test(line));
      if (allBullets) {
        return lines.map((line) => removeMarker(line) ?? line);
      }
      if (lines.length === 1 && lines[0].trim().length === 0) {
        return ["- "];
      }
      return lines.map((line) => {
        if (line.trim().length === 0) {
          return line;
        }
        if (BULLET_RE.test(line)) {
          return line;
        }
        const numbered = line.match(NUMBERED_RE);
        if (numbered) {
          return `${numbered[1]}- ${numbered[5]}`;
        }
        return line.replace(/^(\s*)(.*)$/, "$1- $2");
      });
    }

    const allNumbered = nonEmpty.length > 0 && nonEmpty.every((line) => NUMBERED_RE.test(line));
    if (allNumbered) {
      return lines.map((line) => removeMarker(line) ?? line);
    }
    if (lines.length === 1 && lines[0].trim().length === 0) {
      return ["1. "];
    }
    let counter = 0;
    return lines.map((line) => {
      if (line.trim().length === 0) {
        return line;
      }
      counter += 1;
      const marker = `${counter}. `;
      const bullet = line.match(BULLET_RE);
      if (bullet) {
        return `${bullet[1]}${marker}${bullet[4]}`;
      }
      const numbered = line.match(NUMBERED_RE);
      if (numbered) {
        return `${numbered[1]}${marker}${numbered[5]}`;
      }
      return line.replace(/^(\s*)(.*)$/, (_match, indent: string, rest: string) => {
        return `${indent}${marker}${rest}`;
      });
    });
  });
}

export function continueListOnEnter(
  value: string,
  caret: number,
): { value: string; caret: number } | null {
  const lineStart = lineStartFor(value, caret);
  const lineEndBreak = value.indexOf("\n", caret);
  const lineEnd = lineEndBreak === -1 ? value.length : lineEndBreak;
  if (caret < lineEnd) {
    return null;
  }
  const beforeCaret = value.slice(lineStart, caret);
  const bullet = beforeCaret.match(/^(\s*)([-*+])(\s+)(.*)$/);
  const numbered = bullet ? null : beforeCaret.match(/^(\s*)(\d+)([.)])(\s+)(.*)$/);
  if (!bullet && !numbered) {
    return null;
  }
  const indent = bullet ? bullet[1] : numbered![1];
  const content = bullet ? bullet[4] : numbered![5];
  if (content.trim().length === 0) {
    const nextValue = value.slice(0, lineStart) + indent + value.slice(lineEnd);
    return {
      value: nextValue,
      caret: lineStart + indent.length,
    };
  }
  const marker = bullet
    ? `${bullet[2]} `
    : `${Number.parseInt(numbered![2], 10) + 1}${numbered![3]} `;
  const insertion = `\n${indent}${marker}`;
  return {
    value: value.slice(0, caret) + insertion + value.slice(caret),
    caret: caret + insertion.length,
  };
}
