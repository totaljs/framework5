// Total.js ViewEngine
// The MIT License
// Copyright 2014-2023 (c) Peter Širka <petersirka@gmail.com>

const REG_NOCOMPRESS = /@\{nocompress\s\w+}/gi;
const REG_TAGREMOVE = /[^>](\r)\n\s{1,}$/;
const REG_HELPERS = /helpers\.[a-z0-9A-Z_$]+\(.*?\)+/g;
const REG_CHECKCSS = /\.css(\s|\+)?/;
const REG_SPACES = /\s+/g;
const REG_PLACEHOLDER = /\u0001(\d+)\u0001/g;
const REG_JSON = /</g;
const VIEW_IF = { 'if ': 1, 'if(': 1 };

// The code is evaluated here, so it can't access to variables of the compiler
function evaluate($code, $cache) {
	return eval($code);
}

exports.compile = function(name, content, debug = true) {

	if (F.$events.$view) {
		let meta = { name: name, body: content, debug: debug };
		F.emit('$view', meta);
		content = meta.body;
	}

	// Numbers of lines are known only before the minification
	var lines = DEBUG ? findlines(content) : null;

	content = F.TMinificators.htmlremovecomments(content).ROOT();

	var nocompressHTML = false;
	var nocompressJS = false;
	var nocompressCSS = false;

	content = content.replace(REG_NOCOMPRESS, function(text) {

		var index = text.lastIndexOf(' ');
		if (index === -1)
			return '';

		switch (text.substring(index, text.length - 1).trim()) {
			case 'all':
				nocompressHTML = true;
				nocompressJS = true;
				nocompressCSS = true;
				break;
			case 'html':
				nocompressHTML = true;
				break;
			case 'js':
			case 'script':
			case 'javascript':
				nocompressJS = true;
				break;
			case 'css':
			case 'style':
				nocompressCSS = true;
				break;
		}

		return '';

	}).trim();

	if (!nocompressJS)
		content = F.TMinificators.htmljs(content);

	if (!nocompressCSS)
		content = F.TMinificators.htmlcss(content);

	if (!nocompressHTML)
		content = minify(content);

	var DELIMITER = '\'';
	var SPACE = ' ';
	var builder = 'var $EMPTY=\'\';var $length=0;var $source=null;var index=0;var $output=$EMPTY';
	var command = findcommand(content, 0);
	var isFirst = false;
	var cache = [];
	var cacheindex = new Map();
	var index = 0;
	var isCookie = false;

	function escaper(value) {

		var is = REG_TAGREMOVE.test(value);

		if (!isFirst) {
			isFirst = true;
			value = value.replace(/^\s+/, '');
		}

		if (!value)
			return '$EMPTY';

		if (!nocompressHTML && is)
			value += ' ';

		var txtindex = cacheindex.get(value);

		if (txtindex === undefined) {
			txtindex = cache.length;
			cache.push(value);
			cacheindex.set(value, txtindex);
		}

		return '$cache[' + txtindex + ']';
	}

	if (!command)
		builder += '+' + escaper(content);

	index = 0;

	var old = null;
	var newCommand = '';
	var loops = []; // names of variables in nested loops
	var tmp = '';
	var counter = 0;
	var functions = [];
	var functionNames = [];
	var isFN = false;
	var isSECTION = false;
	var isCOMPILATION = false;
	var builderTMP = '';
	var sectionName = '';
	var text;

	while (command) {

		if (!isCookie && command.command.includes('cookie'))
			isCookie = true;

		if (old) {
			text = content.substring(old.end + 1, command.beg);
			if (text) {
				if (parseplus(builder))
					builder += '+';
				builder += escaper(text);
			}
		} else {
			text = content.substring(0, command.beg);
			if (text) {
				if (parseplus(builder))
					builder += '+';
				builder += escaper(text);
			}
		}

		var cmd = content.substring(command.beg + 2, command.end).trim();

		var cmd8 = cmd.substring(0, 8);
		var cmd7 = cmd.substring(0, 7);

		if (cmd === 'continue' || cmd === 'break') {
			builder += ';' + cmd + ';';
			old = command;
			command = findcommand(content, command.end);
			continue;
		}

		// cmd = cmd.replace
		command.command = command.command.replace(REG_HELPERS, function(text) {
			var index = text.indexOf('(');
			return index === - 1 ? text : text.substring(0, index) + '.call(self' + (text.endsWith('()') ? ')' : ',' + text.substring(index + 1));
		});

		if (cmd[0] === '\'' || cmd[0] === '"') {
			if (cmd[1] === '%') {
				var t = F.config[cmd.substring(2, cmd.length - 1)];
				if (t != null)
					builder += '+' + JSON.stringify((t + '').safehtml());
			}
			//  else
			//	builder += '+' + DELIMITER + (new Function('self', 'return self.import(' + cmd[0] + '!' + cmd.substring(1) + ')'))(controller) + DELIMITER;
		} else if (cmd7 === 'compile' && cmd.lastIndexOf(')') === -1) {

			builderTMP = builder + '+(DEF.onViewCompile.call(self,\'' + (cmd8[7] === ' ' ? cmd.substring(8).trim() : '') + '\',';
			builder = '';
			sectionName = cmd.substring(8);
			isCOMPILATION = true;
			isFN = true;

		} else if (cmd8 === 'section ' && cmd.lastIndexOf(')') === -1) {
			builderTMP = builder;
			builder = '+(function(){var $output=$EMPTY';
			sectionName = cmd.substring(8);
			isSECTION = true;
			isFN = true;
		} else if (cmd7 === 'helper ') {

			builderTMP = builder;
			builder = 'function ' + cmd.substring(7).trim() + '{var $output=$EMPTY';
			isFN = true;
			functionNames.push(cmd.substring(7, cmd.indexOf('(', 7)).trim());

		} else if (cmd8 === 'foreach ') {

			counter++;

			if (cmd.includes('foreach var '))
				cmd = cmd.replace(' var ', SPACE);

			newCommand = (cmd.substring(8, cmd.indexOf(SPACE, 8)) || '').trim();
			loops.push(newCommand);
			index = cmd.trim().indexOf(SPACE, newCommand.length + 10);

			if (index === -1)
				index = cmd.indexOf('[', newCommand.length + 10);

			builder += '+(function(){var $source=' + cmd.substring(index).trim() + ';if(!($source instanceof Array))$source=self.ota($source);if(!$source.length)return $EMPTY;var $length=$source.length;var $output=$EMPTY;var index=0;for(var $i=0;$i<$length;$i++){index=$i;var ' + newCommand + '=$source[$i];$output+=$EMPTY';
		} else if (cmd === 'end') {

			if (isFN && counter <= 0) {
				counter = 0;

				if (isCOMPILATION) {
					builder = builderTMP + 'unescape($EMPTY' + builder + '),model) || $EMPTY)';
					builderTMP = '';
				} else if (isSECTION) {
					builder = builderTMP + builder + ';repository[\'section_' + sectionName + '\']=repository[\'section_' + sectionName + '\']?repository[\'section_' + sectionName + '\']+$output:$output;return $EMPTY})()';
					builderTMP = '';
				} else {
					builder += ';return $output;}';
					functions.push(builder);
					builder = builderTMP;
					builderTMP = '';
				}

				isSECTION = false;
				isCOMPILATION = false;
				isFN = false;

			} else {
				counter--;
				builder += '}return $output})()';
				loops.pop();
			}

		} else if (VIEW_IF[cmd.substring(0, 3)]) {
			builder += ';if (' + (cmd.substring(2, 3) === '(' ? '(' : '') + cmd.substring(3) + '){$output+=$EMPTY';
		} else if (cmd7 === 'else if') {
			builder += '} else if (' + cmd.substring(7) + ') {$output+=$EMPTY';
		} else if (cmd === 'else') {
			builder += '} else {$output+=$EMPTY';
		} else if (cmd === 'endif' || cmd === 'fi') {
			builder += '}$output+=$EMPTY';
		} else {
			tmp = prepare(command.command, loops, functionNames);
			if (tmp) {
				if (parseplus(builder))
					builder += '+';
				if (tmp.substring(1, 4) !== '@{-' && tmp.substring(0, 11) !== 'self.view')
					builder += trycatch(tmp, command.command, lines ? findline(lines, command.command) : 0);
				else
					builder += tmp;
			}
		}

		old = command;
		command = findcommand(content, command.end);
	}

	if (old) {
		text = content.substring(old.end + 1);
		if (text)
			builder += '+' + escaper(text);
	}

	if (!debug)
		builder = builder.replace(/(\+\$EMPTY\+)/g, '+').replace(/(\$output=\$EMPTY\+)/g, '$output=').replace(/(\$output\+=\$EMPTY\+)/g, '$output+=').replace(/(\}\$output\+=\$EMPTY)/g, '}').replace(/(\{\$output\+=\$EMPTY;)/g, '{').replace(/(\+\$EMPTY\+)/g, '+');

	var fn = ('(function(self){var model=self.model;var config=F.config;var ctrl=self.controller;var url=ctrl?.url;var query=ctrl?.query || EMPTYOBJECT,repository=self.repository,controller=self.controller,files=ctrl?.files || EMPTYARRAY,user=ctrl?.user,session=ctrl?.session,body=ctrl?.body,helpers=F.def.helpers,language=self.language || \'\'' + (isCookie ? ',cookie=name=>ctrl?ctrl.cookie(name):\'\'' : '') + ';' + (nocompressHTML ? 'if(ctrl)ctrl.response.minify=false;' : '') + functions.join('') + builder + ';return $output;})');
	try {
		fn = evaluate(fn, cache);
	} catch (e) {
		throw new Error(name + ': ' + (e.message + ''));
	}

	return fn;
};

function trycatch(value, command, line) {
	return DEBUG ? ('(function(){try{return ' + value + '}catch(e){throw new Error(unescape(\'' + escape(command) + '\') + \' - Line: ' + line + ' - \' + e.message.toString());}return $EMPTY})()') : value;
}

function parseplus(builder) {
	var c = builder[builder.length - 1];
	return c !== '!' && c !== '?' && c !== '+' && c !== '.' && c !== ':';
}

function prepare(command, loops, functions) {

	let a = command.indexOf('.');
	let b = command.indexOf('(');
	let c = command.indexOf('[');

	let max = [];
	let tmp = 0;

	if (a !== -1)
		max.push(a);

	if (b !== -1)
		max.push(b);

	if (c !== -1)
		max.push(c);

	let index = Math.min.apply(this, max);

	if (index === -1)
		index = command.length;

	let name = command.substring(0, index);
	if (loops.includes(name))
		return 'self.safehtml(' + command + ', 1)';

	if (name[0] === '!' && loops.includes(name.substring(1)))
		return 'self.safehtml(' + command.substring(1) + ')';

	switch (name) {

		case 'foreach':
		case 'end':
			return '';

		case 'section':
		case '!section':
			// A section holds rendered HTML, so "!" (raw output) changes nothing
			tmp = command.indexOf('(');
			return tmp === -1 ? '' : '(repository[\'section_' + command.substring(tmp + 1, command.length - 1).replace(/'|"/g, '') + '\'] || \'\')';

		case 'console':
		case 'print':
			return '(' + command + '?$EMPTY:$EMPTY)';

		case '!cookie':
			return 'self.safehtml(' + command + ')';

		case 'csrf':
			return '(controller?controller.csrf():$EMPTY)';

		case 'root':
			let r = F.config.$root;
			return '\'' + (r ? r.substring(0, r.length - 1) : r) + '\'';

		case 'CONF':
		case 'config':
		case 'controller':
		case 'FUNC':
		case 'MAIN':
		case 'model':
		case 'MODS':
		case 'query':
		case 'REPO':
		case 'repository':
		case 'session':
		case 'user':
			return isassign(command) ? ('self.set(' + command + ')') : ('self.safehtml(' + command + ', 1)');

		case 'body':
			return isassign(command) ? ('self.set(' + command + ')') : command.lastIndexOf('.') === -1 ? 'self.output' : ('self.safehtml(' + command + ', 1)');

		case 'break':
		case 'continue':
		case 'files':
		case 'helpers':
		case 'language':
		case 'mobile':
		case 'robot':
			return command;

		case 'cookie':
		case 'functions':
			return 'self.safehtml(' + command + ', 1)';

		case '!body':
		case '!CONF':
		case '!controller':
		case '!FUNC':
		case '!function':
		case '!model':
		case '!MODS':
		case '!query':
		case '!repository':
		case '!session':
		case '!user':
			return 'self.safehtml(' + command.substring(1) + ')';
		case 'hostname':
			return 'self.' + command;
		case 'href':
			return command.includes('(') ? ('self.' + command) : 'self.href()';
		case 'url':
			return 'self.' + command;
		case 'title':
		case 'description':
		case 'keywords':
		case 'author':
			return command.includes('(') ? ('self.' + command) : '((repository[\'' + command + '\'] || \'\') + \'\').safehtml()';
		case 'meta':
			return command.includes('(') ? ('self.' + command) : ('self.' + command + '()');
		case 'title2':
			return 'self.' + command;
		case 'version':
			return '\'?ts=\'+F.' + command;
		case '!title':
		case '!description':
		case '!keywords':
		case '!author':
			return '(repository[\'' + command.substring(1) + '\'] || \'\')';

		case 'place':
			return command.includes('(') ? ('self.' + command) : ('(repository[\'' + command + '\'] || \'\')');

		case 'import':
			return 'self.' + command + (command.includes('(') ? '' : '()');

		case 'index':
			return '(' + command + ')';

		case 'json':
		case 'json2':
		case 'helper':
		case 'view':
		case 'layout':
		case 'download':
		case 'selected':
		case 'disabled':
		case 'checked':
		case 'options':
		case 'readonly':
			return 'self.' + command;

		case 'now':
			return '(new Date()' + command.substring(3) + ')';

		default:
			return F.def.helpers[name] ? ('F.def.helpers.' + insertcall(command)) : ('self.safehtml(' + (!functions.includes(name) ? command[0] === '!' ? command.substring(1) + ')' : command + ', 1)' : command + ')'));
	}
}

function insertcall(command) {

	var beg = command.indexOf('(');
	if (beg === -1)
		return command;

	var length = command.length;
	var count = 0;

	for (var i = beg + 1; i < length; i++) {

		var c = command[i];

		if (c !== '(' && c !== ')')
			continue;

		if (c === '(') {
			count++;
			continue;
		}

		if (count > 0) {
			count--;
			continue;
		}

		var arg = command.substring(beg + 1);
		return command.substring(0, beg) + '.call(self' + (arg.length > 1 ? ',' + arg : ')');
	}

	return command;
}

// Is it an assignment? e.g. "repository.name = 'value'", "model.count++", "model.count += 1"
// Comparisons, arrow functions, texts and nested expressions aren't assignments
function isassign(value) {

	var length = value.length;
	var quote = '';
	var skip = 0;

	for (var i = 0; i < length; i++) {

		var c = value[i];

		if (quote) {
			if (c === '\\')
				i++;
			else if (c === quote)
				quote = '';
			continue;
		}

		switch (c) {
			case '\'':
			case '"':
			case '`':
				quote = c;
				continue;
			case '(':
			case '[':
			case '{':
				skip++;
				continue;
			case ')':
			case ']':
			case '}':
				skip--;
				continue;
		}

		if (skip)
			continue;

		var next = value[i + 1];

		if ((c === '+' || c === '-') && next === c)
			return true;

		if (c !== '=')
			continue;

		// ==, ===, =>
		if (next === '=' || next === '>') {
			while (value[i + 1] === '=' || value[i + 1] === '>')
				i++;
			continue;
		}

		// !=, <=, >= (but not <<=, >>=)
		var prev = value[i - 1];
		if (prev === '!' || ((prev === '<' || prev === '>') && value[i - 2] !== prev))
			continue;

		return true;
	}

	return false;
}

// Finds the end of the command: "index" is a position after "@{"
function findend(content, index) {

	var count = 0;

	for (var i = index; i < content.length; i++) {
		var c = content[i];
		if (c === '{')
			count++;
		else if (c === '}') {
			if (!count)
				return i;
			count--;
		}
	}

	return -1;
}

function findlines(content) {

	var arr = [];
	var line = 1;
	var last = 0;
	var command = findcommand(content, 0);

	while (command) {
		for (let i = last; i < command.beg; i++) {
			if (content[i] === '\n')
				line++;
		}
		last = command.beg;
		arr.push({ command: command.command.replace(REG_SPACES, ''), line: line });
		command = findcommand(content, command.end);
	}

	arr.index = 0;
	return arr;
}

// Commands are in the same order as in the source, but some of them can be missing (comments)
function findline(lines, command) {

	command = command.replace(REG_SPACES, '');

	for (let i = lines.index; i < lines.length; i++) {
		if (lines[i].command === command) {
			lines.index = i + 1;
			return lines[i].line;
		}
	}

	return lines.length ? lines[Math.min(lines.index, lines.length - 1)].line : 0;
}

function findcommand(content, index) {

	while (true) {

		index = content.indexOf('@{', index);

		if (index === -1)
			return null;

		var end = findend(content, index + 2);
		if (end === -1)
			return null;

		var command = content.substring(index + 2, end).trim();

		// @{{ SKIP }}
		if (command[0] !== '{')
			return { beg: index, end: end, command: command };

		index++;
	}
}

// Commands can't be changed by the minification, so they are replaced with placeholders
function minify(html) {

	var cache = [];
	var output = '';
	var last = 0;

	while (true) {

		var beg = html.indexOf('@{', last);
		if (beg === -1)
			break;

		var end;

		if (html.substring(beg, beg + 10) === '@{compile ') {
			end = html.indexOf('@{end}', beg + 6);
			if (end !== -1)
				end += 5;
		} else
			end = findend(html, beg + 2);

		if (end === -1)
			break;

		output += html.substring(last, beg) + '\u0001' + cache.length + '\u0001';
		cache.push(html.substring(beg, end + 1));
		last = end + 1;
	}

	html = F.TMinificators.html(output + html.substring(last));
	return html.replace(REG_PLACEHOLDER, (text, index) => cache[+index]);
}

function View(controller) {
	var self = this;
	self.controller = controller;
	self.language = controller?.language || '';
	self.repository = { layout: 'layout' };
	self.islayout = false;
	self.url = controller?.url || '';
	self.query = controller?.query || {};
}

View.prototype.ota = function(obj) {
	if (obj == null)
		return EMPTYARRAY;
	var output = [];
	for (var key in obj)
		output.push({ key: key, value: obj[key]});
	return output;
};

View.prototype.layout = function(value) {
	this.repository.layout = value;
	return '';
};

View.prototype.helper = function(name) {
	var helper = F.def.helpers[name];
	if (!helper)
		return '';

	var params = [];
	for (var i = 1; i < arguments.length; i++)
		params.push(arguments[i]);

	return helper.apply(this, params);
};

View.prototype.json = function(obj, id, beautify, replacer) {

	if (typeof(id) === 'boolean') {
		replacer = beautify;
		beautify = id;
		id = null;
	}

	if (typeof(beautify) === 'function') {
		replacer = beautify;
		beautify = false;
	}

	var value = beautify ? JSON.stringify(obj, replacer == true ? F.TUtils.json2replacer : replacer, 4) : JSON.stringify(obj, replacer == true ? F.TUtils.json2replacer : replacer);

	// The output is mostly used in <script>, so data can't contain any tag (it's still a valid JSON)
	if (value)
		value = value.replace(REG_JSON, '\\u003c');

	return id ? ('<script type="application/json" id="' + id + '">' + value + '</script>') : value;
};

View.prototype.view = function(name, model) {
	return this.render(name, model, true);
};

View.prototype.safehtml = function(value, escape) {
	value = value != null ? (value + '') : '';
	return escape && value ? value.safehtml() : value;
};

View.prototype.title = function(value) {
	this.repository.title = value;
	return '';
};

View.prototype.title2 = function(value) {
	var current = this.repository.title;
	if (value)
		this.repository.title = (current || '') + value;
	return '';
};

View.prototype.description = function(value) {
	this.repository.description = value;
	return '';
};

View.prototype.keywords = function(value) {
	this.repository.keywords = value instanceof Array ? value.join(', ') : value;
	return '';
};

View.prototype.meta = function() {

	let self = this;

	if (!arguments.length)
		return makehtmlmeta(self);

	if (arguments[0])
		self.repository.title = arguments[0];

	if (arguments[1])
		self.repository.description = arguments[1];

	if (arguments[2] && arguments[2].length)
		self.repository.keywords = arguments[2] instanceof Array ? arguments[2].join(', ') : arguments[2];

	if (arguments[3])
		self.repository.image = arguments[3];

	return '';
};

// @{href({ key1: 1, key2: 2 })}
// @{href('key', 'value')}
// @{href({ key1: 1, key2: 2 })}
// @{href('key', 'value')}
View.prototype.href = function(key, value) {

	var self = this;
	var query = self.query;

	if (!arguments.length) {
		let val = {};
		for (let m in query)
			val[encodeURIComponent(m)] = query[m];
		val = F.TUtils.toURLEncode(val);
		return val ? '?' + val : '';
	}

	if (!self.repository)
		self.repository = {};

	var type = typeof(key);
	var obj = {};

	if (type === 'string') {

		var cachekey = 'href_' + key;

		for (let i = 2; i < arguments.length; i++)
			cachekey += '&' + arguments[i];

		var str = self.repository[cachekey] || '';

		if (!str) {

			for (let key in query)
				obj[key] = query[key];

			for (let i = 2; i < arguments.length; i++)
				obj[arguments[i]] = undefined;

			obj[key] = '\0';

			for (let m in obj) {
				var val = obj[m];
				if (val !== undefined) {
					if (val instanceof Array) {
						for (let j = 0; j < val.length; j++)
							str += (str ? '&' : '') + encodeURIComponent(m) + '=' + (key === m ? '\0' : querystring_encode(val[j]));
					} else
						str += (str ? '&' : '') + encodeURIComponent(m) + '=' + (key === m ? '\0' : querystring_encode(val));
				}
			}
			self.repository[cachekey] = str;
		}

		str = str.replace('\0', querystring_encode(value, query[key], key));

		for (let i = 2; i < arguments.length; i++) {
			let beg = ('&' + str).indexOf('&' + encodeURIComponent(arguments[i]) + '=');
			if (beg === -1)
				continue;
			let end = str.indexOf('&', beg);
			str = end === -1 ? str.substring(0, beg ? beg - 1 : 0) : (str.substring(0, beg) + str.substring(end + 1));
		}

		return str ? ('?' + str) : '';
	}

	if (key) {
		for (let m in query)
			obj[encodeURIComponent(m)] = query[m];
		for (let m in key)
			obj[encodeURIComponent(m)] = key[m];
	}

	if (value != null)
		obj[key] = value;

	obj = F.TUtils.toURLEncode(obj);

	if (value === undefined && type === 'string')
		obj += (obj ? '&' : '') + key;

	return self.url + (obj ? '?' + obj : '');
};

function querystring_encode(value, def, key) {

	if (value instanceof Array) {
		var tmp = '';
		for (var i = 1; i < value.length; i++)
			tmp += (tmp ? '&' : '') + key + '=' + querystring_encode(value[i], def);
		return querystring_encode(value[0], def) + (tmp ? ('&' + tmp) : '');
	}

	return value != null ? value instanceof Date ? encodeURIComponent(value.format()) : typeof(value) === 'string' ? encodeURIComponent(value) : typeof(value) === 'object' ? encodeURIComponent(JSON.stringify(value)) : (value + '') : def ? querystring_encode(def, null, key) : '';
}

function makehtmlmeta(self) {

	var builder = '';
	var repo = self.repository;

	var title = '';

	if (repo.title)
		title = (repo.title + '').safehtml();

	if (title) {
		if (!F.config.$customtitles && self?.controller?.url !== '/')
			title += ' - ' + F.config.name;
	} else if (!title)
		title = F.config.name;

	builder += '<title>' + title + '</title>';

	if (repo.description)
		builder += '<meta name="description" content="' + (repo.description + '').safehtml() + '" />';

	if (repo.keywords)
		builder += '<meta name="keywords" content="' + (repo.keywords + '').safehtml() + '" />';

	if (repo.image) {
		repo.image += '';
		let tmp = repo.image.substring(0, 6);
		let src = tmp === 'http:/' || tmp === 'https:' || tmp.substring(0, 2) === '//' ? repo.image : self.controller ? self.controller.hostname(repo.image[0] === '/' ? repo.image : ('/' + repo.image)) : '';
		if (src) {
			src = src.safehtml();
			builder += '<meta property="og:image" content="' + src + '" /><meta name="twitter:image" content="' + src + '" />';
		}
	}

	return builder;
}

View.prototype.import = function() {

	let builder = '';
	let self = this;

	for (let m of arguments) {

		switch (m) {
			case 'meta':
				builder += makehtmlmeta(self);
				break;
			case 'head':
				builder += '';
				break;
			case 'favicon.ico':
			case 'favicon.png':
			case 'favicon.gif':
				let ext = m.substring(m.length - 3);
				if (ext === 'ico')
					ext = 'x-icon';
				builder += '<link rel="icon" href="' + F.virtualpath('/' + m) + '" type="image/' + ext + '" />';
				break;
			default:

				// merging
				let key = 'meta_' + m;
				let tmp = F.temporary.views[key];
				if (tmp != null) {
					builder += tmp;
					continue;
				}

				let version = '';

				if (m[0] === '@') {
					m = m.substring(1);
					version = '?ts=' + F.stamp;
				}

				if (m.includes('+')) {
					let iscss = REG_CHECKCSS.test(m);
					let key2 = 'file_' + HASH(m instanceof Array ? m.join('+') : m).toString(36);
					let filename = F.temporary.merged[key2];
					if (!filename) {
						filename = F.TUtils.random_string(10).toLowerCase();
						F.temporary.merged[key2] = filename;
					}
					let path = '/' + filename + '-min.' + (iscss ? 'css' : 'js');
					F.merge(path, m);
					if (iscss)
						tmp = '<link rel="stylesheet" href="' + F.virtualpath(path) + version + '" />';
					else
						tmp = '<scri' + 'pt src="' + F.virtualpath(path) + version + '"></scr' + 'ipt>';
				} else {
					let absolute = m[0] === '/';
					let key = absolute ? m : ('/' + m);
					if (REG_CHECKCSS.test(m)) {
						tmp = '<link rel="stylesheet" href="' + F.virtualpath(absolute ? m : ('/' + (F.routes.virtual[key] ? '' : 'css/') + m)) + version + '" />';
					} else {
						tmp = '<scri' + 'pt src="' + F.virtualpath(absolute ? m : ('/' + (F.routes.virtual[key] ? '' : 'js/') + m)) + version + '"></scr' + 'ipt>';
					}
				}

				F.temporary.views[key] = tmp;
				builder += tmp;
				break;
		}
	}

	return builder;
};

View.prototype.section = function(name, value, replace) {

	var key = 'section_' + name;
	var self = this;

	if (value == null)
		return self.repository[key];

	if (replace) {
		self.repository[key] = value;
		return self;
	}

	if (self.repository[key])
		self.repository[key] += value;
	else
		self.repository[key] = value;

	return self;
};

View.prototype.hostname = function(url) {
	var self = this;
	return self.controller ? self.controller.hostname(url == null ? self.controller.url : url) : (url || '');
};

View.prototype.set = function() {
	return '';
};

View.prototype.renderlayout = function(name, content) {
	let self = this;
	self.output = content;
	self.islayout = true;
	content = self.render(self.repository.layout);
	self.islayout = false;
	return content;
};

View.prototype.render = function(name, model, ispartial = false) {

	let self = this;
	let key = name + '_' + self.language;
	let fn = F.temporary.views[key];
	let content;

	self.model = model;

	if (!fn) {
		let path = name[0] === '#' ? F.path.plugins(name.substring(1) + '.html') : F.path.directory('views', name + '.html');
		content = F.translate(self.language, F.Fs.readFileSync(path, 'utf8'));
		fn = exports.compile(name, content, DEBUG);
		if (!DEBUG)
			F.temporary.views[key] = fn;
	}

	content = fn(self);

	if (!ispartial && !self.islayout && self.repository.layout) {
		// render layout
		self.output = content;
		self.islayout = true;
		content = self.render(self.repository.layout);
		self.islayout = false;
	}

	return content;
};

exports.View = View;