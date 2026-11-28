// Lets `bun test` import `src/index.ts` directly. Like the Rollup plugin,
// it builds the parser from `src/syntax.grammar` when a file imports it.
import { plugin } from "bun";
import { buildParserFile } from "@lezer/generator";
import * as fs from "fs";
import * as path from "path";

const grammar = path.resolve(import.meta.dir, "../src/syntax.grammar");
let built: { parser: string; terms: string } | undefined;

function build() {
  built ??= buildParserFile(fs.readFileSync(grammar, "utf8"), { fileName: grammar, moduleStyle: "es" });
  return built;
}

plugin({
  name: "lezer",
  setup(builder) {
    builder.onResolve({ filter: /\.grammar\.terms$/ }, () => ({ path: grammar + ".terms" }));
    builder.module(grammar + ".terms", () => ({ contents: build().terms, loader: "js" }));
    builder.onLoad({ filter: /\.grammar$/ }, () => ({ contents: build().parser, loader: "js" }));
  },
});
