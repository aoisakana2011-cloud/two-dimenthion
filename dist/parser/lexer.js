"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Lexer = void 0;
exports.tokenize = tokenize;
// 文字列を左から読み、予約語・記号・改行などのTokenへ分割する。
class Lexer {
    source;
    offset = 0;
    line = 1;
    column = 1;
    constructor(source) {
        this.source = source;
    }
    next() {
        this.skipTrivia();
        const start = { offset: this.offset, line: this.line, column: this.column };
        const c = this.peek();
        if (c === undefined)
            return this.token('eof', '', start);
        if (this.isLineBreak(c))
            return this.readLineBreak(start);
        if (c === '"')
            return this.readString(start);
        if (this.isDigit(c))
            return this.readNumber(start);
        if (c === '-' && this.peek(1) === '-') {
            const option = ['--only', '--layer'].find(value => this.source.slice(this.offset, this.offset + value.length) === value
                && !this.isAlphaNumeric(this.peek(value.length)));
            if (option) {
                for (let i = 0; i < option.length; i++)
                    this.advance();
                return this.token('symbol', option, start);
            }
        }
        const pair = `${c}${this.peek(1) ?? ''}`;
        if (['==', '!=', '>=', '<=', '->', '=>', '..'].includes(pair)) {
            this.advance();
            this.advance();
            return this.token('symbol', pair, start);
        }
        if ('{}[]=():,+-*/%<>!.\\'.includes(c)) {
            this.advance();
            return this.token('symbol', c, start);
        }
        if (this.isAlpha(c))
            return this.readWord(start);
        const invalid = String.fromCodePoint(this.source.codePointAt(this.offset));
        throw this.error(`不明な文字 '${invalid}' です`, start, invalid);
    }
    skipTrivia() {
        while (true) {
            const c = this.peek();
            // UTF-8 BOM is metadata, not part of the first DSL token. Consume it
            // without advancing the user-visible column so diagnostics still point
            // at column 1. A BOM elsewhere remains ordinary invalid input.
            if (this.offset === 0 && c === '\uFEFF')
                this.offset++;
            else if (c === ' ' || c === '\t')
                this.advance();
            else if (c === '#' || (c === '/' && this.peek(1) === '/')) {
                if (c === '/') {
                    this.advance();
                    this.advance();
                }
                while (this.peek() !== undefined && !this.isLineBreak(this.peek()))
                    this.advance();
            }
            else
                break;
        }
    }
    readLineBreak(start) {
        const c = this.advance();
        if (c === '\r' && this.peek() === '\n')
            this.offset++;
        return this.token('newline', '\n', start);
    }
    readString(start) {
        this.advance();
        let value = '';
        const unknownEscapes = [];
        const unknownEscapeColumns = [];
        const unknownEscapeEndColumns = [];
        const sourceColumns = [];
        while (true) {
            const c = this.peek();
            if (c === undefined || this.isLineBreak(c))
                throw this.error('string literal が閉じられていません', start, this.source.slice(start.offset, this.offset));
            if (c === '"') {
                this.advance();
                const token = this.token('string', value, start);
                if (unknownEscapes.length)
                    token.unknownEscapes = unknownEscapes;
                if (unknownEscapeColumns.length)
                    token.unknownEscapeColumns = unknownEscapeColumns;
                if (unknownEscapeEndColumns.length)
                    token.unknownEscapeEndColumns = unknownEscapeEndColumns;
                token.sourceColumns = sourceColumns;
                return token;
            }
            if (c !== '\\') {
                sourceColumns.push(this.column);
                value += this.advance();
                continue;
            }
            const escapeColumn = this.column;
            this.advance();
            const escaped = this.peek();
            if (escaped === undefined || this.isLineBreak(escaped))
                throw this.error('string literal が閉じられていません', start, this.source.slice(start.offset, this.offset));
            if (escaped === 'n') {
                sourceColumns.push(escapeColumn);
                value += '\n';
            }
            else if (escaped === '\\' || escaped === '"') {
                sourceColumns.push(escapeColumn);
                value += escaped;
            }
            else {
                const codePoint = String.fromCodePoint(this.source.codePointAt(this.offset));
                const endColumn = this.column + codePoint.length;
                sourceColumns.push(escapeColumn, escapeColumn + 1);
                if (codePoint.length === 2)
                    sourceColumns.push(escapeColumn + 2);
                value += `\\${codePoint}`;
                unknownEscapes.push(codePoint);
                unknownEscapeColumns.push(escapeColumn + 1);
                unknownEscapeEndColumns.push(endColumn);
                for (let i = 0; i < codePoint.length; i++)
                    this.advance();
                continue;
            }
            this.advance();
        }
    }
    readNumber(start) {
        let value = '';
        while (this.isDigit(this.peek()))
            value += this.advance();
        if (this.peek() === '.' && this.isDigit(this.peek(1))) {
            value += this.advance();
            while (this.isDigit(this.peek()))
                value += this.advance();
        }
        if (this.peek() === 'e' || this.peek() === 'E') {
            const sign = this.peek(1) === '+' || this.peek(1) === '-' ? 2 : 1;
            if (this.isDigit(this.peek(sign))) {
                value += this.advance();
                if (sign === 2)
                    value += this.advance();
                while (this.isDigit(this.peek()))
                    value += this.advance();
            }
        }
        return this.token('number', value, start);
    }
    readWord(start) {
        let value = '';
        while (this.isAlphaNumeric(this.peek()))
            value += this.advance();
        return this.token('word', value, start);
    }
    isAlpha(c) { return !!c && ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_'); }
    isAlphaNumeric(c) { return this.isAlpha(c) || this.isDigit(c); }
    isDigit(c) { return !!c && c >= '0' && c <= '9'; }
    isLineBreak(c) { return c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029'; }
    peek(ahead = 0) { return this.source[this.offset + ahead]; }
    advance() { const c = this.source[this.offset++]; if (this.isLineBreak(c)) {
        this.line++;
        this.column = 1;
    }
    else
        this.column++; return c; }
    token(type, value, position) {
        const sourceEndColumn = this.line === position.line ? this.column : position.column + this.offset - position.offset;
        return { type, value, ...position, sourceEndColumn };
    }
    error(message, p, value = '') {
        const error = new SyntaxError(`${message}（${p.line}行、${p.column}列）`);
        // Keep the offending source span so IDE diagnostics can underline the
        // actual bad character/string instead of the rest of the line.
        const sourceEndColumn = value.startsWith('"')
            ? (this.line === p.line ? this.column : p.column + this.offset - p.offset)
            : p.column + Math.max(value.length, 1);
        error.token = { type: value.startsWith('"') ? 'string' : 'symbol', value, ...p, sourceEndColumn };
        return error;
    }
}
exports.Lexer = Lexer;
function tokenize(source) { const lexer = new Lexer(source); const result = []; while (true) {
    const token = lexer.next();
    result.push(token);
    if (token.type === 'eof')
        return result;
} }
