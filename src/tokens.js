import { ExternalTokenizer, ContextTracker } from "@lezer/lr";
import {
  newline as newlineToken,
  skipNewline,
  indent,
  dedent,
  callParen,
  indexBracket,
  RawString,
  BlockComment,
  op0,
  op1,
  op2,
  op5,
  op6,
  op7,
  op8,
  op9,
  op10,
  prefixOp,
  eq,
  colon,
  dot,
  star,
  pragmaClose,
  ParenL,
  BracketL,
  BraceL,
  PragmaOpen,
  ParenR,
  BracketR,
  BraceR,
} from "./syntax.grammar.terms";

const lf = 10, cr = 13, space = 32, tab = 9, hash = 35, quote = 34, apostrophe = 39,
  backtick = 96, parenOpen = 40, parenClose = 41, bracketOpen = 91, bracketClose = 93,
  braceOpen = 123, braceClose = 125, dotChar = 46, underscore = 95;

function isIdentChar(ch) {
  return (ch >= 48 && ch <= 57) || (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) ||
    ch == underscore || ch >= 0xa1;
}

function isIdentStart(ch) {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122) || ch == underscore || ch >= 0xa1;
}

function isLineBreak(ch) {
  return ch == lf || ch == cr;
}

const operatorChars = new Set("=+-*/<>@$~&%|!?^.:\\".split("").map((c) => c.charCodeAt(0)));

// A context records how deep the current block is indented, and whether the
// parser is inside brackets. Inside brackets, line breaks don't end
// statements, apart from the body of a `proc` written inside a call, which
// gets a block of its own (an "inner" block).
const cx_Bracketed = 1, cx_Block = 2, cx_Inner = 4;

class Context {
  constructor(parent, indent, flags) {
    this.parent = parent;
    this.indent = indent;
    this.flags = flags;
    this.hash = (parent ? (parent.hash + parent.hash) << 8 : 0) + indent + (indent << 4) + flags + (flags << 6);
  }
}

const topContext = new Context(null, 0, 0);

// Skips a `#[ ... ]#` comment, which may be nested. `peek(i)` returns the
// character at offset `i`, and `i` points at the `#`. Returns the offset
// just after the comment.
function skipBlockComment(peek, i) {
  i += 2;
  for (let depth = 1; ; ) {
    const ch = peek(i);
    if (ch < 0) return i;
    if (ch == hash && peek(i + 1) == bracketOpen) {
      depth++;
      i += 2;
    } else if (ch == bracketClose && peek(i + 1) == hash) {
      i += 2;
      if (--depth == 0) return i;
    } else i++;
  }
}

// Finds the next line that holds code, starting at offset `i` (the start of
// a line). Blank lines and lines holding only a comment are passed over.
// Returns the line's indentation and the offset of its first character, or
// `eof: true` if there is no such line.
function nextCodeLine(peek, i) {
  for (;;) {
    let depth = 0;
    for (;;) {
      const ch = peek(i);
      if (ch == space) depth++;
      else if (ch == tab) depth += 8 - (depth % 8);
      else break;
      i++;
    }
    let ch = peek(i);
    if (ch < 0) return { depth: 0, start: i, eof: true };
    if (ch == hash && peek(i + 1) == bracketOpen) {
      i = skipBlockComment(peek, i);
      while (peek(i) == space || peek(i) == tab) i++;
      ch = peek(i);
      if (ch < 0) return { depth: 0, start: i, eof: true };
      if (!isLineBreak(ch) && ch != hash) return { depth, start: i, eof: false };
    }
    if (ch == hash) {
      while (peek(i) >= 0 && !isLineBreak(peek(i))) i++;
      ch = peek(i);
      if (ch < 0) return { depth: 0, start: i, eof: true };
    }
    if (isLineBreak(ch)) {
      i++;
      if (ch == cr && peek(i) == lf) i++;
      continue;
    }
    return { depth, start: i, eof: false };
  }
}

function wordAt(peek, i) {
  let word = "";
  while (isIdentChar(peek(i)) && word.length < 10) word += String.fromCharCode(peek(i++));
  return isIdentChar(peek(i)) ? "" : word;
}

// A line starting with one of these words carries on the statement above it
// when it is indented to the same depth, as in `if ...` followed by `else:`.
const continuationWords = new Set(["elif", "else", "of", "except", "finally"]);

// True if the line ending at offset 0 (the line break) holds nothing but
// spaces and maybe a comment.
function lineIsBlank(input) {
  let first = -1;
  for (let i = -1; ; i--) {
    const ch = input.peek(i);
    if (ch < 0 || isLineBreak(ch)) break;
    if (ch != space && ch != tab) first = ch;
  }
  return first < 0 || first == hash;
}

function afterLineBreak(input) {
  return input.next == cr && input.peek(1) == lf ? 2 : 1;
}

export const newlines = new ExternalTokenizer(
  (input, stack) => {
    const context = stack.context;
    const next = input.next;

    if (next < 0) {
      if (context.flags & cx_Block && stack.canShift(dedent)) input.acceptToken(dedent);
      return;
    }

    // The body of a `proc` inside a call ends where the call's bracket
    // closes, even on the same line.
    if (context.flags & cx_Inner && (next == parenClose || next == bracketClose || next == braceClose)) {
      if (stack.canShift(dedent)) input.acceptToken(dedent);
      return;
    }

    if (!isLineBreak(next)) return;
    const breakLength = afterLineBreak(input);
    const peek = (i) => input.peek(i);

    if (lineIsBlank(input)) {
      input.acceptToken(skipNewline, breakLength);
      return;
    }

    const line = nextCodeLine(peek, breakLength);

    if (context.flags & cx_Bracketed) {
      if (!line.eof && line.depth > context.indent && stack.canShift(indent)) input.acceptToken(indent, breakLength);
      else input.acceptToken(skipNewline, breakLength);
      return;
    }

    if (context.flags & cx_Block && line.depth < context.indent && stack.canShift(dedent)) {
      input.acceptToken(dedent);
      return;
    }

    if (!line.eof) {
      // A line starting with `.name` continues a chain of calls.
      if (line.depth > context.indent && peek(line.start) == dotChar && isIdentStart(peek(line.start + 1))) {
        input.acceptToken(skipNewline, breakLength);
        return;
      }
      if (line.depth > context.indent && stack.canShift(indent)) {
        input.acceptToken(indent, breakLength);
        return;
      }
      if (line.depth == context.indent && continuationWords.has(wordAt(peek, line.start))) {
        input.acceptToken(skipNewline, breakLength);
        return;
      }
    }

    if (stack.canShift(newlineToken)) input.acceptToken(newlineToken, breakLength);
    else input.acceptToken(skipNewline, breakLength);
  },
  { contextual: true, fallback: true }
);

// Nim tells a call `f(x)` from a command `f (x)` by the space before the
// bracket. The same goes for `a[i]` and `fmt"..."`.
export const adjacent = new ExternalTokenizer(
  (input, stack) => {
    const next = input.next;
    const prev = input.peek(-1);
    const touching = isIdentChar(prev) || prev == parenClose || prev == bracketClose ||
      prev == braceClose || prev == quote || prev == apostrophe || prev == backtick;
    if (!touching) return;
    if (next == parenOpen) {
      if (stack.canShift(callParen)) input.acceptToken(callParen, 1);
    } else if (next == bracketOpen) {
      if (stack.canShift(indexBracket)) input.acceptToken(indexBracket, 1);
    } else if (next == quote && isIdentChar(prev) && stack.canShift(RawString)) {
      // A string right after a name is raw: `""` stands for a quote, and a
      // backslash is just a backslash.
      if (input.peek(1) == quote && input.peek(2) == quote) {
        input.advance(3);
        for (;;) {
          if (input.next < 0) break;
          if (input.next == quote && input.peek(1) == quote && input.peek(2) == quote) {
            input.advance(3);
            while (input.next == quote) input.advance();
            break;
          }
          input.advance();
        }
      } else {
        input.advance();
        for (;;) {
          if (input.next < 0 || isLineBreak(input.next)) break;
          if (input.next == quote) {
            input.advance();
            if (input.next == quote) input.advance();
            else break;
          } else input.advance();
        }
      }
      input.acceptToken(RawString);
    }
  },
  { contextual: true }
);

export const blockComment = new ExternalTokenizer((input) => {
  if (input.next != hash || input.peek(1) != bracketOpen) return;
  const end = skipBlockComment((i) => input.peek(i), 0);
  input.acceptToken(BlockComment, end);
});

// Nim decides an operator's precedence from its first character, with two
// exceptions: one ending in `=` assigns, and one ending in `->`, `=>` or
// `~>` is an arrow and binds most loosely.
function operatorTerm(text) {
  if (text == "=") return eq;
  if (text == ":") return colon;
  if (text == ".") return dot;
  if (text == "*") return star;
  const last = text.length - 1;
  if (text[last] == ">" && (text[last - 1] == "-" || text[last - 1] == "=" || text[last - 1] == "~")) return op0;
  if (text[last] == "=" && !"<>!=~?".includes(text[0])) return op1;
  switch (text[0]) {
    case "$": case "^": return op10;
    case "*": case "%": case "\\": case "/": return op9;
    case "+": case "-": case "~": case "|": return op8;
    case "&": return op7;
    case ".": return op6;
    case "=": case "<": case ">": case "!": return op5;
    default: return op2;
  }
}

export const operators = new ExternalTokenizer((input) => {
  if (!operatorChars.has(input.next)) return;
  if (input.next == dotChar && input.peek(1) == braceClose) {
    input.acceptToken(pragmaClose, 2);
    return;
  }
  const prev = input.peek(-1);
  let text = "";
  while (operatorChars.has(input.next)) {
    // `name*: T` marks a field as exported: the `*` and the `:` are two
    // tokens, as they are in Nim.
    if (text == "*" && input.next == 58) break;
    text += String.fromCharCode(input.next);
    input.advance();
  }
  // As in Nim, an operator with space (or an opening bracket) before it and
  // none after it is unary, so `echo -1` passes `-1` to `echo`.
  const term = operatorTerm(text);
  if (term != eq && term != colon && term != dot && term != star && term != op1 &&
      (prev < 0 || prev == space || prev == tab || isLineBreak(prev) || prev == parenOpen ||
       prev == bracketOpen || prev == braceOpen || prev == 44 || prev == 59) &&
      input.next != space && input.next != tab && !isLineBreak(input.next) && input.next >= 0) {
    input.acceptToken(prefixOp);
    return;
  }
  input.acceptToken(term);
});

// The depth of the line that an `indent` token at `pos` opens.
function indentAfter(input, pos) {
  const peek = (i) => {
    const s = input.read(pos + i, pos + i + 1);
    return s.length ? s.charCodeAt(0) : -1;
  };
  return nextCodeLine(peek, 0).depth;
}

const opening = new Set([ParenL, BracketL, BraceL, PragmaOpen, callParen, indexBracket]);
const closing = new Set([ParenR, BracketR, BraceR, pragmaClose]);

export const trackIndent = new ContextTracker({
  start: topContext,
  shift(context, term, stack, input) {
    if (term == indent) {
      const flags = context.flags & (cx_Bracketed | cx_Inner) ? cx_Block | cx_Inner : cx_Block;
      return new Context(context, indentAfter(input, stack.pos), flags);
    }
    if (term == dedent) return context.parent || context;
    if (opening.has(term)) return new Context(context, context.indent, cx_Bracketed);
    if (closing.has(term) && context.flags & cx_Bracketed) return context.parent;
    return context;
  },
  hash(context) {
    return context.hash;
  },
});
