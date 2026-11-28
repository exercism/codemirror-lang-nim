import { syntaxTree } from "@codemirror/language";
import { completeFromList, snippetCompletion } from "@codemirror/autocomplete";
import type { Completion, CompletionContext, CompletionResult, CompletionSource } from "@codemirror/autocomplete";
import type { EditorState, Text } from "@codemirror/state";
import type { SyntaxNode, Tree } from "@lezer/common";

/// Snippets for the constructs people type most often.
export const snippets: readonly Completion[] = [
  snippetCompletion("proc ${name}(${params}): ${type} =\n\t${}", {
    label: "proc",
    detail: "definition",
    type: "keyword",
  }),
  snippetCompletion("func ${name}(${params}): ${type} =\n\t${}", {
    label: "func",
    detail: "definition",
    type: "keyword",
  }),
  snippetCompletion("iterator ${name}(${params}): ${type} =\n\t${}", {
    label: "iterator",
    detail: "definition",
    type: "keyword",
  }),
  snippetCompletion("if ${condition}:\n\t${}", {
    label: "if",
    detail: "block",
    type: "keyword",
  }),
  snippetCompletion("if ${condition}:\n\t${}\nelse:\n\t${}", {
    label: "if",
    detail: "/ else block",
    type: "keyword",
  }),
  snippetCompletion("elif ${condition}:\n\t${}", {
    label: "elif",
    detail: "branch",
    type: "keyword",
  }),
  snippetCompletion("case ${value}\nof ${pattern}:\n\t${}\nelse:\n\t${}", {
    label: "case",
    detail: "block",
    type: "keyword",
  }),
  snippetCompletion("for ${item} in ${items}:\n\t${}", {
    label: "for",
    detail: "loop",
    type: "keyword",
  }),
  snippetCompletion("for ${i} in 0 ..< ${n}:\n\t${}", {
    label: "for",
    detail: "range loop",
    type: "keyword",
  }),
  snippetCompletion("while ${condition}:\n\t${}", {
    label: "while",
    detail: "loop",
    type: "keyword",
  }),
  snippetCompletion("try:\n\t${}\nexcept ${ValueError}:\n\t${}", {
    label: "try",
    detail: "/ except block",
    type: "keyword",
  }),
  snippetCompletion("type\n\t${Name} = object\n\t\t${field}: ${type}", {
    label: "type",
    detail: "object",
    type: "keyword",
  }),
  snippetCompletion("type\n\t${Name} = enum\n\t\t${}", {
    label: "type",
    detail: "enum",
    type: "keyword",
  }),
];

function words(list: string, type: string): Completion[] {
  return list.split(" ").map((label) => ({ label, type }));
}

const keywords = words(
  "addr and as asm bind block break case cast concept const continue converter defer discard distinct div do " +
    "elif else enum except export finally for from func if import in include interface is isnot iterator let " +
    "macro method mixin mod not notin object of or out proc ptr raise ref return shl shr static template try " +
    "tuple type using var when while xor yield",
  "keyword"
);

const constants = words("true false nil", "constant");

const types = words(
  "int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 float float32 float64 bool char string cstring " +
    "byte seq array set openArray varargs range Natural Positive void auto typedesc untyped typed " +
    "Table OrderedTable CountTable HashSet Option Deque",
  "type"
);

// The procs of Nim's `system` module that solutions use most, then the most
// used ones from `strutils`, `sequtils`, `math`, `algorithm`, `tables` and
// `sets`.
const system =
  "echo len high low add inc dec ord chr newSeq newSeqOfCap newString newException max min abs assert " +
  "doAssert items pairs mitems mpairs countup countdown contains find delete insert pop setLen sizeof typeof " +
  "succ pred swap isNil toInt toFloat quit readLine";
const library =
  "split splitLines splitWhitespace join strip repeat replace parseInt parseFloat toUpperAscii toLowerAscii " +
  "isUpperAscii isLowerAscii isDigit isAlphaAscii isSpaceAscii startsWith endsWith count align fmt format " +
  "toSeq map filter mapIt filterIt allIt anyIt foldl zip concat deduplicate sum prod floorDiv floorMod " +
  "euclDiv euclMod sqrt pow sort sorted reversed reverse initTable toTable newTable getOrDefault hasKey " +
  "initHashSet toHashSet incl excl";
const builtins = words(system + " " + library, "function");

const modules = words(
  "algorithm bitops deques math options random re sequtils sets strformat strutils sugar tables times unicode",
  "namespace"
);

// Common procs offered after a dot, because `x.len` calls `len(x)`.
const methods = words(
  "len high low add contains find delete insert pop setLen ord chr toInt toFloat items pairs mitems " + library,
  "method"
);

const Identifier = /^[\w¡-￿]+$/;

const definitionNodes = new Set([
  "FunctionName",
  "VariableDefinition",
  "ParameterName",
  "TypeName",
  "TypeParameter",
  "FieldName",
  "EnumMember",
]);

const textNodes = new Set(["String", "TripleString", "RawString", "Char", "LineComment", "DocComment", "BlockComment"]);

const importNodes = new Set(["ImportStatement", "FromImportStatement"]);

interface Definition {
  label: string;
  type: string;
  // Where the name is written, so the word being typed isn't offered as a
  // completion of itself.
  at: number;
  // The name can be used from `from` up to `to`.
  from: number;
  to: number;
}

interface FileNames {
  definitions: Definition[];
  // Field names declared in the file, offered after a dot.
  fields: Set<string>;
  // Proc names declared in the file, also offered after a dot.
  procs: Set<string>;
}

const cache = new WeakMap<Tree, FileNames>();

function indentation(text: string) {
  let n = 0;
  while (n < text.length && (text[n] == " " || text[n] == "\t")) n++;
  return n;
}

// A block's node ends with its last statement, but its names stay in scope
// on the lines below that are blank or indented further than the line that
// opened the block. That covers a cursor on a fresh line at the end of a
// block.
function blockEnd(doc: Text, block: SyntaxNode) {
  const header = indentation(doc.lineAt(block.from).text);
  let end = block.to;
  for (let n = doc.lineAt(block.to).number + 1; n <= doc.lines; n++) {
    const line = doc.line(n);
    if (/\S/.test(line.text) && indentation(line.text) <= header) break;
    end = line.to;
  }
  return end;
}

// The end of a node's scope, following its indented block if it has one.
function extendedEnd(doc: Text, node: SyntaxNode) {
  let last = node.lastChild;
  if (last?.name == "Body") last = last.lastChild;
  return last?.name == "Block" ? Math.max(node.to, blockEnd(doc, last)) : node.to;
}

// Names declared at the top of the file last to its end. Names declared in
// a block last to the end of the block.
function scopeEnd(doc: Text, node: SyntaxNode) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.name == "Block") return blockEnd(doc, p);
    if (p.name == "Program") break;
  }
  return doc.length;
}

function collect(state: EditorState, tree: Tree): FileNames {
  const cached = cache.get(tree);
  if (cached) return cached;
  const doc = state.doc;
  const names: FileNames = { definitions: [], fields: new Set(), procs: new Set() };
  const define = (node: SyntaxNode, type: string, from: number, to: number) => {
    const label = doc.sliceString(node.from, node.to);
    if (Identifier.test(label)) names.definitions.push({ label, type, at: node.from, from, to });
  };

  tree.iterate({
    enter: (ref) => {
      const node = ref.node;
      switch (node.name) {
        case "FunctionName": {
          // A proc can call itself, so its name is in scope from where it
          // is written.
          define(node, "function", node.from, scopeEnd(doc, node));
          names.procs.add(doc.sliceString(node.from, node.to));
          break;
        }
        case "ParameterName":
        case "TypeParameter": {
          // Param > ParamList > the proc, or TypeParam > GenericParams > the
          // proc or type.
          const owner = node.parent?.parent?.parent;
          if (owner) define(node, node.name == "TypeParameter" ? "type" : "variable", owner.from, extendedEnd(doc, owner));
          break;
        }
        case "VariableDefinition": {
          const parent = node.parent!;
          if (parent.name == "ForStatement" || parent.name == "ExceptBranch") {
            const body = parent.getChild("Body");
            if (body) define(node, "variable", body.from, extendedEnd(doc, parent));
          } else if (parent.name == "VariableDeclaration" || parent.name == "TupleDeclaration") {
            const section = parent.parent?.name == "SectionBody" ? parent.parent.parent! : parent.parent!;
            const isConst = section.firstChild?.name == "const";
            define(node, isConst ? "constant" : "variable", parent.to, scopeEnd(doc, section));
          }
          break;
        }
        case "TypeName":
          define(node, "type", node.from, scopeEnd(doc, node));
          break;
        case "EnumMember":
          define(node, "enum", node.to, scopeEnd(doc, node));
          break;
        case "FieldName":
          names.fields.add(doc.sliceString(node.from, node.to));
          break;
        case "RoutineDeclaration":
        case "ProcExpression": {
          // A proc with a return type has an implicit `result` variable.
          const body = node.getChild("Block");
          if (node.getChild("Type") && body)
            names.definitions.push({ label: "result", type: "variable", at: -1, from: body.from, to: blockEnd(doc, body) });
          break;
        }
      }
    },
  });
  cache.set(tree, names);
  return names;
}

function wordBefore(context: CompletionContext) {
  return context.matchBefore(/[\w¡-￿]*$/)!;
}

function inside(node: SyntaxNode | null, names: Set<string>) {
  for (let n = node; n; n = n.parent) if (names.has(n.name)) return true;
  return false;
}

// True when the word at the cursor follows a dot, as in `xs.le`.
function afterDot(context: CompletionContext, from: number) {
  return /[^.]\.\s*$/.test(context.state.sliceDoc(Math.max(0, from - 10), from));
}

// `mapIt`, `filterIt` and friends name their argument `it`.
function inItCall(state: EditorState, node: SyntaxNode | null) {
  for (let n = node; n; n = n.parent) {
    if (n.name == "ArgList" || n.name == "CommandArgs") {
      const callee = n.prevSibling;
      if (callee && /It$/.test(state.sliceDoc(callee.from, callee.to))) return true;
    }
  }
  return false;
}

function skip(node: SyntaxNode) {
  return inside(node, textNodes) || inside(node, definitionNodes);
}

/// Completes names declared in the file (procs, variables, parameters,
/// types and enum members), each only where it is in scope. After a dot it
/// offers the fields and procs declared in the file.
export const localCompletionSource: CompletionSource = (context: CompletionContext): CompletionResult | null => {
  const tree = syntaxTree(context.state);
  const inner = tree.resolveInner(context.pos, -1);
  if (skip(inner) || inside(inner, importNodes)) return null;
  const word = wordBefore(context);
  if (word.from == word.to && !context.explicit) return null;

  const names = collect(context.state, tree);
  if (afterDot(context, word.from)) {
    const options: Completion[] = [
      ...[...names.fields].map((label) => ({ label, type: "property" })),
      ...[...names.procs].map((label) => ({ label, type: "function" })),
    ];
    return { from: word.from, options, validFor: Identifier };
  }

  const seen = new Set<string>();
  const options: Completion[] = [];
  for (const def of names.definitions) {
    if (context.pos < def.from || context.pos > def.to) continue;
    if (def.at <= context.pos && context.pos <= def.at + def.label.length) continue;
    if (seen.has(def.label)) continue;
    seen.add(def.label);
    options.push({ label: def.label, type: def.type });
  }
  if (inItCall(context.state, inner)) options.push({ label: "it", type: "variable" });
  return { from: word.from, options, validFor: Identifier };
};

const globalCompletion = completeFromList([...snippets, ...keywords, ...constants, ...types, ...builtins]);
const moduleCompletion = completeFromList(modules);
const methodCompletion = completeFromList(methods);

/// Completes keywords, snippets, built-in types and common standard library
/// procs. In an `import` it offers the standard library's modules, and after
/// a dot the common procs that are called that way.
export const nimCompletion: CompletionSource = (context: CompletionContext) => {
  const inner = syntaxTree(context.state).resolveInner(context.pos, -1);
  if (skip(inner)) return null;
  const word = wordBefore(context);
  if (inside(inner, importNodes)) return moduleCompletion(context);
  if (afterDot(context, word.from)) return methodCompletion(context);
  return globalCompletion(context);
};
