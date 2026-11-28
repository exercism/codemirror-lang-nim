import { parser } from "./syntax.grammar";
import {
  LRLanguage,
  LanguageSupport,
  indentNodeProp,
  indentService,
  foldNodeProp,
  delimitedIndent,
  syntaxTree,
  IndentContext,
} from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { styleTags, tags as t } from "@lezer/highlight";
import type { SyntaxNode } from "@lezer/common";
import { nimCompletion, localCompletionSource, snippets } from "./complete";

export { localCompletionSource, nimCompletion, snippets };

// Names inside a type annotation are types, as in `seq[Table[string, int]]`.
const typeNames = [
  "Type/VariableName",
  "Type/IndexExpression/VariableName",
  "Type/IndexExpression/IndexExpression/VariableName",
  "Type/IndexExpression/IndexExpression/IndexExpression/VariableName",
  "Type/MemberExpression/PropertyName",
  "Type/IndexExpression/MemberExpression/PropertyName",
].join(" ");

// A block starts at the line break after its header, so it folds from the
// end of the header line.
function foldBlock(node: SyntaxNode) {
  return node.to > node.from + 1 ? { from: node.from, to: node.to } : null;
}

const brackets = new Set([
  "ArgList", "ParenthesizedExpression", "ParamList", "ArrayExpression", "IndexExpression",
  "GenericParams", "TupleType", "SetExpression", "Pragma", "CastExpression",
]);

const closers = new Set([")", "]", "}", ".}"]);

// True when `pos` sits inside a bracket that is still open there.
function inOpenBracket(state: EditorState, pos: number) {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1); node; node = node.parent) {
    if (!brackets.has(node.name) || node.from >= pos) continue;
    const last = node.lastChild;
    if (!last || !closers.has(last.name) || last.from >= pos) return true;
  }
  return false;
}

// The branch keywords, and the words that start the lines they line up with.
const branchOwners: { [keyword: string]: RegExp } = {
  elif: /^(if|elif|when)\b/,
  else: /^(if|elif|when|of|case|except|try)\b/,
  of: /^(of|case)\b/,
  except: /^(try|except)\b/,
  finally: /^(try|except)\b/,
};

function stripComment(text: string) {
  return text.replace(/\s+#[^"']*$/, "").replace(/^\s*#.*$/, "").trimEnd();
}

// Nim marks blocks by indentation alone, and while a block is being typed
// its tree is incomplete. So inside blocks the indentation comes from the
// lines above: a line that ends with `:` or `=` (as in `if x:` or
// `proc f() =`), or opens a section such as `type`, indents the next line.
// A branch keyword such as `else` lines up with the nearest line above that
// it belongs to. Inside brackets the tree decides.
const nimIndent = indentService.of((context: IndentContext, pos: number) => {
  if (inOpenBracket(context.state, pos)) return undefined;
  const doc = context.state.doc;
  const line = doc.lineAt(pos);
  let prev = null;
  for (let n = line.number - 1; n >= 1; n--) {
    const l = doc.line(n);
    if (/\S/.test(l.text) && !/^\s*#/.test(l.text)) {
      prev = l;
      break;
    }
  }
  if (!prev) return 0;
  const prevIndent = context.lineIndent(prev.from);

  const keyword = /^\s*(elif|else|of|except|finally)\b/.exec(context.textAfterPos(pos))?.[1];
  if (keyword) {
    for (let n = line.number - 1; n >= 1; n--) {
      const l = doc.line(n);
      const indent = context.lineIndent(l.from);
      if (indent <= prevIndent && branchOwners[keyword].test(l.text.trim())) return indent;
    }
    return prevIndent;
  }

  const text = stripComment(prev.text);
  if (
    /(^|[^=<>!+\-*\/%&|^~:.])[:=]$/.test(text) ||
    /\b(object|enum|tuple)(\s+of\s+\w+)?$/.test(text) ||
    /^\s*(type|var|let|const|import)$/.test(text)
  )
    return prevIndent + context.unit;
  return prevIndent;
});

export const nimLanguage = LRLanguage.define({
  name: "nim",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        "ArgList ParenthesizedExpression ParamList": delimitedIndent({ closing: ")" }),
        "ArrayExpression IndexExpression GenericParams TupleType": delimitedIndent({ closing: "]" }),
        SetExpression: delimitedIndent({ closing: "}" }),
        Pragma: delimitedIndent({ closing: ".}" }),
      }),
      foldNodeProp.add({
        "Block SectionBody ObjectBody EnumBody CaseBody": foldBlock,
      }),
      styleTags({
        "if elif else case of when while for break continue return yield raise try except finally defer block":
          t.controlKeyword,
        "proc func method iterator template macro converter": t.definitionKeyword,
        "type var let const object enum tuple distinct": t.definitionKeyword,
        "import export include from": t.moduleKeyword,
        "and or not xor in notin is isnot div mod shl shr cast addr as": t.operatorKeyword,
        "discard static ref ptr out mixin bind": t.keyword,
        Boolean: t.bool,
        nil: t.null,
        Number: t.number,
        "String TripleString": t.string,
        RawString: t.special(t.string),
        Char: t.character,
        LineComment: t.lineComment,
        DocComment: t.docComment,
        BlockComment: t.blockComment,
        VariableName: t.variableName,
        "CallExpression/VariableName CommandCall/VariableName CallString/VariableName": t.function(t.variableName),
        "CallExpression/MemberExpression/PropertyName CommandCall/MemberExpression/PropertyName": t.function(
          t.propertyName
        ),
        PropertyName: t.propertyName,
        FunctionName: t.function(t.definition(t.variableName)),
        "VariableDefinition ParameterName": t.definition(t.variableName),
        "TypeName TypeParameter": t.definition(t.typeName),
        FieldName: t.definition(t.propertyName),
        EnumMember: t.constant(t.definition(t.variableName)),
        [typeNames]: t.typeName,
        "ArithOp RangeOp Operator Arrow \"*\"": t.operator,
        CompareOp: t.compareOperator,
        UpdateOp: t.updateOperator,
        "=": t.definitionOperator,
        ". :": t.punctuation,
        "{. .}": t.meta,
        "( )": t.paren,
        "[ ]": t.squareBracket,
        "{ }": t.brace,
        ", ;": t.separator,
      }),
    ],
  }),
  languageData: {
    commentTokens: { line: "#", block: { open: "#[", close: "]#" } },
    closeBrackets: { brackets: ["(", "[", "{", '"', "'", "`"] },
    indentOnInput: /^\s*(elif|else|of|except|finally)\b/,
  },
});

export function nim() {
  return new LanguageSupport(nimLanguage, [
    nimIndent,
    nimLanguage.data.of({ autocomplete: localCompletionSource }),
    nimLanguage.data.of({ autocomplete: nimCompletion }),
  ]);
}
