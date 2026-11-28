// These check the indentation the editor gives a new or retyped line, and
// what folds. The `|` in each snippet marks the cursor.

import { expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, foldable, getIndentation, indentUnit } from "@codemirror/language";
import { nim } from "../src/index";

function stateFor(doc: string) {
  let state = EditorState.create({ doc, extensions: [nim(), indentUnit.of("  ")] });
  // EditorState.create only parses for a short time. Finish the parse, then
  // update the state so that syntaxTree() returns the finished tree.
  ensureSyntaxTree(state, doc.length, 5000);
  return state.update({}).state;
}

function indentAt(code: string) {
  const pos = code.indexOf("|");
  const doc = code.slice(0, pos) + code.slice(pos + 1);
  return getIndentation(stateFor(doc), pos);
}

test("a line after a block header is indented", () => {
  expect(indentAt("proc f() =\n|")).toBe(2);
  expect(indentAt("if a:\n|")).toBe(2);
  expect(indentAt("for i in 0..3: # count\n|")).toBe(2);
  expect(indentAt("type\n|")).toBe(2);
  expect(indentAt("type\n  Foo = object\n|")).toBe(4);
  expect(indentAt("type\n  Color = enum\n|")).toBe(4);
});

test("a line inside a block keeps the block's indentation", () => {
  expect(indentAt("proc f() =\n  let x = 1\n|")).toBe(2);
  expect(indentAt("let x = 1\n|")).toBe(0);
  expect(indentAt("if a == b:\n  c\n\n|")).toBe(2);
});

test("a branch keyword lines up with the statement it belongs to", () => {
  expect(indentAt("if a:\n  b\n|else:")).toBe(0);
  expect(indentAt("if a:\n  if b:\n    c\n|else:")).toBe(2);
  expect(indentAt("case x\nof 1:\n  a\n|of 2:")).toBe(0);
  expect(indentAt("try:\n  a\n|except:")).toBe(0);
});

test("a line inside brackets follows the bracket", () => {
  expect(indentAt("let x = foo(1,\n|")).toBeGreaterThan(0);
  expect(indentAt("const names = [\n|")).toBe(2);
});

test("blocks fold from the end of their header line", () => {
  const doc = "proc f() =\n  let x = 1\n  echo x\necho 2\n";
  const state = stateFor(doc);
  const line = state.doc.line(1);
  expect(foldable(state, line.from, line.to)).toEqual({ from: line.to, to: state.doc.line(3).to });
});

test("object and enum bodies fold", () => {
  const doc = "type\n  P = object\n    a: int\n    b: int\n";
  const state = stateFor(doc);
  const line = state.doc.line(2);
  expect(foldable(state, line.from, line.to)).toEqual({ from: line.to, to: state.doc.line(4).to });
});
