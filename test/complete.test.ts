// These check which options the completion offers at a given place. The `|`
// in each snippet marks the cursor.

import { expect, test } from "bun:test";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { CompletionContext } from "@codemirror/autocomplete";
import type { CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import { nim } from "../src/index";

function complete(code: string, explicit = false) {
  const pos = code.indexOf("|");
  const doc = code.slice(0, pos) + code.slice(pos + 1);
  let state = EditorState.create({ doc, selection: { anchor: pos }, extensions: [nim()] });
  // EditorState.create only parses for a short time. Finish the parse, then
  // update the state so that syntaxTree() returns the finished tree.
  ensureSyntaxTree(state, doc.length, 5000);
  state = state.update({}).state;
  const context = new CompletionContext(state, pos, explicit);
  const labels: string[] = [];
  for (const source of state.languageDataAt<CompletionSource>("autocomplete", pos)) {
    const result = source(context) as CompletionResult | null;
    if (result) for (const option of result.options) labels.push(option.label);
  }
  return labels;
}

function offers(code: string, ...labels: string[]) {
  const found = complete(code);
  for (const label of labels) expect(found, `${label} in ${JSON.stringify(code)}`).toContain(label);
}

function omits(code: string, ...labels: string[]) {
  const found = complete(code);
  for (const label of labels) expect(found, `${label} in ${JSON.stringify(code)}`).not.toContain(label);
}

test("keywords, snippets, types and built-in procs are offered", () => {
  offers("wh|", "while", "when")
  offers("ec|", "echo");
  offers("x: st|", "string");
  offers("let s = spl|", "split");
  expect(complete("fo|").filter((l) => l == "for").length).toBeGreaterThanOrEqual(2);
  expect(complete("pr|").filter((l) => l == "proc").length).toBeGreaterThanOrEqual(2);
});

test("nothing is offered inside strings or comments", () => {
  expect(complete('let s = "ec|"')).toEqual([]);
  expect(complete("# ec|")).toEqual([]);
  expect(complete('fmt"ec|"')).toEqual([]);
  expect(complete("'e|'")).toEqual([]);
});

test("nothing is offered while naming something new", () => {
  expect(complete("let wh|")).toEqual([]);
  expect(complete("proc wh|")).toEqual([]);
  expect(complete("proc f(wh|")).toEqual([]);
  expect(complete("for wh|")).toEqual([]);
});

test("a variable is offered after its declaration, in its block", () => {
  const code = "proc f() =\n  let total = 1\n  echo to|\n";
  offers(code, "total");
  omits("proc f() =\n  echo to|\n  let total = 1\n", "total");
});

test("a variable declared in a block is not offered after the block", () => {
  omits("proc f() =\n  let total = 1\n\necho to|\n", "total");
});

test("a variable is offered on a blank line at the end of its block", () => {
  const found = complete("proc f() =\n  let total = 1\n  |\n", true);
  expect(found).toContain("total");
});

test("parameters are offered inside their proc only", () => {
  offers("proc f(amount: int): int =\n  am|", "amount");
  offers("func g(amount: int): int = am|", "amount");
  omits("proc f(amount: int) =\n  discard\nam|", "amount");
});

test("result is offered inside a proc with a return type", () => {
  offers("proc f(): int =\n  res|", "result");
  omits("proc f() =\n  res|", "result");
});

test("loop variables are offered inside the loop only", () => {
  offers("for letter in word:\n  echo le|", "letter");
  omits("for letter in word:\n  discard\necho le|", "letter");
});

test("procs, types and enum members declared at the top are offered", () => {
  const code =
    "type\n  Color = enum\n    Red, Green\nproc paint(c: Color) = discard\n\nproc main() =\n  |\n";
  const found = complete(code, true);
  for (const label of ["Color", "Red", "Green", "paint", "main"]) expect(found).toContain(label);
});

test("a proc can call itself", () => {
  offers("proc fib(n: int): int =\n  fi|", "fib");
});

test("after a dot, fields and procs are offered, but not variables or keywords", () => {
  const code = "type P = object\n  name: string\nproc greet(p: P) = discard\nlet person = P()\nperson.|";
  const found = complete(code, true);
  expect(found).toContain("name");
  expect(found).toContain("greet");
  expect(found).toContain("len");
  expect(found).not.toContain("person");
  expect(found).not.toContain("while");
});

test("an import offers the standard library's modules", () => {
  offers("import str|", "strutils", "strformat");
  omits("import str|", "string", "while");
});

test("it is offered inside mapIt and friends", () => {
  offers("xs.mapIt(i|)", "it");
  omits("xs.map(i|)", "it");
});
