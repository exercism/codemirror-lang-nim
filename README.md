# Nim language support for CodeMirror

![NPM Version](https://img.shields.io/npm/v/@exercism/codemirror-lang-nim)

This package gives the [CodeMirror 6](https://codemirror.net/) editor a [Lezer](https://lezer.codemirror.net/) grammar for [Nim](https://nim-lang.org/), with highlighting, indentation, folding and completion.
Exercism uses it in the editor for its Nim track.

Keep these dependency versions as they are, so the package works with the Exercism website:

```json
"@codemirror/language": "^6.10.1",
"@lezer/highlight": "^1.2.0",
"@lezer/lr": "^1.4.0"
```

## Install

- NPM: `npm install @exercism/codemirror-lang-nim`
- Yarn: `yarn add @exercism/codemirror-lang-nim`
- Bun: `bun add @exercism/codemirror-lang-nim`

## Usage

```ts
import { EditorView, basicSetup } from "codemirror";
import { nim } from "@exercism/codemirror-lang-nim";

new EditorView({
  doc: 'echo "Hello, World!"',
  extensions: [basicSetup, nim()],
  parent: document.body,
});
```

`nim()` includes the completion. The package also exports `nimLanguage`, the two completion sources (`localCompletionSource` and `nimCompletion`) and the `snippets`.

## What it covers

The grammar parses Nim's statements and expressions: imports, `let`, `var` and `const` sections, `type` sections with objects, enums, tuples and variant objects, procs and the other routines, lambdas, pragmas, `if`, `when`, `case`, `try` and `block` (as statements and as values), loops, command calls such as `echo x` and `result.add y`, raw strings such as `fmt"..."`, and every kind of literal and comment.

Nim marks blocks by indentation. The tokenizer in `src/tokens.js` looks at each line break and decides what it means:

- If the next line is indented further and the grammar can open a block there, it emits `indent`.
- If the next line is indented less, it first emits a `dedent` for each block that ends.
- It skips the line break if the next line starts with `elif`, `else`, `of`, `except` or `finally` at the same depth, if the next line starts with `.name`, or if the current line ends in the middle of an expression.
- Otherwise it emits `newline`, which separates statements.

Inside brackets it skips line breaks, except in the body of a `proc` written inside a call.

The completion offers:

- keywords, built-in types and the most used procs from `system`, `strutils`, `sequtils`, `math`, `algorithm`, `tables` and `sets`.
- snippets for `proc`, `func`, `iterator`, `if`, `case`, `for`, `while`, `try` and `type`.
- the procs, variables, parameters, types and enum members declared in the file, each only where it is in scope. Inside a proc with a return type it also offers `result`, and inside `mapIt` and the other `...It` templates it offers `it`.
- after a dot, the fields and procs declared in the file and the common standard library procs. Procs are offered because Nim treats `x.len` as a call to `len(x)`.
- in an `import`, the standard library's modules.

It offers nothing inside strings and comments, or while you type a new name.

## Prerequisites

- [Bun](https://bun.sh/)

## Setup

Run `bun install` to install all dependencies.

## Developing

To help with development, run `bun run dev`.
This starts a [Vite](https://vite.dev/) dev server (usually at http://localhost:5173/) that renders the `index.html` file.
The `#editor` element shows some sample Nim code, highlighted by the grammar in `src/syntax.grammar`.
Changes to the grammar refresh the page automatically.

## Structure

```text
.
├── src
│   ├── index.ts (the language, with its highlighting, indentation and folding)
│   ├── complete.ts (the completion)
│   ├── syntax.grammar (the Lezer grammar)
│   ├── syntax.grammar.d.ts (the grammar typings)
│   └── tokens.js (the tokenizers for indentation, operators and calls)
├── test
│   ├── cases (grammar test cases)
│   ├── grammar.test.ts (runs the grammar test cases)
│   ├── complete.test.ts (completion tests)
│   ├── editor.test.ts (indentation and folding tests)
│   └── lezer-plugin.ts (lets the tests import the grammar directly)
├── index.html (dev server file)
├── rollup.config.js (bundling config)
├── tsconfig.json (typescript config)
└── vite.config.js (vite dev server config)
```

## Testing

Run `bun test`.
The tests build the parser straight from `src/syntax.grammar`, so they don't need a build first.

## Building

Run `bun run prepare` to build the package into `dist/`.
It runs Rollup under Bun's runtime, because one of the Rollup plugins doesn't load in recent versions of Node.

## Publishing

To publish a new version, set `version` in `package.json` and commit it.
Then push a tag made of `v` followed by that version, for example `v1.0.0`.
The tag starts the Publish workflow, which builds and tests the package and publishes it to npm.
If the tag differs from `version`, the workflow stops before it publishes.
