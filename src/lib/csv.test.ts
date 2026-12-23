import { describe, expect, it } from "vitest";

import { parseCsv, sniffDelimiter } from "./csv";

describe("sniffDelimiter", () => {
  it("detects comma, semicolon, tab, and pipe delimiters", () => {
    expect(sniffDelimiter("name,role\nAda,dev\nGrace,sre\n")).toBe(",");
    expect(sniffDelimiter("name;note\nAda;x,y\nGrace;semi\n")).toBe(";");
    expect(sniffDelimiter("name\tteam\nAda\tcore\nGrace\ttools\n")).toBe("\t");
    expect(sniffDelimiter("name|city\nAda|London\nGrace|Paris\n")).toBe("|");
  });

  it("ignores delimiters that appear inside quoted or unrelated cells", () => {
    const semicolonCsv = 'name;note\nAda;x,y,z\nGrace;"semi;colon"\n';
    expect(sniffDelimiter(semicolonCsv)).toBe(";");
    expect(parseCsv(semicolonCsv).rows).toEqual([
      ["name", "note"],
      ["Ada", "x,y,z"],
      ["Grace", "semi;colon"],
    ]);
  });

  it("strips a leading UTF-8 BOM before sniffing", () => {
    expect(sniffDelimiter("\uFEFFname;value\nAda;1\nGrace;2\n")).toBe(";");
  });

  it("falls back to a comma for empty or single-column input", () => {
    expect(sniffDelimiter("")).toBe(",");
    expect(sniffDelimiter("single column\nanother row\n")).toBe(",");
  });
});

describe("parseCsv", () => {
  it("parses BOM, CRLF, quoted fields, escaped quotes, and embedded newlines", () => {
    const csv = '\uFEFFid,note\r\n1,"said ""hi"", ok"\r\n2,"line one\nline two"\r\n3,plain\r\n';
    expect(parseCsv(csv)).toEqual({
      rows: [
        ["id", "note"],
        ["1", 'said "hi", ok'],
        ["2", "line one\nline two"],
        ["3", "plain"],
      ],
      truncated: false,
    });
  });

  it("keeps final rows without a trailing newline", () => {
    expect(parseCsv("a|b\n1|2")).toEqual({
      rows: [
        ["a", "b"],
        ["1", "2"],
      ],
      truncated: false,
    });
  });

  it("marks output as truncated when the row cap is reached", () => {
    expect(parseCsv("a,b\n1,2\n3,4", 2)).toEqual({
      rows: [
        ["a", "b"],
        ["1", "2"],
      ],
      truncated: true,
    });
    expect(parseCsv("a,b\n1,2\n", 2)).toEqual({
      rows: [
        ["a", "b"],
        ["1", "2"],
      ],
      truncated: false,
    });
    expect(parseCsv("a,b\n1,2", 2)).toEqual({
      rows: [
        ["a", "b"],
        ["1", "2"],
      ],
      truncated: false,
    });
    expect(parseCsv("a,b\n1,2\n3,4\n", 1)).toEqual({
      rows: [["a", "b"]],
      truncated: true,
    });
  });

  it("preserves empty cells and blank rows", () => {
    expect(parseCsv("a,b,\n,2,\n")).toEqual({
      rows: [
        ["a", "b", ""],
        ["", "2", ""],
      ],
      truncated: false,
    });
  });
});
