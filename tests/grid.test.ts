import { describe, expect, it } from "vitest";
import { addColumn, cellValue, typedCell, isRecords, looksTabular, moveColumn, numericColumn, parseTsv, pasteAt, recordsFromMatrix, removeColumn, renameColumn, toTsv } from "../src/core/grid";

describe("cells", () => {
  it("types numbers, keeps codes and words as text", () => {
    expect(cellValue("6.0")).toBe(6);
    expect(cellValue("1,250.5")).toBe(1250.5);
    expect(cellValue("-3e2")).toBe(-300);
    expect(cellValue("007")).toBe("007");
    expect(cellValue("W310x39")).toBe("W310x39");
    expect(cellValue("Yes")).toBe("Yes");
    expect(cellValue(" ")).toBe("");
  });
  it("keeps a text column text when a number is typed", () => {
    expect(typedCell(["B1", "B2"], "12")).toBe("12");
    expect(typedCell([4], "12")).toBe(12);
    expect(typedCell([4], "n/a")).toBe("n/a");
    // Decided by the column, not by the cell's text midway through typing.
    expect(typedCell([4, ""], "-5")).toBe(-5);
    expect(typedCell([], ".5")).toBe(0.5);
    expect(typedCell([4], "1,250")).toBe(1250);
    // Numbers stored as text by mistake don't make a column of words.
    expect(typedCell(["12", "15"], "7")).toBe(7);
  });
});

describe("TSV from spreadsheets", () => {
  it("splits rows and cells, ignoring the trailing newline", () => {
    expect(parseTsv("a\tb\r\n1\t2\r\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("reads quoted cells with tabs, newlines and doubled quotes", () => {
    expect(parseTsv('mark\tnote\nB1\t"two\nlines"\nB2\t"say ""hi"""\n')).toEqual([["mark", "note"], ["B1", "two\nlines"], ["B2", 'say "hi"']]);
  });
  it("keeps a stray quote literal", () => {
    expect(parseTsv('6" pipe\tok')).toEqual([['6" pipe', "ok"]]);
  });
  it("tells cells from prose", () => {
    expect(looksTabular("a\tb\n1\t2")).toBe(true);
    expect(looksTabular("just a sentence")).toBe(false);
    expect(looksTabular("a\tb\nragged")).toBe(false);
  });
  it("round-trips through toTsv", () => {
    const rows = [{ mark: "B1", note: 'a "q"\tb' }, { mark: "B2", note: "x" }];
    expect(recordsFromMatrix(parseTsv(toTsv(rows)))).toEqual(rows);
  });
});

describe("records", () => {
  const rows = [{ mark: "B1", length: 6 }, { mark: "B2", length: 4.5 }];
  it("makes records from a header row, naming blank and repeated headers", () => {
    expect(recordsFromMatrix([["mark", "", "mark"], ["B1", "x", "y"]])).toEqual([{ mark: "B1", col2: "x", mark_2: "y" }]);
  });
  it("knows records", () => {
    expect(isRecords(rows)).toBe(true);
    expect(isRecords([{ a: 1 }, { b: 1 }])).toBe(false);
    expect(isRecords([{ a: [1] }])).toBe(false);
  });
  it("pastes a block at a cell, growing rows and columns", () => {
    expect(pasteAt(rows, 1, 1, [["5", "ok"], ["3", "new"]])).toEqual([
      { mark: "B1", length: 6, col3: "" },
      { mark: "B2", length: 5, col3: "ok" },
      { mark: "", length: 3, col3: "new" },
    ]);
  });
  it("renames, adds, removes and moves columns in order", () => {
    expect(renameColumn(rows, "length", "length_m")).toEqual([{ mark: "B1", length_m: 6 }, { mark: "B2", length_m: 4.5 }]);
    expect(Object.keys(addColumn(rows, undefined, 1)[0])).toEqual(["mark", "col3", "length"]);
    expect(Object.keys(addColumn(addColumn(rows), undefined)[0])).toEqual(["mark", "length", "col3", "col4"]);
    expect(removeColumn(rows, "mark")).toEqual([{ length: 6 }, { length: 4.5 }]);
    expect(Object.keys(moveColumn(rows, "length", -1)[0])).toEqual(["length", "mark"]);
    expect(numericColumn(rows, "length")).toBe(true);
    expect(numericColumn(rows, "mark")).toBe(false);
  });
});
