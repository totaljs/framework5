// UIBuilder compiler | https://uibuilder.totaljs.com
// The MIT License
// Copyright 2023-2026 (c) Peter Širka <petersirka@gmail.com>

const REG_RENDER = /exports\.render\s*=\s*(['"`])(.*?)\1/;
const THREADS = 8; // count of components downloaded at the same time

exports.compile = function(opt, callback) {

	// opt.schema {String/Object}
	// |--- opt.schema.origin {String}
	// opt.local {Boolean}
	// opt.download {Boolean}
	// opt.origin {String}
	// opt.filesystem {Boolean} enables loading components from HDD (default: false)

	if (callback)
		compile(opt).then(response => setImmediate(callback, null, response), err => setImmediate(callback, err));
	else
		return compile(opt);
};

exports.download = function(opt, callback) {

	// opt.components {Object}
	// opt.origin {String}
	// opt.filesystem {Boolean} enables loading components from HDD (default: false)

	if (callback)
		download(opt).then(response => setImmediate(callback, null, response), err => setImmediate(callback, err));
	else
		return download(opt);
};

async function compile(opt) {

	if (typeof(opt.schema) === 'string')
		opt.schema = opt.schema.parseJSON();

	var schema = opt.schema;

	if (!schema || typeof(schema) !== 'object')
		throw new Error('Invalid UI Builder schema');

	var used = getUsed(schema);
	var response = {};

	response.components = opt.local ? used : await getComponents(schema.components, { origin: opt.origin || schema.origin, filesystem: opt.filesystem, download: opt.download, used: used });

	for (let key in schema) {
		if (key !== 'components')
			response[key] = schema[key];
	}

	response.inputs = schema.inputs;
	response.outputs = schema.outputs;
	response.children = schema.children;
	response.compiled = true;

	if (response.cssoutput)
		response.css = response.cssoutput;

	delete response.editor;
	delete response.cssoutput;
	delete response.csseditor;
	delete response.csspreview;

	return response;
}

async function download(opt) {
	return getComponents(opt.components, { origin: opt.origin, filesystem: opt.filesystem, download: true });
}

// Returns names of all used components
function getUsed(schema) {

	var used = {};
	var browse = function(parent) {
		for (let arr of parent.children || EMPTYARRAY) {
			for (let child of arr || EMPTYARRAY) {
				if (child) {
					used[child.component] = '#';
					browse(child);
				}
			}
		}
	};

	browse(schema);
	return used;
}

function load(url, filesystem) {
	return new Promise(function(resolve, reject) {

		if (url[0] === '~') {
			// File on HDD (potential dangerous)
			if (filesystem)
				F.Fs.readFile(url.substring(1), 'utf8', (err, response) => err ? reject(err) : resolve(response));
			else
				reject(new Error('Loading from the file system is disabled'));
			return;
		}

		var opt = {};
		opt.url = url;
		opt.method = 'GET';
		opt.keepalive = true;
		opt.insecure = true;
		opt.callback = function(err, response) {
			if (err)
				reject(err);
			else if (response.status === 200)
				resolve(response.body || '');
			else
				reject(new Error('HTTP status ' + response.status));
		};

		// An invalid URL throws an exception
		REQUEST(opt);
	});
}

function parseorigin(url) {
	var index = url.indexOf('/', 9);
	return index === -1 ? url : url.substring(0, index);
}

async function getComponents(list, opt) {

	// opt.origin {String}
	// opt.download {Boolean} downloads HTML of components, otherwise it returns URL addresses
	// opt.filesystem {Boolean}
	// opt.used {Object} optional, names of used components

	var components = {};
	var cache = new Map();
	var lists = new Set();
	var names = new Set();
	var queue = [];

	// Every URL is downloaded only once
	var get = function(url) {
		var promise = cache.get(url);
		if (!promise) {
			promise = load(url, opt.filesystem);
			cache.set(url, promise);
		}
		return promise;
	};

	var add = function(items, origin) {
		for (let id in items) {

			let url = items[id];

			// The first component has a priority
			if (typeof(url) !== 'string' || !url || names.has(id))
				continue;

			// External component
			if (url[0] === '@')
				url = url.substring(1);

			if (opt.used && url.indexOf('.json') === -1 && !opt.used[id])
				continue;

			names.add(id);
			queue.push({ id: id, url: ((url[0] === '/' ? (origin || '') : '') + url).format(id), origin: url[0] === '/' || url[0] === '~' ? origin : parseorigin(url) });
		}
	};

	var process = async function(item) {
		try {

			let body = await get(item.url);

			if (body.isJSON()) {
				item.list = body.parseJSON();
				return;
			}

			let render = body.match(REG_RENDER);
			render = render ? render[2].trim() : '';

			// Without render or the render is a function
			if (!render)
				return;

			render = render.toLowerCase() === 'auto' ? item.url.replace('editor.html', 'render.html') : render.format(item.id);

			if (render[0] === '/')
				render = (item.origin || '') + render;

			if (opt.download && render.substring(0, 7) !== 'base64 ') {
				let html = await get(render);
				render = html ? ('base64 ' + Buffer.from(encodeURIComponent(html), 'utf8').toString('base64')) : '';
			}

			item.render = render;

		} catch (e) {
			// An unavailable component can't stop other components
			F.error(e, 'UIBuilder: ' + item.id, item.url);
		}
	};

	add(list, opt.origin);

	// Lists of components can contain other lists
	while (queue.length) {

		let items = queue;
		let index = 0;

		let next = async function() {
			while (index < items.length)
				await process(items[index++]);
		};

		queue = [];
		await Promise.all(Array.from({ length: THREADS }, next));

		for (let item of items) {
			if (item.list) {
				names.delete(item.id);
				if (!lists.has(item.url)) {
					lists.add(item.url);
					add(item.list, item.origin);
				}
			} else if (item.render)
				components[item.id] = item.render;
		}
	}

	return components;
}
