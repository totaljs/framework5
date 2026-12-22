// Total.js HTML Parser
// The MIT License
// Copyright 2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const REG_SPACE = /\s+/;
const REG_STYLE = /(?:[^;("']|\([^)]*\)|"[^"]*"|'[^']*'|[("'])+/g;
const REG_QUOT = /&quot;/g;
const REG_QUOTES = /"/g;

const BLOCK = { DIV: 1, P: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, UL: 1, OL: 1, TABLE: 1, SECTION: 1, HEADER: 1, FOOTER: 1 };

function HTMLElement() {
	this.children = [];
}

HTMLElement.prototype = {
	get innerHTML() {
		return this.toString();
	},
	get outerHTML() {
		return this.toString(false, true);
	},
	get innerText() {
		return this.text();
	}
};

const REG_SELECTOR = /\[\s*([^\]=\s]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\s*\]|([#.])([^\s>,#.[]+)|([^\s>,#.[]+)|(\s*[>,]\s*|\s+)/y;

// Parses the selector to rules divided by the comma, each rule is a list of steps:
// div > div[name="Peter Sirka"], .class1.class2, xsd:, *:element
function parseSelector(selector) {

	let rules = [];
	let rule = [];
	let step = null;
	let child = false;

	let getstep = function() {
		if (!step) {
			step = { tagName: '', prefix: '', attrs: [], child: child };
			child = false;
			rule.push(step);
		}
		return step;
	};

	selector = selector.trim();
	REG_SELECTOR.lastIndex = 0;

	while (REG_SELECTOR.lastIndex < selector.length) {

		let m = REG_SELECTOR.exec(selector);

		// Invalid selector
		if (!m)
			return [];

		if (m[1]) {
			getstep().attrs.push({ id: m[1], value: (m[2] || m[3] || m[4] || '').trim() });
		} else if (m[5]) {
			getstep().attrs.push({ id: m[5] === '#' ? 'id' : 'class', value: m[6] });
		} else if (m[7]) {
			let name = m[7].toUpperCase();
			getstep();
			if (name.substring(0, 2) === '*:') {
				step.prefix = '*';
				step.tagName = name.substring(2);
			} else if (name[name.length - 1] === ':')
				step.prefix = name;
			else if (name !== '*')
				step.tagName = name;
		} else {
			step = null;
			let type = m[8].trim();
			if (type === '>')
				child = true;
			else if (type === ',') {
				rule.length && rules.push(rule);
				rule = [];
				child = false;
			}
		}
	}

	rule.length && rules.push(rule);
	return rules;
}

// Compares the element with the rule from the last step to the first one, "path" contains all parents and the element
function compareRule(rule, path, index, length) {

	let step = rule[index];

	if (!compare(step, path[length - 1]))
		return false;

	if (!index)
		return !step.child || length === 1;

	if (step.child)
		return length > 1 && compareRule(rule, path, index - 1, length - 1);

	for (let i = length - 1; i > 0; i--) {
		if (compareRule(rule, path, index - 1, i))
			return true;
	}

	return false;
}

function istext(node) {
	// SVG contains the element <text> too
	return node.tagName === 'TEXT' && !node.raw;
}

HTMLElement.prototype.browse = function(fn, reverse) {

	let self = this;

	let browse = function(children) {
		for (let node of children) {
			if (node && node.tagName) {
				let a = fn(node);
				if (a !== true)
					browse(reverse ? [node.parentNode] : node.children);
			}
		}
	};

	if (reverse && !self.parentNode)
		return;

	browse(reverse ? [self.parentNode] : self.children);
	return self;
};

function extendarr(output) {

	output.aclass = function(cls) {
		for (let item of this)
			item.aclass(cls);
		return this;
	};

	output.rclass = function(cls) {
		for (let item of this)
			item.rclass(cls);
		return this;
	};

	output.tclass = function(cls, value) {
		for (let item of this)
			item.tclass(cls, value);
		return this;
	};

	output.attr = function(key, value) {
		for (let item of this)
			item.attr(key, value);
		return this;
	};

	output.attrd = function(key, value) {
		for (let item of this)
			item.attrd(key, value);
		return this;
	};

	output.find = function(selector) {
		let arr = [];
		for (let item of this) {
			let result = item.find(selector);
			for (let node of result)
				arr.push(node);
		}
		extendarr(arr);
		return arr;
	};

	output.toString = output.html = function(formatted) {
		let builder = [];
		for (let item of this)
			builder.push(item.toString(formatted));
		return builder.join(formatted ? '\n' : '');
	};

	output.text = function() {
		let builder = [];
		for (let item of this)
			builder.push(item.text());
		return builder.join('\n');
	};

	return output;
}

function compare(rule, node) {

	if (rule.prefix === '*') {
		let tagName = node.tagName;
		if (node.prefix)
			tagName = tagName.substring(node.prefix.length);
		if (tagName !== rule.tagName)
			return false;
	} else {
		if (rule.tagName && rule.tagName !== node.tagName)
			return false;
		if (rule.prefix && rule.prefix !== node.prefix)
			return false;
	}

	if (rule.attrs.length) {
		for (let attr of rule.attrs) {
			switch (attr.id) {
				case 'class':
					let tmp = node.attrs[attr.id];
					if (tmp) {
						tmp = tmp.split(REG_SPACE);
						if (attr.value && !tmp.includes(attr.value))
							return false;
					} else
						return false;
					break;
				default:
					if (attr.value) {
						if (node.attrs[attr.id] !== attr.value)
							return false;
					} else if (node.attrs[attr.id] === undefined)
						return false;

					break;
			}
		}
	}

	return true;
}

HTMLElement.prototype.find = function(selector, reverse) {

	let self = this;
	let output = extendarr([]);
	let rules = parseSelector(selector);
	let used = rules.length > 1 ? new Set() : null;

	for (let rule of rules) {

		let path = [];
		let check = function(node, length) {
			if (compareRule(rule, path, rule.length - 1, length)) {
				if (used) {
					if (used.has(node))
						return;
					used.add(node);
				}
				output.push(node);
			}
		};

		if (reverse) {

			// All parents, the closest one is first
			let node = self.parentNode;
			while (node && node.tagName) {
				path.unshift(node);
				node = node.parentNode;
			}

			for (let i = path.length; i > 0; i--)
				check(path[i - 1], i);

			continue;
		}

		let browse = function(children, level) {
			for (let node of children) {
				if (node.tagName) {
					path[level] = node;
					check(node, level + 1);
					node.children.length && browse(node.children, level + 1);
				}
			}
		};

		browse(self.children, 0);
	}

	return output;
};

HTMLElement.prototype.parent = function() {
	return this.parentNode;
};

HTMLElement.prototype.closest = function(selector) {
	return this.find(selector, true);
};

HTMLElement.prototype.attrd = function(name, value) {
	return this.attr('data-' + name, value);
};

HTMLElement.prototype.parsecache = function() {

	let self = this;
	let cache = self.cache;

	// Attributes could be changed
	if (cache && cache.attrclass === self.attrs.class && cache.attrstyle === self.attrs.style)
		return self;

	self.cache = cache = {};
	cache.css = Object.create(null);
	cache.cls = Object.create(null);
	cache.attrclass = self.attrs.class;
	cache.attrstyle = self.attrs.style;

	let tmp = self.attrs.class;
	if (tmp) {
		for (let c of tmp.split(REG_SPACE))
			cache.cls[c] = 1;
	}

	tmp = self.attrs.style;
	if (tmp) {
		// Values can contain semicolons and colons, e.g. url(data:image/png;base64,...)
		for (let c of (tmp.replace(REG_QUOT, '"').match(REG_STYLE) || [])) {
			let index = c.indexOf(':');
			if (index !== -1)
				cache.css[c.substring(0, index).trim()] = c.substring(index + 1).trim();
		}
	}

	return self;
};

HTMLElement.prototype.stringifycache = function() {

	let self = this;
	let cache = self.cache;
	let tmp = Object.keys(cache.cls);

	if (tmp.length || self.attrs.class != null)
		self.attrs.class = tmp.join(' ');

	tmp = [];

	for (let key in cache.css)
		cache.css[key] && tmp.push(key + ':' + cache.css[key]);

	if (tmp.length)
		self.attrs.style = tmp.join(';');
	else if (self.attrs.style != null)
		delete self.attrs.style;

	cache.attrclass = self.attrs.class;
	cache.attrstyle = self.attrs.style;
	return self;
};

HTMLElement.prototype.attr = function(name, value) {

	let self = this;

	if (value === undefined)
		return self.attrs[name];

	if (value == null || value === '' || value === false)
		delete self.attrs[name];
	else
		self.attrs[name] = value + '';

	return self;
};

HTMLElement.prototype.aclass = function(cls) {
	let self = this;
	self.parsecache();
	let arr = cls.split(/\s|,/);
	for (let m of arr)
		self.cache.cls[m] = 1;
	self.stringifycache();
	return self;

};

HTMLElement.prototype.hclass = function(cls) {
	let self = this;
	self.parsecache();
	return self.cache.cls[cls] === 1;
};

HTMLElement.prototype.tclass = function(cls, value) {
	let self = this;
	self.parsecache();
	let arr = cls.split(/\s|,/);
	for (let m of arr) {
		if (self.cache.cls[m]) {
			if (!value)
				delete self.cache.cls[m];
		} else {
			if (value || value === undefined)
				self.cache.cls[m] = 1;
		}
	}
	self.stringifycache();
	return self;
};

HTMLElement.prototype.rclass = function(cls) {
	let self = this;
	self.parsecache();

	let arr = cls.split(/\s|,/);
	for (let m of arr)
		delete self.cache.cls[m];

	self.stringifycache();
	return self;
};

HTMLElement.prototype.css = function(key, value) {
	let self = this;
	self.parsecache();
	if (typeof(key) === 'object') {
		for (let k of Object.keys(key)) {
			value = key[k];
			if (value)
				self.cache.css[k] = value;
			else
				delete self.cache.css[k];
		}
	} else {
		if (value)
			self.cache.css[key] = value;
		else
			delete self.cache.css[key];
	}
	self.stringifycache();
	return self;
};

HTMLElement.prototype.remove = function() {
	let self = this;
	if (self.parentNode) {
		let index = self.parentNode.children.indexOf(self);
		if (index !== -1)
			self.parentNode.children.splice(index, 1);
	}
	return self;
};

HTMLElement.prototype.append = function(str) {

	let self = this;
	let dom = parseHTML(str, null, null, self.xml);

	for (let item of dom.children) {
		item.parentNode = self;
		self.children.push(item);
	}

	return dom.children.length === 1 ? dom.children[0] : dom.children;
};

HTMLElement.prototype.prepend = function(str) {

	let self = this;
	let dom = parseHTML(str, null, null, self.xml);

	// The order of elements is reversed
	for (let item of dom.children) {
		item.parentNode = self;
		self.children.unshift(item);
	}

	return dom;
};

HTMLElement.prototype.text = function(formatted) {
	let self = this;
	let builder = [];
	let browse = function(children, newline) {
		for (let item of children) {
			if (istext(item)) {
				if (builder.length)
					builder.push(newline ? '\n' : '');
				if (item.textContent)
					builder.push(item.textContent.decode());
			} else
				browse(item.children, self.xml ? true : BLOCK[item.tagName]);
		}
	};
	browse(self.children, 0);
	return builder.join('');
};

HTMLElement.prototype.toString = function(formatted, outer) {

	let self = this;
	let builder = [];

	let browse = function(children, level) {

		for (let item of children) {

			let indent = formatted && level ? ''.padLeft(level, '\t') : '';

			if (istext(item)) {
				if (item.textContent)
					builder.push((item.cdata ? '<![CDATA[' : '') + indent + item.textContent + (item.cdata ? ']]>' : ''));
				continue;
			}

			let tag = item.raw;
			let attrs = '';

			for (let key in item.attrs) {
				let val = item.attrs[key];
				if (!val && (key === 'class' || key.substring(0, 5) === 'data-' || key === 'id'))
					continue;
				attrs += ' ' + key + (val ? ('="' + (val.indexOf('"') === -1 ? val : val.replace(REG_QUOTES, '&quot;')) + '"') : '');
			}

			if (item.unpair) {
				builder.push(indent + '<' + tag + attrs + ' />');
			} else if (item.children.length) {
				builder.push(indent + '<' + tag + attrs + '>');
				browse(item.children, level + 1);
				builder.push(indent + '</' + tag + '>');
			} else
				builder.push(indent + '<' + tag + attrs + '></' + tag + '>');
		}
	};

	// browse(self.tagName ? [self] : self.children, 0);
	browse(outer && self.tagName ? [self] : self.children, 0);
	return builder.join(formatted ? '\n' : '');
};

HTMLElement.prototype.html = function(formatted = false) {
	return this.toString(formatted, false);
};

// Elements without a content
const VOID = { AREA: 1, BASE: 1, BR: 1, COL: 1, EMBED: 1, HR: 1, IMG: 1, INPUT: 1, LINK: 1, META: 1, PARAM: 1, SOURCE: 1, TRACK: 1, WBR: 1 };

// Elements with a raw text
const RAW = { SCRIPT: /<\/script[\s/>]/gi, STYLE: /<\/style[\s/>]/gi, TEXTAREA: /<\/textarea[\s/>]/gi };

// The start tag closes the previous one: <li>1<li>2
const AUTOCLOSE = { LI: { LI: 1 }, P: { P: 1 }, OPTION: { OPTION: 1 }, DT: { DT: 1, DD: 1 }, DD: { DT: 1, DD: 1 }, TR: { TR: 1, TD: 1, TH: 1 }, TD: { TD: 1, TH: 1 }, TH: { TD: 1, TH: 1 }};

const REG_TAGNAME = /[^\s/>]+/y;
const REG_ATTR = /[\s/=]*([^\s/>=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/y;
const REG_TAGEND = /[\s/]*>/y;
const REG_INVALIDATTR = /["'<]/;

// The parser reads the content only once
function parseHTML(html, trim, onerror, isxml) {

	html = html + '';

	let dom = new HTMLElement();
	dom.xml = isxml;

	let parent = dom;
	let length = html.length;
	let pos = 0;
	let search = 0;
	let text = '';
	let iscomment = true;
	let iscdata = true;

	// Count of opened elements
	let opened = new Map();

	let push = function(value, cdata) {

		if (trim && !cdata)
			value = value.trim();

		if (!value)
			return;

		let obj = new HTMLElement();
		obj.xml = isxml;
		obj.tagName = 'TEXT';
		obj.attrs = {};
		obj.textContent = value;
		obj.parentNode = parent;

		if (cdata)
			obj.cdata = true;

		parent.children.push(obj);
	};

	let flush = function() {
		if (text) {
			push(text);
			text = '';
		}
	};

	let close = function(node) {
		let name = isxml ? node.raw : node.tagName;
		opened.set(name, opened.get(name) - 1);
		parent = node.parentNode;
	};

	while (pos < length) {

		let beg = html.indexOf('<', search);
		if (beg === -1)
			break;

		let c = html.charCodeAt(beg + 1);

		// </
		if (c === 47) {

			let end = html.indexOf('>', beg + 2);
			if (end === -1)
				break;

			text += html.substring(pos, beg);
			flush();
			pos = search = end + 1;

			let name = html.substring(beg + 2, end).trim();
			let tag = isxml ? name : name.toUpperCase();

			if (opened.get(tag)) {
				// Unclosed elements are closed too
				while ((isxml ? parent.raw : parent.tagName) !== tag)
					close(parent);
				close(parent);
			} else if (onerror) {
				// The end tag without the start tag is skipped
				onerror('/' + name);
			}

			continue;
		}

		// <! or <?
		if (c === 33 || c === 63) {

			text += html.substring(pos, beg);

			let end;

			if (iscomment && html.startsWith('<!--', beg)) {
				end = html.indexOf('-->', beg + 4);
				if (end !== -1) {
					pos = search = end + 3;
					continue;
				}
				iscomment = false;
			} else if (iscdata && html.startsWith('<![CDATA[', beg)) {
				end = html.indexOf(']]>', beg + 9);
				if (end !== -1) {
					flush();
					push(html.substring(beg + 9, end), true);
					pos = search = end + 3;
					continue;
				}
				iscdata = false;
			}

			// doctype or xml
			end = html.indexOf('>', beg + 2);
			pos = search = end === -1 ? length : (end + 1);
			continue;
		}

		// It isn't a tag, e.g. "a < b"
		if (!((c > 96 && c < 123) || (c > 64 && c < 91) || c === 95 || c === 58 || c > 127)) {
			search = beg + 1;
			continue;
		}

		REG_TAGNAME.lastIndex = beg + 1;

		let raw = REG_TAGNAME.exec(html)[0];
		let index = beg + 1 + raw.length;
		let attrs = {};

		while (true) {

			REG_TAGEND.lastIndex = index;
			if (REG_TAGEND.test(html))
				break;

			REG_ATTR.lastIndex = index;
			let m = REG_ATTR.exec(html);
			if (!m) {
				index = -1;
				break;
			}

			index = REG_ATTR.lastIndex;

			if (!REG_INVALIDATTR.test(m[1]))
				attrs[m[1]] = (m[2] || m[3] || m[4] || '').trim();
		}

		// The tag isn't complete
		if (index === -1)
			break;

		text += html.substring(pos, beg);
		flush();
		pos = search = REG_TAGEND.lastIndex;

		let node = new HTMLElement();
		node.xml = isxml;
		node.tagName = raw.toUpperCase();
		node.attrs = attrs;
		node.raw = raw;

		index = raw.indexOf(':');
		if (index !== -1)
			node.prefix = node.tagName.substring(0, index + 1);

		if (html.charCodeAt(pos - 2) === 47 || (!isxml && VOID[node.tagName] === 1))
			node.unpair = true;

		if (!isxml) {
			let previous = AUTOCLOSE[node.tagName];
			if (previous) {
				while (previous[parent.tagName] === 1)
					close(parent);
			}
		}

		node.parentNode = parent;
		parent.children.push(node);

		if (node.unpair)
			continue;

		parent = node;
		index = isxml ? raw : node.tagName;
		opened.set(index, (opened.get(index) || 0) + 1);

		let end = isxml ? null : RAW[node.tagName];
		if (end) {
			end.lastIndex = pos;
			let m = end.exec(html);
			search = m ? m.index : length;
			push(html.substring(pos, search));
			pos = search;
		}
	}

	text += html.substring(pos);
	flush();
	return dom;
}

exports.parseHTML = parseHTML;