// Total.js HTML/JS/CSS minificators
// The MIT License
// Copyright 2016-2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const Vm = require('node:vm');
const REG_HTML_1 = /[\n\r\t]+/g;
const REG_HTML_2 = /\s{2,}/g;
const REG_HTML_4 = /\n\s{2,}./g;
const REG_HTML_5 = />\n\s{1,}</g;
const REG_HTML_6 = /[<\w"\u0080-\u07ff\u0400-\u04FF]+\s{2,}[\w\u0080-\u07ff\u0400-\u04FF>]+/;
const REG_HTML_9 = />\n\s+/g;
const REG_HTML_10 = /(\w|\W)\n\s+</g;
const REG_HTML_WIN = /\r/g;
const REG_CSS_PROTECT = /\/\*|["']|\\(?:[0-9a-f]{1,6}\s?|[^])|[@$]\{|\{\{[^{}\n;:]*\}\}|url\((?!\s*["'])/gi;
const REG_CSS_WORD = /[\w\-\u0080-\uffff]/;
const REG_CSS_NEWLINE = /\\\n/g;
const REG_CSS_SPACES = /\s+/g;
const REG_CSS_STATEMENT = /^@\{\s*(if|else|elseif|endif|fi|foreach|end|continue|break)\b/;
const REG_CSS_ALONE = /[ \t]*(\n\s*(?![\s{:,])|$)/y;
const REG_CSS_VARIABLE = /(?<=^|[;{}\s\u0002])(\$[\w-]+)\s*:([^;{}]*)(?:;|(?=\})|$)/g;
const REG_CSS_VARIABLE_USE = /(\$[\w-]+)(\s*\|\|\s*)?/g;
const REG_CSS_CUSTOM = /--[^\s:;{}>]+\s*:/y;
const REG_CSS_AT = /^@[\w-]*/;
const REG_CSS_COMMA = /\s*,\s*/g;
const REG_CSS_BRACKET_BEG = /\(\s+/g;
const REG_CSS_BRACKET_END = /\s+\)/g;
const REG_CSS_COMBINATOR = /(?<!\.)\s*([>+~])\s*/g;
const REG_CSS_COMBINATOR_BEG = /^[>+~]/;
const REG_CSS_COLON = /:\s+/g;
const REG_CSS_IMPORTANT = /\s*!\s*(important)/i;
const REG_CSS_FILTER = /filter$/i;
const REG_CSS_COLOR = /#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3(?:([0-9a-f])\4)?(?![\w-])/gi;
const REG_CSS_SIDES = /^(scroll-)?(margin|padding)$/i;
const REG_CSS_UNKNOWN = /[\u0003\u0004]|(var|env)\(/i;
const REG_CSS_ZERO = /^0[a-z]+$/i;
const REG_CSS_BEFORE = /[\s>+~(,]/;
const REG_CSS_COMPLEX = /^[a-z*]|[\s>+~]/i;
// Blocks which can contain rules
const REG_CSS_GROUP = /^@(media|supports|container|layer|starting-style|(-moz-)?document)$/;
// Blocks which don't depend on a parent selector
const REG_CSS_GLOBAL = /^@((-\w+-)?keyframes|font-face|font-feature-values|font-palette-values|property|counter-style|page|position-try|view-transition)$/;
const REG_CSS_MARK = /[\u0001\u0003\u0004](\d+)\u0002/g;
const REG_HTTPHTTPS = /^http(s)?:\/\//i;

// Keywords which can be followed by an expression, so "/" after them is a regular expression
const JS_KEYWORDS = new Set(['return', 'typeof', 'case', 'in', 'delete', 'void', 'throw', 'new', 'instanceof', 'do', 'else', 'yield', 'await']);
// A new line after these keywords ends the statement
const JS_RESTRICTED = new Set(['return', 'break', 'continue', 'throw', 'yield', 'async']);
// Keywords with "(...)" in front of a statement
const JS_CONTROL = new Set(['if', 'for', 'while', 'with']);
const JS_BLOCK = new Set(['else', 'do', 'try', 'finally']);

const JS_WORD = 1;
const JS_PUNCTUATOR = 2;
const JS_STRING = 3;
const JS_REGEXP = 4;
const JS_TEMPLATE = 5;

function isjsword(c) {
	return (c > 96 && c < 123) || (c > 64 && c < 91) || (c > 47 && c < 58) || c === 36 || c === 95 || c === 92 || (c > 127 && c !== 160 && c !== 0xFEFF && c !== 0x2028 && c !== 0x2029);
}

// Returns the end of the regular expression or "-1"
function jsregexp(value, index) {
	var isclass = false;
	for (let i = index + 1; i < value.length; i++) {
		let c = value.charCodeAt(i);
		if (c === 10 || c === 13)
			return -1;
		if (c === 92)
			i++;
		else if (c === 91)
			isclass = true;
		else if (c === 93)
			isclass = false;
		else if (c === 47 && !isclass) {
			i++;
			while (isjsword(value.charCodeAt(i)))
				i++;
			return i;
		}
	}
	return -1;
}

// Returns the end of the string or "-1"
function jsstring(value, index) {
	var quote = value.charCodeAt(index);
	for (let i = index + 1; i < value.length; i++) {
		let c = value.charCodeAt(i);
		if (c === 92) {
			// "\" + CRLF
			if (value.charCodeAt(i + 1) === 13 && value.charCodeAt(i + 2) === 10)
				i++;
			i++;
		} else if (c === quote)
			return i + 1;
		else if (c === 10 || c === 13)
			return -1;
	}
	return -1;
}

// Returns the end of the template literal's text: after "`" or after "${"
function jstemplate(value, index) {
	for (let i = index; i < value.length; i++) {
		let c = value.charCodeAt(i);
		if (c === 92)
			i++;
		else if (c === 96)
			return i + 1;
		else if (c === 36 && value.charCodeAt(i + 1) === 123)
			return i + 2;
	}
	return value.length;
}

function minifyjs(value) {

	var output = [];
	var length = value.length;
	var index = 0;
	var brackets = []; // opened brackets
	var type = 0; // type of the last token
	var last = ''; // the last token
	var prev = ''; // the token before the last token
	var regexp = true; // can be the next "/" a regular expression?
	var control = false; // is the last ")" the end of "if (...)", "for (...)", ...?
	var space = false;
	var line = false;
	var variable = -1; // depth of the last "var" which can be joined with the next one

	// Hashbang
	if (value[0] === '#' && value[1] === '!') {
		index = value.indexOf('\n');
		if (index === -1)
			return value;
		output.push(value.substring(0, ++index));
	}

	while (index < length) {

		let c = value.charCodeAt(index);

		// White-spaces
		if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) {
			line = true;
			index++;
			continue;
		}

		if (c === 32 || c === 9 || c === 11 || c === 12 || c === 160 || c === 0xFEFF) {
			space = true;
			index++;
			continue;
		}

		let n = value.charCodeAt(index + 1);

		// Comments
		if (c === 47 && n === 47) {
			while (index < length) {
				c = value.charCodeAt(index);
				if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029)
					break;
				index++;
			}
			continue;
		}

		if (c === 47 && n === 42) {
			let end = value.indexOf('*/', index + 2);
			if (end === -1)
				break;
			let comment = value.substring(index, end);
			if (comment.indexOf('\n') !== -1 || comment.indexOf('\r') !== -1)
				line = true;
			space = true;
			index = end + 2;
			continue;
		}

		// Tokens
		let beg = index;
		let current = JS_PUNCTUATOR;

		if (isjsword(c) || (c === 46 && n > 47 && n < 58)) {
			current = JS_WORD;
			index++;
			// A number can contain "."
			let isnumber = c === 46 || (c > 47 && c < 58);
			while (index < length) {
				c = value.charCodeAt(index);
				if (isjsword(c) || (isnumber && c === 46))
					index++;
				else
					break;
			}
		} else if (c === 34 || c === 39) {
			index = jsstring(value, index);
			if (index === -1)
				index = beg + 1;
			else
				current = JS_STRING;
		} else if (c === 96) {
			current = JS_TEMPLATE;
			index = jstemplate(value, index + 1);
		} else if (c === 125 && brackets.length && brackets[brackets.length - 1].template) {
			// The next text of the template literal
			variable = brackets.pop().variable;
			current = JS_TEMPLATE;
			index = jstemplate(value, index + 1);
		} else if (c === 47 && regexp && (index = jsregexp(value, index)) !== -1) {
			current = JS_REGEXP;
		} else
			index = beg + ((c === 43 || c === 45) && n === c ? 2 : 1);

		let token = value.substring(beg, index);
		let first = token.charCodeAt(0);
		let iscontinue = current === JS_TEMPLATE && first === 125;

		// A separator between tokens
		if (type && (line || space) && !iscontinue) {

			let end = last.charCodeAt(last.length - 1);
			let separator = '';

			if (line) {
				// A new line can end the statement
				let isend = type === JS_WORD ? !(JS_BLOCK.has(last) && prev !== '.') : type === JS_PUNCTUATOR ? ((end === 41 && !control) || end === 93 || end === 125 || last === '++' || last === '--') : !(type === JS_TEMPLATE && end === 123);
				let isbeg = (current === JS_WORD) || current === JS_STRING || first === 123 || first === 33 || first === 126 || first === 35 || first === 64 || token === '++' || token === '--';
				if ((isend && isbeg) || (type === JS_WORD && JS_RESTRICTED.has(last) && prev !== '.'))
					separator = '\n';
			}

			if (!separator) {
				if (type === JS_WORD || type === JS_REGEXP) {
					// "1 .toString()"
					if (current === JS_WORD || first === 35 || (first === 46 && end > 47 && end < 58))
						separator = ' ';
				} else if (type === JS_PUNCTUATOR) {
					// "+ +", "- --", "/ /a/", "< !--", "-- >"
					if ((end === first && (first === 43 || first === 45 || first === 47)) || (end === 60 && first === 33) || (end === 45 && first === 62))
						separator = ' ';
				}
				if (first === 47 && end === 47)
					separator = ' ';
			}

			separator && output.push(separator);

			// The statement could end
			if (separator === '\n' && variable === brackets.length)
				variable = -1;
		}

		let depth = brackets.length;

		// "var a = 1; var b = 2;" --> "var a=1,b=2;"
		if (token === 'var' && last === ';' && variable === depth) {
			output.pop();
			output.push(',');
			type = JS_PUNCTUATOR;
			prev = last;
			last = ',';
			space = line = false;
			regexp = true;
			// White-spaces after "var" aren't needed
			continue;
		}

		if (current === JS_WORD) {
			if (token === 'var' && last !== '.')
				variable = !last || last === ';' || last === '{' || last === '}' || (line && !control && !JS_BLOCK.has(last)) ? depth : -1;
			else if (last === ';' && variable === depth)
				variable = -1;
			regexp = JS_KEYWORDS.has(token) && last !== '.';
		} else if (current !== JS_PUNCTUATOR) {
			if (last === ';' && variable === depth)
				variable = -1;
			regexp = false;
			if (current === JS_TEMPLATE && token.charCodeAt(token.length - 1) === 123 && token.charCodeAt(token.length - 2) === 36) {
				brackets.push({ template: true, variable: variable });
				variable = -1;
				regexp = true;
			}
		} else {

			if (last === ';' && variable === depth)
				variable = -1;

			let iscontrol = false;
			regexp = true;

			if (first === 40) {
				brackets.push({ control: type === JS_WORD && JS_CONTROL.has(last) && prev !== '.', variable: variable });
				variable = -1;
			} else if (first === 91) {
				brackets.push({ variable: variable });
				variable = -1;
			} else if (first === 123) {
				// An object: "/" after it is a division
				brackets.push({ object: type === JS_PUNCTUATOR ? (last !== ')' && last !== ';' && last !== '{' && last !== '}' && !(last === '>' && prev === '=')) : (type === JS_WORD && last === 'return'), variable: variable });
				variable = -1;
			} else if (first === 41 || first === 93 || first === 125) {
				let bracket = brackets.pop();
				variable = bracket ? bracket.variable : -1;
				if (first === 41)
					regexp = iscontrol = !!(bracket && bracket.control);
				else if (first === 93)
					regexp = false;
				else {
					regexp = !(bracket && bracket.object);
					// The last semicolon in the block is not needed, but "for(;;);" and "else;" need it
					if (last === ';' && !control && prev !== 'else' && prev !== ':')
						output.pop();
				}
			} else if (token === '++' || token === '--')
				regexp = false;

			// ";" keeps the information about the last ")"
			if (first !== 59)
				control = iscontrol;
		}

		if (current !== JS_PUNCTUATOR)
			control = false;

		output.push(token);
		prev = last;
		last = token;
		type = current;
		space = line = false;
	}

	return output.join('').trim();
}

function isvalidjs(value) {
	try {
		new Vm.Script(value);
		return true;
	} catch {
		return false;
	}
}

exports.js = function(value) {

	var output = minifyjs(value);

	// The original code is returned if the minificator broke it.
	// Code which is not valid before the minification can't be compared (ES modules or a view engine markup in the code).
	return isvalidjs(output) || !isvalidjs(value) ? output : value;
};

exports.css = function(value) {

	if (!value)
		return '';

	try {
		return minifycss(value);
	} catch (e) {
		F.error(new Error('CSS compiler error: ' + e.message));
		return value;
	}
};

exports.html = function(html, ischunk) {

	html = exports.htmlremovecomments(html.replace(REG_HTML_WIN, ''));

	var tags = ['script', 'textarea', 'pre', 'code', 'readme'];
	var id = '[' + new Date().getTime() + ']#';
	var cache = {};
	var indexer = 0;
	var length = tags.length;
	var chars = 65;
	var tagBeg, tagEnd, beg, end, len, key, value;

	for (var i = 0; i < length; i++) {
		var o = tags[i];

		tagBeg = '<' + o;
		tagEnd = '</' + o;

		beg = html.indexOf(tagBeg);
		end = 0;
		len = tagEnd.length;

		while (beg !== -1) {

			end = html.indexOf(tagEnd, beg + 3);
			if (end === -1) {
				if (ischunk)
					end = html.length;
				else
					break;
			}

			key = id + (indexer++) + String.fromCharCode(chars++);
			if (chars > 90)
				chars = 65;

			value = html.substring(beg, end + len);

			if (!i) {
				end = value.indexOf('>');
				len = value.indexOf('type="text/template"');

				if (len < end && len !== -1) {
					beg = html.indexOf(tagBeg, beg + tagBeg.length);
					continue;
				}

				len = value.indexOf('type="text/html"');

				if (len < end && len !== -1) {
					beg = html.indexOf(tagBeg, beg + tagBeg.length);
					continue;
				}

				len = value.indexOf('type="text/ng-template"');

				if (len < end && len !== -1) {
					beg = html.indexOf(tagBeg, beg + tagBeg.length);
					continue;
				}
			}

			cache[key] = value;
			html = replacer(html, value, key);
			beg = html.indexOf(tagBeg, beg + tagBeg.length);
		}
	}

	while (true) {
		if (!REG_HTML_6.test(html))
			break;
		html = html.replace(REG_HTML_6, text => text.replace(/\s+/g, ' '));
	}

	for (let k in cache)
		html = replacer(html, k, cache[k]);

	return exports.htmlcss(exports.htmljs(html));
};

exports.htmlremovecomments = function(value) {
	var tagBeg = '<!--';
	var tagEnd = '-->';
	var beg = value.indexOf(tagBeg);
	var end = 0;

	while (beg !== -1) {
		end = value.indexOf(tagEnd, beg + 4);

		if (end === -1)
			break;

		var comment = value.substring(beg, end + 3);
		if (comment.indexOf('[if') !== -1 || comment.indexOf('[endif') !== -1) {
			beg = value.indexOf(tagBeg, end + 3);
		} else {
			value = replacer(value, comment, '');
			beg = value.indexOf(tagBeg, beg);
		}
	}
	return value;
};

exports.merge = async function(filename, filenames, minify) {

	// @filename {String/Boolean}

	var isbuffer = false;
	var writer = null;

	if (typeof(filename) === 'string') {
		writer = F.Fs.createWriteStream(filename);
	} else {
		writer = [];
		isbuffer = true;
	}

	for (let i = 0; i < filenames.length; i++) {

		let path = filenames[i];
		let response = '';

		if (REG_HTTPHTTPS.test(path))
			response = await mergedownload(path, minify);
		else
			response = await mergefile(path, minify);

		if (DEBUG)
			mergedebug(writer, path, response.ext, i);

		if (response.body) {
			if (isbuffer)
				writer.push(Buffer.from(response.body, 'utf8'));
			else
				writer.write(response.body, 'utf8');
		}
	}

	if (isbuffer)
		return Buffer.concat(writer);

	writer.end();
	return filename;
};

function mergedebug(writer, filename, ext, index) {

	if (filename.substring(0, F.directory.length) === F.directory)
		filename = filename.substring(F.directory.length);

	var plus = '===========================================================================================';
	var beg = ext === 'js' ? '/*\n' : ext === 'css' ? '/*!\n' : '<!--\n';
	var end = ext === 'js' || ext === 'css' ? '\n */' : '\n-->';
	var mid = ext !== 'html' ? ' * ' : ' ';
	var line = (index > 0 ? '\n\n' : '') + beg + mid + plus + '\n' + mid + 'MERGED: ' + filename + '\n' + mid + plus + end + '\n\n';

	if (writer instanceof Array)
		writer.push(Buffer.from(line, 'utf8'));
	else
		writer.write(line, 'utf8');
}

async function mergedownload(url, minify = true) {
	return new Promise(function(resolve) {
		var opt = {};
		opt.method = 'GET';
		opt.url = url;
		opt.callback = function(err, response) {

			if (err) {
				resolve('');
				F.error(err, 'total5/minificators/merge');
				return;
			}

			var index = url.lastIndexOf('?');
			var ext = '';

			if (index !== -1)
				url = url.substring(0, index);

			url = url.toLowerCase();

			var isminified = (/(-|_|@|.)min(.|@|-|_)/).test(url);

			index = url.lastIndexOf('.');

			if (index !== -1) {
				ext = url.substring(index + 1);
				index = ext.indexOf('?');
				if (index !== -1)
					ext = ext.substring(0, index);
				ext = ext.toLowerCase();
			}

			var output = { ext: ext };

			response.body = response.body.ROOT();

			if (minify && !isminified) {
				switch (ext) {
					case 'js':
						output.body = exports.js(response.body);
						resolve(output);
						return;
					case 'css':
						output.body = exports.css(response.body);
						resolve(output);
						return;
					case 'html':
						output.body = exports.html(response.body);
						resolve(output);
						return;
				}
			}

			output.body = response.body;
			resolve(output);
		};

		F.TUtils.request(opt);
	});
}

async function mergefile(filename, minify) {

	return new Promise(function(resolve) {

		F.Fs.readFile(filename, 'utf8', function(err, response) {

			if (err) {
				resolve('');
				F.error(err, 'total5/minificators/merge');
				return;
			}

			var isminified = (/(-|_|@|.)min(-|_|@|.)/).test(filename);
			var index = filename.lastIndexOf('.');
			var ext = '';

			if (index !== -1) {
				ext = filename.substring(index + 1);
				index = ext.indexOf('?');
				if (index !== -1)
					ext = ext.substring(0, index);
				ext = ext.toLowerCase();
			}

			if (minify === undefined)
				minify = !!F.config['$minify' + ext];

			var output = { ext: ext };

			response = response.ROOT();

			if (minify && !isminified) {
				switch (ext) {
					case 'js':
						output.body = exports.js(response);
						resolve(output);
						return;
					case 'css':
						output.body = exports.css(response);
						resolve(output);
						return;
					case 'html':
						output.body = exports.html(response);
						resolve(output);
						return;
				}
			}

			output.body = response;
			resolve(output);
		});

	});
}

function cssmarkup(value, index) {
	// index points to the first character after the opening bracket
	var line = value.indexOf('\n', index);
	var end = line === -1 ? value.length : line;
	var count = 1;
	var quote = '';

	for (var i = index; i < end; i++) {
		var c = value[i];
		if (quote) {
			if (c === '\\')
				i++;
			else if (c === quote)
				quote = '';
		} else if (c === '"' || c === '\'')
			quote = c;
		else if (c === '{')
			count++;
		else if (c === '}' && !--count)
			return i + 1;
	}

	return value.indexOf('}', index) + 1;
}

function cssstring(value, index) {
	var quote = value[index++];
	while (index < value.length) {
		var c = value[index++];
		if (c === quote || c === '\n')
			break;
		if (c === '\\')
			index++;
		else if (c === '@' && value[index] === '{')
			index = cssmarkup(value, index + 1) || index;
	}
	return Math.min(index, value.length);
}

function cssurl(value, index) {
	while (index < value.length) {
		var c = value[index++];
		if (c === ')')
			return index;
		if (c === '\\')
			index++;
		else if (c === '@' && value[index] === '{')
			index = cssmarkup(value, index + 1) || index;
	}
	return 0;
}

// Removes comments and replaces parts which can't be changed (strings, URL addresses, escaped chars and a view engine markup) with marks:
// \u0001<index>\u0002 a text, \u0003<index>\u0002 a view engine statement and \u0004<index>\u0002 a view engine value
function cssprotect(value, kept) {

	var output = '';
	var beg = 0;
	var match;

	REG_CSS_PROTECT.lastIndex = 0;

	while ((match = REG_CSS_PROTECT.exec(value))) {

		var index = match.index;
		var text = match[0];
		var type = '\u0001';
		var end = index + text.length;

		if (text === '/*') {
			end = value.indexOf('*/', end) + 2;
			if (end === 1)
				end = value.length;
			output += value.substring(beg, index);
			if (REG_CSS_WORD.test(value[index - 1]) && REG_CSS_WORD.test(value[end]))
				output += ' ';
			beg = REG_CSS_PROTECT.lastIndex = end;
			continue;
		}

		if (text === '"' || text === '\'') {
			end = cssstring(value, index);
			text = value.substring(index, end).replace(REG_CSS_NEWLINE, '');
		} else if (text[0] === '\\') {
			text = text.replace(REG_CSS_SPACES, ' ');
		} else if (text === '@{' || text === '${') {
			end = cssmarkup(value, end);
			// Not closed
			if (!end)
				continue;
			text = value.substring(index, end);
			type = REG_CSS_STATEMENT.test(text) ? '\u0003' : '\u0004';
		} else if (text[0] === '{') {
			type = '\u0004';
		} else {
			// url(
			end = REG_CSS_WORD.test(value[index - 1]) ? 0 : cssurl(value, end);
			if (!end)
				continue;
			text = 'url(' + value.substring(index + 4, end - 1).trim() + ')';
		}

		output += value.substring(beg, index) + type + kept.length + '\u0002';
		kept.push(text);
		beg = REG_CSS_PROTECT.lastIndex = end;
	}

	return beg ? (output + value.substring(beg)) : value;
}

function cssvariables(value) {

	var variables = {};

	value = value.replace(REG_CSS_VARIABLE, function(text, key, val) {
		variables[key] = { value: val.trim() };
		return '';
	});

	return cssvariablesreplace(value, variables);
}

function cssvariable(variables, key) {

	var item = variables[key];
	if (!item || item.busy)
		return '';

	// A variable can contain other variables
	if (!item.ready) {
		item.busy = true;
		item.value = cssvariablesreplace(item.value, variables);
		item.busy = false;
		item.ready = true;
	}

	return item.value;
}

function cssvariablesreplace(value, variables) {

	var output = '';
	var beg = 0;
	var match;
	var reg = new RegExp(REG_CSS_VARIABLE_USE);

	while ((match = reg.exec(value))) {

		var end = match.index + match[0].length;
		var val = cssvariable(variables, match[1]);

		// Default value: $name || value
		if (match[2]) {
			var def = cssdefault(value, end);
			if (!val)
				val = cssvariablesreplace(value.substring(end, def), variables);
			end = def;
		}

		if (val) {
			output += value.substring(beg, match.index) + val;
			beg = end;
		}

		reg.lastIndex = end;
	}

	return output + value.substring(beg);
}

function cssdefault(value, index) {

	// The default value can contain commas, but not in the brackets: rgba($a||0,1)
	var nested = false;
	for (var i = index - 1, count = 0; i >= 0; i--) {
		var p = value[i];
		if (p === ';' || p === '{' || p === '}')
			break;
		if (p === ')')
			count++;
		else if (p === '(' && --count < 0) {
			nested = true;
			break;
		}
	}

	var depth = 0;

	while (index < value.length) {
		var c = value[index];
		if (c === ';' || c === '{' || c === '}' || c === '!')
			break;
		if (c === '(')
			depth++;
		else if (c === ')') {
			if (!depth)
				break;
			depth--;
		} else if (!depth && ((c === ',' && nested) || (value.charCodeAt(index) < 33 && value.charCodeAt(index) > 8 && value[index - 1] !== ',')))
			break;
		index++;
	}

	return index;
}

function cssparse(value) {

	// Types of items:
	// 1: view engine markup
	// 2: declaration or statement
	// 3: block

	var root = [];
	var items = root;
	var stack = [];
	var length = value.length;
	var index = 0;

	while (index < length) {

		var c = value[index];
		var code = value.charCodeAt(index);

		if (c === ';' || code === 32 || (code > 8 && code < 14)) {
			index++;
			continue;
		}

		if (c === '}') {
			index++;
			if (stack.length)
				items = stack.pop();
			else
				items.push({ type: 1, value: c });
			continue;
		}

		if (code === 3 || code === 4) {
			var end = value.indexOf('\u0002', index) + 1;
			REG_CSS_ALONE.lastIndex = end;
			if (code === 3 || REG_CSS_ALONE.test(value)) {
				items.push({ type: 1, value: value.substring(index, end) });
				index = end;
				continue;
			}
		}

		var beg = index;
		var depth = 0;

		REG_CSS_CUSTOM.lastIndex = index;
		var iscustom = REG_CSS_CUSTOM.test(value);

		while (index < length) {
			c = value[index];
			if (c === '(' || c === '[')
				depth++;
			else if (c === ')' || c === ']')
				depth--;
			else if (c === '{') {
				if (!iscustom)
					break;
				depth++;
			} else if (c === '}') {
				if (!iscustom || depth < 1)
					break;
				depth--;
			} else if (c === ';' && depth < 1)
				break;
			index++;
		}

		var text = value.substring(beg, index).trim();
		if (!text && c !== '{')
			continue;

		if (c === '{' && index < length) {
			var item = { type: 3, items: [] };
			item.at = text[0] === '@' ? text.match(REG_CSS_AT)[0].toLowerCase() : '';
			item.name = item.at ? cssprelude(text) : cssselector(text);
			items.push(item);
			stack.push(items);
			items = item.items;
			index++;
		} else
			items.push({ type: 2, value: text[0] === '@' ? cssprelude(text) : cssdeclaration(text) });
	}

	// Blocks without the closing bracket
	if (stack.length) {
		root.isopen = true;
		stack.push(items);
		for (var i = 0; i < stack.length - 1; i++)
			stack[i][stack[i].length - 1].isopen = true;
	}

	return root;
}

function csssplit(value, separator) {

	if (value.indexOf(separator) === -1)
		return [value];

	var arr = [];
	var depth = 0;
	var beg = 0;

	for (var i = 0; i < value.length; i++) {
		var c = value[i];
		if (c === '(' || c === '[')
			depth++;
		else if (c === ')' || c === ']')
			depth--;
		else if (c === separator && depth < 1) {
			arr.push(value.substring(beg, i));
			beg = i + 1;
		}
	}

	arr.push(value.substring(beg));
	return arr;
}

function cssspaces(value) {
	return value.replace(REG_CSS_SPACES, ' ').replace(REG_CSS_COMMA, ',').replace(REG_CSS_BRACKET_BEG, '(').replace(REG_CSS_BRACKET_END, ')');
}

function cssselector(value) {
	return cssspaces(value).replace(REG_CSS_COMBINATOR, '$1');
}

function cssprelude(value) {
	return cssspaces(value).replace(REG_CSS_COLON, ':');
}

function cssdeclaration(value) {

	var index = value.indexOf(':');
	if (index === -1)
		return cssspaces(value);

	var name = value.substring(0, index).trim();
	var val = cssspaces(value.substring(index + 1).trim());

	// Custom properties can contain anything, an empty value must contain a space
	if (name[0] === '-' && name[1] === '-')
		return name + ':' + (val || ' ');

	val = val.replace(REG_CSS_IMPORTANT, '!$1');

	if (val.indexOf('#') !== -1 && !REG_CSS_FILTER.test(name))
		val = val.replace(REG_CSS_COLOR, '#$1$2$3$4');

	return name + ':' + (REG_CSS_SIDES.test(name) ? csssides(val) : val);
}

// margin, padding
function csssides(value) {

	// Values from the view engine and custom properties are not known
	if (REG_CSS_UNKNOWN.test(value))
		return value;

	var important = '';
	var index = value.indexOf('!');

	if (index !== -1) {
		important = value.substring(index);
		value = value.substring(0, index);
	}

	var arr = csssplit(value, ' ');

	for (var i = 0; i < arr.length; i++) {
		if (REG_CSS_ZERO.test(arr[i]))
			arr[i] = '0';
	}

	// 20px 30px 10px 30px --> 20px 30px 10px
	if (arr.length === 4 && arr[1] === arr[3])
		arr.pop();

	// 20px 30px 20px --> 20px 30px
	if (arr.length === 3 && arr[0] === arr[2])
		arr.pop();

	// 20px 20px --> 20px
	if (arr.length === 2 && arr[0] === arr[1])
		arr.pop();

	return arr.join(' ') + important;
}

// Joins selectors of the parent with nested selectors
function cssjoin(parents, value) {

	var children = csssplit(value, ',');

	// A protection against a huge output
	if (parents.length > 1 && parents.length * children.length > 500)
		parents = [':is(' + parents.join(',') + ')'];

	var output = [];

	for (var child of children) {
		var isnested = child.indexOf('&') !== -1 && !REG_CSS_COMBINATOR_BEG.test(child);
		for (var parent of parents) {
			var val = child.indexOf('&') === -1 ? child : child.replace(/&/g, function(text, index) {
				// "div&" can't be joined as a text with a tag or with more elements
				var isjoined = index && !REG_CSS_BEFORE.test(child[index - 1]);
				return isjoined && REG_CSS_COMPLEX.test(parent) ? (':is(' + parent + ')') : parent;
			});
			output.push(isnested ? val : (parent + (REG_CSS_COMBINATOR_BEG.test(child) ? '' : ' ') + val));
		}
	}

	return output;
}

function cssbody(items) {
	var output = '';
	for (var i = 0; i < items.length; i++) {
		var item = items[i];
		if (item.type === 3)
			output += item.name + '{' + cssbody(item.items) + (item.isopen ? '' : '}');
		else
			output += item.value + (item.type === 2 && i < items.length - 1 ? ';' : '');
	}
	return output;
}

function cssrules(items, parents) {

	var output = '';
	var run = [];
	var name = parents ? parents.join(',') : '';

	var flush = function() {
		if (run.length)
			output += name ? (name + '{' + run.join(';') + '}') : (run.join(';') + ';');
		run = [];
	};

	for (var item of items) {

		if (item.type === 2) {
			run.push(item.value);
			continue;
		}

		flush();

		if (item.type === 1) {
			output += item.value;
		} else if (REG_CSS_GROUP.test(item.at)) {
			output += item.name + '{' + cssrules(item.items, parents) + '}';
		} else if (item.at) {
			var body = item.name + '{' + (item.at === '@scope' ? cssrules(item.items) : cssbody(item.items)) + '}';
			output += name && !REG_CSS_GLOBAL.test(item.at) ? (name + '{' + body + '}') : body;
		} else {
			var selectors = parents ? cssjoin(parents, item.name) : null;
			if (item.items.some(n => n.type === 3))
				output += cssrules(item.items, selectors || csssplit(item.name, ','));
			else
				output += (selectors ? selectors.join(',') : item.name) + '{' + cssbody(item.items) + '}';
		}
	}

	flush();
	return output;
}

function minifycss(value) {

	var kept = [];

	if (value.indexOf('\r') !== -1)
		value = value.replace(/\r\n?/g, '\n');

	value = cssprotect(value, kept);

	if (value.indexOf('$') !== -1)
		value = cssvariables(value);

	var items = cssparse(value);

	// Nested rules can't be unwrapped if a closing bracket is missing
	value = items.isopen ? cssbody(items) : cssrules(items);
	return kept.length ? value.replace(REG_CSS_MARK, (text, index) => kept[index]) : value;
}

exports.htmljs = function(html, index = 0) {

	if (!F.config.$minifyjs)
		return html;

	var strFrom = '<script type="text/javascript">';
	var strTo = '</script>';

	var indexBeg = html.indexOf(strFrom, index);
	if (indexBeg === -1) {
		strFrom = '<script>';
		indexBeg = html.indexOf(strFrom, index);
		if (indexBeg === -1)
			return html;
	}

	var indexEnd = html.indexOf(strTo, indexBeg + strFrom.length);
	if (indexEnd === -1)
		return html;

	var js = html.substring(indexBeg, indexEnd + strTo.length).trim();
	var beg = html.indexOf(js);
	if (beg === -1)
		return html;

	var val = js.substring(strFrom.length, js.length - strTo.length).trim();
	var compiled = exports.js(val);
	html = replacer(html, js, strFrom + compiled.trim() + strTo.trim());
	return exports.htmljs(html, indexBeg + compiled.length + 9);
};

exports.htmlcss = function(html, index = 0) {

	if (!F.config.$minifycss)
		return html;

	var output = '';
	var beg = 0;

	while (true) {

		index = html.indexOf('<style', index);
		if (index === -1)
			break;

		var css = html.indexOf('>', index + 6) + 1;
		if (!css)
			break;

		var end = html.indexOf('</style>', css);
		if (end === -1)
			break;

		output += html.substring(beg, css) + exports.css(html.substring(css, end)).trim();
		beg = end;
		index = end + 8;
	}

	return beg ? (output + html.substring(beg)) : html;
};

function replacer(str, find, text) {
	var beg = str.indexOf(find);
	return beg === -1 ? str : (str.substring(0, beg) + text + str.substring(beg + find.length));
}