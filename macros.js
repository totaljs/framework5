// Supported:
// - conditions: IF, ELSE, ELSE IF, FI, AND, OR (the operator "=" compares values in the condition)
// - custom helpers: HELPERNAME(arg1, arg2)
// - user defined values: "1" (number), "TEXT" (text), "TRUE" (boolean), "FALSE" boolean, "YES" boolean, "NO" boolean
// - keywords: TRUE, FALSE, YES, NO, OK, NULL
// - returning via return keyword
// - supports lower/upper case (but properties in the model/helpers must be in the lower case)
// - #temporary
// - operators: + - * / % = == != <> < > <= >= && || ! ?: += -= etc.
// - arrays and objects: [1, 2], { "key": value }, items[0].name
// - comments: // comment
/*
	IF something >= 10
		RETURN something * 10;
	FI
*/

'use strict';

const AsyncFunction = async function () {}.constructor;

const REG_WHITE = /(?:[^\S\n]|\/\/[^\n]*|\/\*[^]*?\*\/)+/y;
const REG_NAME = /[\p{ID_Start}_]\p{ID_Continue}*/uy;
const REG_NUMBER = /(?:\d+(?:\.\d+)?|\.\d+)/y;
const REG_TEXT = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/y;
const REG_OPERATOR = /===|!==|\*\*=|>>=|<<=|\?\?=|&&=|\|\|=|==|!=|<=|>=|=>|=<|<>|&&|\|\||\?\?|\+\+|--|\*\*|>>|<<|[-+*/%&|^]=|[-+*/%&|^~!=<>?:]/y;
const REG_ESCAPE = /\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|(.))/gi;
const REG_TEXTNUMBER = /^(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;

const ESCAPE = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', '0': '\0' };
const KEYWORDS = { return: 1, if: 1, else: 1, fi: 1, and: 1, or: 1 };
const VALUES = { true: 'true', yes: 'true', ok: 'true', false: 'false', no: 'false', null: 'null' };
const OPERATORS = { '=>': '>=', '=<': '<=', '<>': '!=' };
const ASSIGN = { '=': 1, '+=': 1, '-=': 1, '*=': 1, '/=': 1, '%=': 1, '&=': 1, '|=': 1, '^=': 1, '**=': 1, '>>=': 1, '<<=': 1, '??=': 1, '&&=': 1, '||=': 1 };
const UNARY = { '+': 1, '-': 1, '!': 1, '~': 1, '++': 1, '--': 1 };
const BRACKETS = { '(': ')', '[': ']', '{': '}' };

// These properties can execute a code or modify prototypes
const FORBIDDEN = new Set(['constructor', 'prototype', '__proto__']);
const KEYFN = 'var key=function(val){val=typeof(val)===\'number\'?val:(val+\'\');if((/^(constructor|prototype|__proto__)$/).test(val))throw new Error(\'Macro: Property "\'+val+\'" is not allowed\');return val};\n';

function error(line, message) {
	throw new Error('Macro (line ' + line + '): ' + message);
}

function read(reg, str, index) {
	reg.lastIndex = index;
	return reg.exec(str);
}

function unescape(value) {
	return value.indexOf('\\') === -1 ? value : value.replace(REG_ESCAPE, (text, unicode, hex, char) => char ? (ESCAPE[char] || char) : String.fromCharCode(parseInt(unicode || hex, 16)));
}

// Splits the macro to tokens: { type, value, line }
function tokenize(str) {

	let tokens = [];
	let index = 0;
	let line = 1;

	while (index < str.length) {

		let m = read(REG_WHITE, str, index);
		if (m) {
			for (let c of m[0])
				c === '\n' && line++;
			index += m[0].length;
			continue;
		}

		let c = str[index];

		if (c === '\n' || c === ';') {
			tokens.push({ type: 'end', value: c, line: line });
			c === '\n' && line++;
			index++;
			continue;
		}

		if (c === '"' || c === '\'') {
			m = read(REG_TEXT, str, index);
			if (!m)
				error(line, 'Text is not closed');
			tokens.push({ type: 'text', value: unescape(m[1] == null ? m[2] : m[1]), line: line });
			index += m[0].length;
			continue;
		}

		m = read(REG_NAME, str, c === '#' ? (index + 1) : index);
		if (m) {
			tokens.push({ type: c === '#' ? 'tmp' : 'name', value: m[0].toLowerCase(), line: line });
			index += m[0].length + (c === '#' ? 1 : 0);
			continue;
		}

		m = read(REG_NUMBER, str, index);
		if (m) {
			index += m[0].length;
			if (read(REG_NAME, str, index))
				error(line, 'Invalid number');
			tokens.push({ type: 'number', value: m[0], line: line });
			continue;
		}

		m = read(REG_OPERATOR, str, index);
		if (m) {
			tokens.push({ type: 'operator', value: OPERATORS[m[0]] || m[0], line: line });
			index += m[0].length;
			continue;
		}

		if (!'()[]{},.'.includes(c))
			error(line, 'Unexpected character "' + String.fromCodePoint(str.codePointAt(index)) + '"');

		tokens.push({ type: c, value: c, line: line });
		index++;
	}

	return tokens;
}

function parsevalue(text) {
	if (REG_TEXTNUMBER.test(text))
		return parseFloat(text.replace(',', '.')) + '';
	switch (text.toLowerCase()) {
		case 'true':
		case 'yes':
			return 'true';
		case 'false':
		case 'no':
			return 'false';
	}
	return JSON.stringify(text);
}

function property(token) {
	if (FORBIDDEN.has(token.value))
		error(token.line, 'Property "' + token.value + '" is not allowed');
	return '.' + token.value;
}

function describe(token) {
	return token.type === 'end' ? 'end of the line' : ('"' + token.value + '"');
}

// Generates JavaScript, the output contains only known tokens
function generate(tokens, meta, isasync) {

	let builder = [];
	let conditions = [];
	let index = 0;

	let iskeyword = token => token.type === 'name' && KEYWORDS[token.value] === 1;

	// Reads one expression, "iscondition" changes "=" to "=="
	let expression = function(iscondition) {

		let output = [];
		let brackets = [];

		// {Number} 0: a value is expected, 1: a value, 2: a value which can be modified
		let state = 0;
		let token;

		for (; index < tokens.length; index++) {

			token = tokens[index];

			let next = tokens[index + 1] || { type: 'end' };
			let parent = brackets[brackets.length - 1];

			if (token.type === 'end') {
				if (parent && token.value === '\n')
					continue;
				break;
			}

			switch (token.type) {

				case 'name':

					if (token.value === 'and' || token.value === 'or') {
						if (!state)
							error(token.line, 'Unexpected ' + describe(token));
						output.push(token.value === 'and' ? '&&' : '||');
						state = 0;
						continue;
					}

					if (iskeyword(token)) {
						if (parent || !state)
							error(token.line, 'Unexpected ' + describe(token));
						return output.join(' ');
					}

					if (state)
						error(token.line, 'Unexpected ' + describe(token));

					// Key in the object
					if (parent && parent.iskey) {
						if (next.value !== ':')
							error(token.line, 'Invalid object');
						property(token);
						output.push('"' + token.value + '":');
						parent.iskey = false;
						index++;
						continue;
					}

					if (next.type === '(') {
						property(token);
						output.push((isasync ? '(await ' : '') + 'helpers.' + token.value + '.call(model' + ((tokens[index + 2] || next).type === ')' ? '' : ','));
						brackets.push({ type: ')', line: token.line, call: true });
						index++;
						continue;
					}

					if (typeof(VALUES[token.value]) === 'string' && next.type !== '.' && (iscondition || next.value !== '=')) {
						output.push(VALUES[token.value]);
						state = 1;
						continue;
					}

					output.push('model' + property(token));
					state = 2;
					break;

				case 'tmp':
					if (state)
						error(token.line, 'Unexpected "#' + token.value + '"');
					output.push('tmp' + property(token));
					state = 2;
					break;

				case 'text':
				case 'number':

					if (state)
						error(token.line, 'Unexpected ' + describe(token));

					if (parent && parent.iskey) {
						if (next.value !== ':')
							error(token.line, 'Invalid object');
						property(token);
						output.push(JSON.stringify(token.value) + ':');
						parent.iskey = false;
						index++;
						continue;
					}

					output.push(token.type === 'text' ? parsevalue(token.value) : token.value);
					state = 1;
					break;

				case '.':
					if (!state || next.type !== 'name')
						error(token.line, 'Unexpected "."');
					if ((tokens[index + 2] || next).type === '(')
						error(token.line, 'Method "' + next.value + '()" is not supported, use a helper');
					output.push(output.pop() + property(next));
					state = 2;
					index++;
					break;

				case '(':
				case '{':
					if (state || (parent && parent.iskey))
						error(token.line, 'Unexpected ' + describe(token));
					output.push(token.type);
					brackets.push({ type: BRACKETS[token.type], line: token.line, iskey: token.type === '{' });
					break;

				case '[':

					if (parent && parent.iskey)
						error(token.line, 'Invalid object');

					if (state) {
						// Index
						let dynamic = (next.type !== 'number' && next.type !== 'text') || (tokens[index + 2] || next).type !== ']';
						if (dynamic)
							meta.iskey = true;
						else
							property(next);
						output.push(dynamic ? '[key(' : '[');
						brackets.push({ type: ']', line: token.line, index: true, close: dynamic ? ')]' : ']' });
					} else {
						output.push('[');
						brackets.push({ type: ']', line: token.line });
					}

					state = 0;
					break;

				case ')':
				case ']':
				case '}':

					if (!parent || parent.type !== token.type)
						error(token.line, 'Unexpected ' + describe(token));

					// A value is missing, empty brackets are allowed only in helpers, arrays and objects
					if (!state && (parent.index || parent.next || (token.type === ')' && !parent.call) || (token.type === '}' && !parent.iskey) || !BRACKETS[tokens[index - 1].type]))
						error(token.line, 'Unexpected ' + describe(token));

					brackets.pop();
					output.push((parent.close || token.type) + (parent.call && isasync ? ')' : ''));
					state = parent.index ? 2 : 1;
					break;

				case ',':
					if (!parent || !state || parent.index || (parent.type === ')' && !parent.call))
						error(token.line, 'Unexpected ","');
					output.push(',');
					parent.next = true;
					parent.iskey = parent.type === '}';
					state = 0;
					break;

				case 'operator':

					if (parent && parent.iskey)
						error(token.line, 'Invalid object');

					if (state) {
						if (token.value === '++' || token.value === '--') {
							if (state !== 2)
								error(token.line, 'Unexpected ' + describe(token));
							output.push(token.value);
							state = 1;
							continue;
						}

						if (token.value === '!' || token.value === '~')
							error(token.line, 'Unexpected ' + describe(token));

						if (ASSIGN[token.value] === 1 && !(iscondition && token.value === '=') && state !== 2)
							error(token.line, 'Value can\'t be assigned');

						output.push(iscondition && token.value === '=' ? '==' : token.value);
						state = 0;
					} else if (UNARY[token.value] === 1)
						output.push(token.value);
					else
						error(token.line, 'Unexpected ' + describe(token));
					break;
			}
		}

		if (brackets.length)
			error(brackets[brackets.length - 1].line, 'Missing "' + brackets[brackets.length - 1].type + '"');

		if (output.length && !state)
			error((tokens[index - 1] || token).line, 'Expression is not complete');

		return output.join(' ');
	};

	let condition = function(token) {
		index++;
		let output = expression(true);
		if (!output)
			error(token.line, 'Condition is empty');
		return output;
	};

	while (index < tokens.length) {

		let token = tokens[index];

		if (token.type === 'end') {
			index++;
			continue;
		}

		if (iskeyword(token)) {

			let parent = conditions[conditions.length - 1];

			switch (token.value) {

				case 'return':
					index++;
					builder.push(('return ' + expression()).trim() + ';');
					break;

				case 'if':
					conditions.push({ line: token.line });
					builder.push('if(' + condition(token) + '){');
					break;

				case 'else':

					if (!parent || parent.iselse)
						error(token.line, 'Unexpected "else"');

					index++;
					token = tokens[index];

					if (token && token.type === 'name' && token.value === 'if')
						builder.push('}else if(' + condition(token) + '){');
					else {
						parent.iselse = true;
						builder.push('}else{');
					}
					break;

				case 'fi':
					if (!parent)
						error(token.line, 'Unexpected "fi"');
					conditions.pop();
					builder.push('}');
					index++;
					break;

				default:
					error(token.line, 'Unexpected ' + describe(token));
					break;
			}

		} else if (token.type === '{')
			error(token.line, 'Unexpected "{"');
		else
			builder.push(expression() + ';');
	}

	if (conditions.length)
		error(conditions[conditions.length - 1].line, 'Missing "FI"');

	return builder.join('\n');
}

exports.compile = function(str, nocompile, isasync) {

	let meta = {};
	let compiled = generate(tokenize(str), meta, isasync);

	if (meta.iskey)
		compiled = KEYFN + compiled;

	if (nocompile)
		return compiled;

	try {
		return new (isasync ? AsyncFunction : Function)('model', 'helpers', 'var tmp={};\n' + compiled);
	} catch (e) {
		throw new Error('Macro: ' + e.message);
	}
};
