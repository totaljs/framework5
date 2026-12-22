// Total.js CMS compiler
// The MIT License
// Copyright 2021-2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const SKIP_CLASSES = { CMS_hidden: 1, CMS_mv: 1, CMS_mh: 1, CMS_expression: 1, CMS_multiple: 1, CMS_keyword: 1, CMS_monospace: 1 };
const WIDGET_TAGS = { settings: '<settings>', css: '<style>', total: '<script total>', html: '<body>', js: '<script>', template: '<template>', readme: '<readme>' };
const VOID_TAGS = { area: 1, base: 1, br: 1, col: 1, embed: 1, hr: 1, img: 1, input: 1, link: 1, meta: 1, source: 1, track: 1, wbr: 1 };
const REG_CLASS = /CLASS/g;
const REG_TAG = /<([a-z][^\s/>"'=<]*)(?:"[^"]*"|'[^']*'|[^"'>])*>/iy;
const REG_TAGCHAR = /[\s/>]/;
const REG_ATTR = /\sdata-cms="[^"]*"/;
const VERSION = 1;
const MAXCACHE = 1000;

// Cache of minified CSS and JS: widget => { css, js }
const MINIFIED = new WeakMap();

function minify(widget, type) {

	let value = widget[type];
	let cache = MINIFIED.get(widget);

	if (!cache) {
		cache = {};
		MINIFIED.set(widget, cache);
	}

	if (!cache[type] || cache[type].value !== value)
		cache[type] = { value: value, output: type === 'css' ? F.TUtils.minify_css(value) : F.TUtils.minify_js(value) };

	return cache[type].output;
}

function addresources(response, widget) {
	for (let item of [widget, widget.ui]) {
		if (item) {
			item.css && response.css.push(minify(item, 'css'));
			item.js && response.js.push(minify(item, 'js'));
		}
	}
}

// Finds the start tag which contains the character at the "index"
function findtag(html, index) {

	let beg = html.lastIndexOf('<', index);
	if (beg === -1)
		return null;

	REG_TAG.lastIndex = beg;

	let m = REG_TAG.exec(html);
	if (!m || beg + m[0].length <= index)
		return null;

	return { name: m[1], beg: beg, end: beg + m[0].length, unpair: m[0][m[0].length - 2] === '/' || VOID_TAGS[m[1].toLowerCase()] === 1 };
}

function indexoftag(html, tag, index) {
	while (true) {
		index = html.indexOf(tag, index);
		if (index === -1 || REG_TAGCHAR.test(html[index + tag.length] || ''))
			return index;
		index += tag.length;
	}
}

// Finds the whole element (with nested elements) which contains the character in its start tag
function findelement(html, index) {

	let el = findtag(html, index);
	if (!el)
		return null;

	if (el.unpair) {
		el.close = el.size = el.end;
		return el;
	}

	let tagbeg = '<' + el.name;
	let tagend = '</' + el.name;
	let count = 0;
	let beg = indexoftag(html, tagbeg, el.end);
	let end = indexoftag(html, tagend, el.end);

	while (end !== -1) {

		while (beg !== -1 && beg < end) {
			let tmp = html.indexOf('>', beg);
			if (html[tmp - 1] !== '/')
				count++;
			beg = indexoftag(html, tagbeg, beg + tagbeg.length);
		}

		if (!count) {
			let tmp = html.indexOf('>', end);
			if (tmp === -1)
				break;
			el.close = end;
			el.size = tmp + 1;
			return el;
		}

		count--;
		end = indexoftag(html, tagend, end + tagend.length);
	}

	// The element isn't closed
	return null;
}

// Removes the "data-cms" attribute from the first element
function clean(html) {
	let index = html.indexOf('>');
	return html.substring(0, index).replace(REG_ATTR, '').trim() + html.substring(index);
}

function expressions_multiple(body) {

	let arr = [];
	let builder = [];
	let index = 0;
	let pos = 0;

	while (true) {

		index = body.indexOf('CMS_multiple', index);
		if (index === -1)
			break;

		let el = findelement(body, index);
		if (!el) {
			index += 12;
			continue;
		}

		let obj = {};

		obj.id = body.substring(el.beg, el.end).match(/\s(data-cms-|data-)?id=".*?"/);

		if (obj.id) {
			obj.id = obj.id[0];
			obj.id = obj.id.substring(obj.id.indexOf('"') + 1, obj.id.length - 1).trim();
		}

		obj.html = body.substring(el.beg, el.size);
		obj.body = body.substring(el.end, el.close);
		obj.expressions = expressions(obj.body);
		obj.replace = '<!--cmsmultiple' + GUID(10) + '-->';

		arr.push(obj);
		builder.push(body.substring(pos, el.beg), obj.replace);
		index = pos = el.size;
	}

	builder.push(body.substring(pos));
	return { items: arr, html: builder.join('') };
}

function expressions(body) {

	let index = 0;
	let arr = [];

	while (true) {

		index = body.indexOf('CMS_expression', index);
		if (index === -1)
			break;

		let el = findelement(body, index);
		if (!el) {
			index += 14;
			continue;
		}

		let obj = {};
		obj.replace = obj.html = body.substring(el.beg, el.size);
		obj.body = body.substring(el.end, el.close);
		obj.text = obj.body.removeTags();
		arr.push(obj);
		index = el.size;
	}

	return arr;
}

function trash(body) {

	for (let t of ['CMS_trash', 'CMS_editor']) {

		let index = 0;

		while (true) {

			index = body.indexOf(t, index);
			if (index === -1)
				break;

			let el = findelement(body, index);
			if (el) {
				body = body.substring(0, el.beg) + body.substring(el.size);
				index = el.beg;
			} else
				index += t.length;
		}
	}

	return body;
}

function layout(body, append) {
	let index = body.indexOf(' id="CMS"');
	let el = index === -1 ? null : findelement(body, index);
	return el && !el.unpair ? (body.substring(0, el.end) + append + body.substring(el.close)) : body;
}

// Cleans CMS markup
function tidy(body) {

	let index = 0;

	body = F.TUtils.minify_html(body);

	while (true) {

		index = body.indexOf('CMS_unwrap', index);
		if (index === -1)
			break;

		let el = findelement(body, index);
		if (el) {
			body = body.substring(0, el.beg) + body.substring(el.end, el.close) + body.substring(el.size);
			index = el.beg;
		} else
			index += 10;
	}

	return body.replace(/\sclass="(.*?)"/g, function(text, value) {

		let builder = '';

		for (let cls of value.split(' ')) {
			if (cls[0] === 'C' && cls[1] === 'M' && cls[2] === 'S' && !SKIP_CLASSES[cls])
				continue;
			builder += (builder ? ' ' : '') + cls;
		}

		return builder ? (text[0] + 'class="' + builder + '"') : '';

	}).replace(/<div\s>/g, '<div>');
}

// Reads all widgets from HTML, the method "fn(id, attr, body, el)" returns:
// - {String} a replacement for the whole widget (nested widgets are skipped)
// - {null} only the "data-cms" attribute is removed (nested widgets are processed)
function parsewidgets(html, fn) {

	let builder = [];
	let index = 0;
	let pos = 0;

	while (true) {

		index = html.indexOf('data-cms="', index);
		if (index === -1)
			break;

		let el = findelement(html, index);
		if (!el) {
			index += 10;
			continue;
		}

		let attr = html.substring(index + 10, html.indexOf('"', index + 10));
		let tmp = attr.indexOf('__');
		let output = fn(tmp === -1 ? attr : attr.substring(0, tmp), tmp === -1 ? '' : attr.substring(tmp + 2), html.substring(el.beg, el.size), el);

		builder.push(html.substring(pos, el.beg));

		if (output == null) {
			builder.push(clean(html.substring(el.beg, el.end)));
			index = pos = el.end;
		} else {
			builder.push(output);
			index = pos = el.size;
		}
	}

	builder.push(html.substring(pos));
	return builder.join('');
}

function parseconfig(value) {
	try {
		return decodeURIComponent(value).parseJSON(true) || EMPTYOBJECT;
	} catch {
		return EMPTYOBJECT;
	}
}

function makewidget(id, config, body, el, indexer) {

	let beg = el.end - el.beg;
	let end = el.close - el.beg;
	let opt = {};

	opt.id = id;
	opt.indexer = indexer;
	opt.html = body.substring(beg, end);

	body = clean(body.substring(0, beg)) + '~BEG~' + opt.html + '~END~' + body.substring(end);

	opt.body = tidy(body);
	opt.config = parseconfig(config);
	opt.beg = opt.body.substring(0, opt.body.indexOf('~BEG~'));
	opt.end = opt.body.substring(opt.body.lastIndexOf('~END~') + 5);

	// "beg" is empty if the element contains the class "CMS_unwrap"
	let tag = opt.beg || body.substring(0, body.indexOf('~BEG~'));
	let index = tag.indexOf('data-cms-id="');
	opt.uid = index === -1 ? tag.makeid() : tag.substring(index + 13, tag.indexOf('"', index + 13));
	return opt;
}

// Run a widget instance
exports.run = function(html) {

	let meta = html.parseElements(WIDGET_TAGS);
	let instance = {};

	(new Function('exports', meta.total))(instance);

	if (!instance.id)
		instance.id = instance.name || html.makeid();

	let uid = instance.id.slug().replace(/\-/g, '');

	meta.cls = uid;

	if (meta.css)
		meta.css = meta.css.replace(REG_CLASS, 'w-' + uid);

	if (meta.settings)
		meta.settings = meta.settings.replace(REG_CLASS, 'w-' + uid);

	if (meta.template)
		meta.template = meta.template.replace(REG_CLASS, 'w-' + uid);

	if (meta.js)
		meta.js = meta.js.replace(REG_CLASS, 'w-' + uid);

	if (meta.html)
		meta.html = meta.html.replace(REG_CLASS, 'w-' + uid);

	if (instance.dependencies) {

		if (typeof(instance.dependencies) === 'string')
			instance.dependencies = instance.dependencies.split(/,|;/).trim();

		let arr = [];
		for (let m of instance.dependencies) {
			if (m.includes('<'))
				arr.push(m);
			else if (m.endsWith('.js'))
				arr.push('<script src="{0}"></script>'.format(m));
			else if (m.endsWith('.css'))
				arr.push('<link rel="stylesheet" href="{0}">'.format(m));
		}

		instance.dependencies = arr.join('');
	}

	let index = (meta.html || '').indexOf('<scr' + 'ipt>');

	if (index !== -1)
		meta.editor = meta.html.substring(index + 8, meta.html.indexOf('</scr' + 'ipt>', index + 8));

	if (!instance.uninstall)
		instance.uninstall = NOOP;

	instance.ui = meta;
	return instance;
};

// Parse all widgets from the Total.js CMS HTML
exports.widgets = function(html) {
	let response = [];
	parsewidgets(html, function(id, config, body, el) {
		response.push(makewidget(id, config, body, el, response.length));
		return null;
	});
	return response;
};

// Replaces all <script type="text/..."></script> elements, the method "fn(head, template)" returns a replacement
function parsescripts(html, type, fn) {

	let index = 0;

	type = ' type="text/' + type + '"';

	while (true) {

		index = html.indexOf(type, index);
		if (index === -1)
			break;

		let el = findelement(html, index);
		let output = el && el.name === 'script' ? fn(html.substring(el.beg, el.end), html.substring(el.end, el.close)) : null;

		if (output) {
			html = html.substring(0, el.beg) + output + html.substring(el.size);
			index = el.beg + output.length;
		} else
			index += type.length;
	}

	return html;
}

// Compile CMS HTML string
exports.compile = function(html, widgets, used) {

	let response = new CMSRender();

	response.css = [];
	response.js = [];
	response.widgets = [];
	response.cache = Object.create(null);
	response.cachecount = 0;
	response.tangular = [];

	if (!used) {
		for (let widget of (widgets instanceof Array ? widgets : Object.values(widgets)))
			addresources(response, widget);
	}

	// Marks contain a random value, so the content of the page can't contain them
	let mark = '~WIDGET' + GUID(15);
	let resources = new Set();
	let cacheid = new Set();

	html = parsewidgets(html, function(id, config, body, el) {

		let widget = widgets instanceof Array ? widgets.findItem('id', id) : widgets[id];

		// Widget not found
		if (!widget)
			return '';

		if (used && !resources.has(widget)) {
			resources.add(widget);
			addresources(response, widget);
		}

		if (!widget.render)
			return null;

		let opt = makewidget(id, config, body, el, response.widgets.length);
		opt.render = widget.render;
		opt.template = widget.ui ? widget.ui.template : '';

		// Widgets with the same identifier can't share the cache
		opt.cacheid = cacheid.has(opt.uid) ? (opt.uid + '_' + opt.indexer) : opt.uid;
		cacheid.add(opt.cacheid);

		response.widgets.push(opt);
		return mark + 'W' + opt.indexer + '~';
	});

	html = parsescripts(html, 'navigation', function(head, template) {

		let uid = head.match(/\sid="(.*?)"/i);
		let name = '';

		if (uid && uid[1]) {
			uid = uid[1];
			name = uid.capitalize();
		} else {
			uid = head.match(/\sname="(.*?)"/i);
			if (uid && uid[1]) {
				uid = uid[1];
				name = uid.capitalize();
				uid = HASH(uid).toString(36); // Backward compatibility with old CMS
			}
		}

		if (name)
			return mark + 'T' + (response.tangular.push({ id: uid, name: name, type: 'nav', template: Tangular.compile(template) }) - 1) + '~';
	});

	html = parsescripts(html, 'breadcrumb', (head, template) => mark + 'T' + (response.tangular.push({ type: 'breadcrumb', template: Tangular.compile(template) }) - 1) + '~');
	html = tidy(trash(layout(html, mark + 'B~')));

	let multiple = expressions_multiple(html);

	html = multiple.html;
	response.multiple = multiple.items;
	response.expressions = expressions(html);
	response.widgets.reverse();

	let text = [];
	let parts = [];
	let pos = 0;

	while (true) {

		let index = html.indexOf(mark, pos);
		if (index === -1)
			break;

		if (index > pos)
			parts.push({ type: 'text', index: text.push(html.substring(pos, index)) - 1 });

		let end = html.indexOf('~', index + mark.length);
		let type = html[index + mark.length];

		if (type === 'B')
			response.islayout = true;

		parts.push({ type: type === 'W' ? 'widget' : type === 'T' ? 'tangular' : 'body', index: +html.substring(index + mark.length + 1, end) });
		pos = end + 1;
	}

	parts.push({ type: 'text', index: text.push(html.substring(pos)) - 1 });

	response.js = response.js.length ? response.js.join('\n') : '';
	response.css = response.css.length ? response.css.join('') : '';
	response.text = text;
	response.toString = function(text, widget, tangular, body) {
		let output = '';
		for (let item of parts) {
			switch (item.type) {
				case 'text':
					output += text[item.index];
					break;
				case 'widget':
					output += widget[item.index];
					break;
				case 'tangular':
					output += tangular[item.index];
					break;
				case 'body':
					output += body;
					break;
			}
		}
		return output;
	};

	return response;
};

function CMSRender() {}

CMSRender.prototype.importmeta = function(val) {
	var self = this;
	for (var i = 0; i < self.text.length; i++) {
		var item = self.text[i];
		var index = item.indexOf('</head');
		if (index !== -1) {
			self.text[i] = item.substring(0, index) + val + item.substring(index);
			return self;
		}
	}
	return self;
};

CMSRender.prototype.importcss = function(val) {

	var self = this;

	if (val == null) {
		if (self.css)
			val = '<style>' + self.css + '</style>';
		else
			return self;
	}

	for (var i = 0; i < self.text.length; i++) {
		var item = self.text[i];
		var index = item.indexOf('</head');
		if (index !== -1) {
			self.text[i] = item.substring(0, index) + val + item.substring(index);
			return self;
		}
	}

	self.text[0] += val;
	return self;
};

CMSRender.prototype.importjs = function(val) {
	var self = this;

	if (val == null) {
		if (self.js)
			val = '<script>' + self.js + '</script>';
		else
			return self;
	}

	for (var i = 0; i < self.text.length; i++) {
		var item = self.text[i];
		var index = item.indexOf('</body>');
		if (index !== -1) {
			self.text[i] = item.substring(0, index) + val + item.substring(index);
			return self;
		}
	}

	self.text[self.text.length - 1] += val;
	return self;
};

CMSRender.prototype.render = function(meta, layout, callback) {
	var self = this;
	if (callback)
		self._render(meta, layout, callback);
	else
		return new Promise((resolve, reject) => self._render(meta, layout, (err, res) => err ? reject(err) : resolve(res)));
};

CMSRender.prototype._render = function(meta, layout, callback) {

	// meta.controller {Object}
	// meta.url {String}
	// meta.vars {Object}
	// meta.refs {Object}
	// meta.body {String} targeted for the layout
	// meta.nav {Object Array}
	// meta.breadcrumb {Object Array}
	// meta.widgets {Object Array}

	if (typeof(layout) === 'function') {
		callback = layout;
		layout = null;
	}

	const self = this;
	const widgets = [];
	let opt = {};
	let index = 0;

	if (!meta)
		meta = {};

	for (const key in meta) {
		if (key !== 'widgets')
			opt[key] = meta[key];
	}

	const done = function() {

		let html;

		try {
			html = self.toString(self.text, widgets, self._tangular(opt), meta.body || '');
		} catch (e) {
			callback.call(self, e);
			return;
		}

		if (layout) {
			meta.body = html;
			layout.render(meta, callback);
		} else
			callback.call(self, null, html, self);
	};

	// Renders widgets one by one, it returns "true" if the widget has been rendered immediately
	const exec = function(item) {

		opt.id = item.uid;
		opt.widget = item.id;
		opt.version = VERSION;
		opt.config = item.config;
		opt.body = item.body || '';
		opt.html = item.html || '';
		opt.template = item.template;
		opt.cacheid = item.cacheid;

		let render = item.render;
		if (meta.widgets) {
			const w = meta.widgets instanceof Array ? meta.widgets.findItem('id', item.id) : meta.widgets[item.id];
			if (w) {
				if (w.render)
					render = w.render;
				if (w.cache === 'url' && opt.url)
					opt.cacheid += '_' + HASH(opt.url).toString(36);
			}
		}

		const cacheid = opt.cacheid;

		if (self.cache[cacheid] !== undefined) {
			widgets[item.indexer] = self.cache[cacheid];
			return true;
		}

		let finished = false;
		let sync = true;

		const fail = function(err) {

			if (!(err instanceof Error))
				err = new Error(err + '');

			if (finished) {
				F.error(err, 'CMS widget: ' + item.id);
				return;
			}

			finished = true;
			callback.call(self, err);
		};

		const next = function(response, replace, cache) {

			if (finished)
				return;

			finished = true;
			widgets[item.indexer] = replace === true ? (response == null || response == '' ? '' : (response + '').replace(/~(BEG|END)~/g, '')) : (item.beg + (response || '') + item.end);

			if (cache) {
				if (self.cachecount++ >= MAXCACHE) {
					self.cache = Object.create(null);
					self.cachecount = 1;
				}
				self.cache[cacheid] = widgets[item.indexer];
			}

			if (!sync)
				run();
		};

		let promise;

		try {
			promise = render(opt, next);
		} catch (e) {
			sync = false;
			fail(e);
			return false;
		}

		sync = false;

		if (promise instanceof Promise)
			promise.catch(fail);

		return finished;
	};

	const run = function() {
		while (index < self.widgets.length) {
			if (!exec(self.widgets[index++]))
				return;
		}
		done();
	};

	run();
};

CMSRender.prototype._tangular = function(opt) {

	// opt.inlinecache {Object} user defined cache

	const self = this;
	const output = [];

	for (let i = 0; i < self.tangular.length; i++) {

		// The layout and the page can share the same cache
		const key = (self.islayout ? 'layout' : '') + i;
		let body = opt.inlinecache ? opt.inlinecache[key] : '';

		if (!body) {
			let item = self.tangular[i];
			switch (item.type) {
				case 'nav':
					body = item.template({ value: typeof(opt.navigation) === 'function' ? opt.navigation(item.id) : null });
					break;
				case 'breadcrumb':
					body = item.template({ value: opt.breadcrumb || EMPTYARRAY });
					break;
			}

			if (opt.inlinecache) {
				body = body.replace(/\t|\s{2,}/g, '');
				opt.inlinecache[key] = body;
			}
		}

		output.push(body);
	}

	return output;
};