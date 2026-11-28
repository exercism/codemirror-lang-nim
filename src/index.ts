import { parser } from "./syntax.grammar";
import {
  LRLanguage,
  LanguageSupport,
  indentNodeProp,
  foldNodeProp,
  delimitedIndent,
  TreeIndentContext,
} from "@codemirror/language";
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

// The line that holds the start of `node`'s parent sets the indentation.
function indentFromParent(extra: number) {
  return (context: TreeIndentContext) => {
    const owner = context.node.parent ?? context.node;
    return context.lineIndent(owner.from) + extra * context.unit;
  };
}

// A branch such as `else:` lines up with the `if` that owns it. In an
// indented `case`, the branches sit one level in from the `case`.
function indentBranch(context: TreeIndentContext) {
  const owner = context.node.parent;
  if (!owner) return null;
  const inCaseBody = owner.name == "CaseBody";
  const anchor = inCaseBody ? owner.parent ?? owner : owner;
  return context.lineIndent(anchor.from) + (inCaseBody ? context.unit : 0);
}

export const nimLanguage = LRLanguage.define({
  name: "nim",
  parser: parser.configure({
    props: [
      indentNodeProp.add({
        "Block SectionBody ObjectBody EnumBody CaseBody": indentFromParent(1),
        "ElifBranch ElseBranch OfBranch ExceptBranch FinallyBranch": indentBranch,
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
    nimLanguage.data.of({ autocomplete: localCompletionSource }),
    nimLanguage.data.of({ autocomplete: nimCompletion }),
  ]);
}
