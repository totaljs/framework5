// The MIT License
// Copyright 2023-2026 (c) Peter Širka <petersirka@gmail.com>

const NEWLINE = '\r\n';

const PROXY_KEEPALIVE = new F.Http.Agent({ keepAlive: true, timeout: 60000 });
const PROXY_KEEPALIVEHTTPS = new F.Https.Agent({ keepAlive: true, timeout: 60000 });
const PROXY_OPTIONS = { end: true };

function parseSizeTimeout(route, value) {

	var number = +value.match(/\d+/)[0];
	var type = value.match(/[a-z]+/i);

	if (type)
		type = type[0].toLowerCase();
	else
		type = '';

	switch (type) {
		case 's':
			if (route.timeout < number)
				route.timeout = number;
			break;
		case 'm':
			number = number * 60;
			if (route.timeout < number)
				route.timeout = number;
			break;
		case 'h':
			number = number * 60 * 60;
			if (route.timeout < number)
				route.timeout = number;
			break;
		case 'b':
			if (route.size < number)
				route.size = number;
			break;
		case 'kb':
			number = number * 1024;
			if (route.size < number)
				route.size = number;
			break;
		case 'gb':
			number = number * 1024 * 1024 * 1024;
			if (route.size < number)
				route.size = number;
			break;
		case 'mb':
		default:
			number = number * 1024 * 1024;
			if (route.size < number)
				route.size = number;
			break;
	}
}

// Total.js routing
function Route(url, action, size) {

	if (typeof(action) === 'number') {
		size = action;
		action = null;
	}

	let skiproot = false;

	// Apply a default API endpoint
	if (url.includes('?')) {
		skiproot = true;
		url = url.replace(/\?/g, F.config.$api).replace(/\/{2,}/g, '/');
	}

	var t = this;

	if (url[0] === '#') {
		// internal routing
		t.url = [url.substring(1)];
		t.action = action;
		t.fallback = true;
		F.routes.fallback[t.url] = t;
		return;
	}

	t.timeout = 0;
	t.size = 0;
	t.flags = {};

	var index = url.indexOf(' ');

	t.method = url.substring(0, index).toUpperCase();
	url = url.substring(index + 1).trim();

	index = url.indexOf(' ');

	if (index === -1)
		index = url.length;

	t.url2 = url.substring(0, index);

	if (t.url2[0] === '@') {
		// @TODO: missing WAPI implementation
		t.skip = true;
		console.log('This "{0}" kind of routes are not supported yet'.format(t.url2));
		return;
	}

	if (!skiproot && t.url2 && CONF.$root)
		t.url2 = CONF.$root + t.url2.substring(1);

	t.url = exports.split(t.url2, true);
	url = url.substring(index + 1);
	t.id = t.method + '/' + t.url.join('/');

	t.auth = 0;
	t.action = action;

	switch (t.method[0]) {
		case '+':
			t.auth = 1;
			t.method = t.method.substring(1);
			break;
		case '-':
			t.auth = 2;
			t.method = t.method.substring(1);
			break;
	}

	if (t.method === 'FILE') {

		let types = t.url[t.url.length - 1];

		if (t.url2[0] !== '/' && !t.url2.includes('/')) {
			// all extensions
			t.all = true;
		}

		if (!t.url2.includes('*')) {
			// fixed filename
			t.fixed = true;
		} else if (types === '*') {
			t.url[t.url.length - 1] = '*';
		} else if (types === '*.*') {
			t.url.splice(t.url.length - 1, 1);
		} else {
			t.url.splice(t.url.length - 1, 1);
			index = types.lastIndexOf('.');
			types = types.substring(index + 1).split('|');
			t.ext = {};
			for (let type of types)
				t.ext[type] = 1;
		}

	} else {
		t.params = [];
		index = 0;
		for (let path of t.url) {
			if (path[0] === '{') {
				let tmp = path.split(':').trim();
				t.params.push({ name: tmp[0].replace(/\{|\}/g, ''), type: tmp[1] || 'string', index: index });
			}
			index++;
		}
		t.size = size || 0;
	}
	t.middleware = [];

	index = t.url.indexOf('*');
	t.wildcard = index != -1;

	if (index != -1)
		t.url.splice(index, 1);

	if (!t.url.length)
		t.url[0] = '/';

	url = url.replace(/<\d+[mb|gb|kb|b|m|s|h]+/gi, function(text) {
		parseSizeTimeout(t, text.substring(1));
		return '';
	});

	t.priority = 100;
	t.type = t.method === 'WEBSOCKET' || t.method === 'SOCKET' ? 'websocket' : t.method === 'FILE' ? 'file' : 'route';
	t.partial = t.method === 'PATCH';

	var endpoint = '';
	var isapi = false;

	if (t.method === 'API') {
		t.method = 'POST';
		isapi = true;
		t.id = t.id.replace(/^(\+|-)/, '');
		url = url.replace(/(\*|\+|-|%)?[a-z0-9-_/|{}]+/i, function(text) {
			let tmp = text.trim();
			let c = tmp[0];
			endpoint = c === '%' || c === '+' || c === '*' || c === '-' ? tmp.substring(1) : tmp;
			t.partial = tmp[0] === '%';
			return text;
		});
	}

	// Parse flags
	url = url.replace(/(@|#)+[a-z0-9_]+/gi, function(text) {
		let tmp = text.trim();
		if (tmp[0] === '#') {
			t.middleware.push(tmp.substring(1));
		} else {
			t.flags[tmp.substring(1)] = 1;
			t.priority--;
		}
		return '';
	}).trim();

	// Parse actions
	index = url.indexOf('-->');

	if (index !== -1) {
		t.actions = [];
		url = url.substring(index + 3).replace(/(\+|-|%)?[a-z0-9-|_/]+(\s\(response\))?/gi, function(text) {
			t.actions.push(text.trim());
			return '';
		}).trim();
	} else {
		if (isapi)
			t.actions = [url.replace(/\+|-|%|#/g, '').trim()];
		else
			t.actions = url.substring(0, index + 3).replace(/\s{2,}/g, ' ').split(/\s|,/);
	}

	var parent = null;

	if (endpoint) {

		let params = [];
		let arr = endpoint.split('/');

		for (let i = 1; i < arr.length; i++) {
			let param = arr[i].replace(/\{|\}/g, '').trim();
			params.push({ index: i, name: param });
		}

		parent = F.routes.routes.findItem('id', t.id);

		var apiroute = { auth: t.auth, params: params, actions: t.actions.join(','), action: action, timeout: t.timeout, csrf: t.flags.csrf === 1 };

		t.apiendpoint = arr[0];

		if (parent) {
			parent.api[arr[0]] = apiroute;
			t.skip = true;
			t.parent = parent;
		} else {
			if (!t.api)
				t.api = Object.create(null); // names of endpoints are from requests, e.g. "constructor"
			t.api[arr[0]] = apiroute;
		}

		delete t.actions;

		// Reset auth
		t.auth = 0;

	} else
		t.actions = t.actions.join(',');

	// Max. payload size
	if (!t.size) {
		switch (t.type) {
			case 'websocket':
				t.size = F.config.$wsmaxsize * 1024;
				t.connections = [];
				break;
			case 'route':
				t.size = F.config.$httpmaxsize * 1024;
				break;
		}
	}

	if (parent && parent.size < t.size)
		parent.size = t.size;

	if (typeof(t.action) === 'string') {
		t.view = t.action;
		t.action = null;
	}

	if (!t.view && !t.action && t.method !== 'FILE' && t.method !== 'SOCKET') {

		let arr = t.url;

		if (F.config.$root) {
			arr = t.url.join('~').substring(F.config.$root.length - 1).split('~');
			if (arr[0] == '')
				arr[0] = '/';
		}

		t.view = arr[0] && arr[0] !== '/' ? arr[0] : 'index';
	}

	if (t.wildcard)
		t.priority -= 50;

}

Route.prototype.compare = function(ctrl) {
	var url = this.url;
	for (var i = 0; i < url.length; i++) {
		let path = url[i];
		if (path[0] !== '{' && path !== ctrl.split2[i])
			return false;
	}
	return true;
};

Route.prototype.remove = function() {

	var self = this;
	var index = -1;

	switch (self.type) {
		case 'websocket':
			index = F.routes.websockets.indexOf(self);
			if (index !== -1)
				F.routes.websockets.splice(index, 1);
			if (self.connections instanceof Array) {
				for (let conn of self.connections)
					conn.destroy();
			}
			break;    
		case 'file':
			index = F.routes.files.indexOf(self);
			if (index !== -1)
				F.routes.files.splice(index, 1);
			break;
		default:
			if (self.apiendpoint) {
				if (self.parent) {
					delete self.parent.api[self.apiendpoint];
					if (Object.keys(self.parent.api).length == 0) {
						index = F.routes.routes.indexOf(self.parent);
						if (index !== -1)
							F.routes.routes.splice(index, 1);
					}
				} else {
					delete self.api[self.apiendpoint];
					if (Object.keys(self.api).length == 0) {
						index = F.routes.routes.indexOf(self);
						if (index !== -1)
							F.routes.routes.splice(index, 1);
					}
				}
			} else {
				index = F.routes.routes.indexOf(self);
				if (index !== -1)
					F.routes.routes.splice(index, 1);
			}
			break;
	}

	exports.sort();
};

exports.route = function(url, action, size) {
	var route = new Route(url, action, size);
	if (route && !route.skip) {
		switch (route.type) {
			case 'websocket':
				F.routes.websockets.push(route);
				break;
			case 'file':
				F.routes.files.push(route);
				break;
			default:
				F.routes.routes.push(route);
				break;
		}
		F.routes.timeout && clearTimeout(F.routes.timeout);
		F.routes.timeout = setTimeout(exports.sort, 100);
	}
	return route;
};

exports.cors = function(url) {
	F.config.$cors = url;
};

exports.sort = function() {

	// Caches have no prototype: a URL address such as "/constructor/" can't match an inherited property
	var cache = Object.create(null);
	var tmp;
	var key;

	F.routes.routes.quicksort('priority_desc');
	F.routes.files.quicksort('priority_desc');
	F.routes.websockets.quicksort('priority_desc');

	for (let route of F.routes.routes) {

		key = route.method;
		tmp = cache[key];

		if (!tmp)
			tmp = cache[key] = Object.create(null);

		var u = [];
		for (let path of route.url)
			u.push(path.replace(/\{.*?\}/g, '{}'));

		if (route.wildcard)
			u.push('*');

		var k = u.join('/').replace(/\/\//g, '/');

		if (k.indexOf('{') !== -1)
			k = 'D';

		if (tmp[k])
			tmp[k].push(route);
		else
			tmp[k] = [route];
	}

	for (let method in cache)
		dynamicindex(cache[method].D);

	F.routes.routescache = cache;
	cache = Object.create(null);

	for (let route of F.routes.websockets) {

		tmp = cache;

		var u = [];
		for (let path of route.url)
			u.push(path.replace(/\{.*?\}/g, '{}'));

		if (route.wildcard)
			u.push('*');

		var k = u.join('/').replace(/\/\//g, '/');

		if (k.indexOf('{') !== -1)
			k = 'D';

		if (tmp[k])
			tmp[k].push(route);
		else
			tmp[k] = [route];
	}

	dynamicindex(cache.D);
	F.routes.websocketscache = cache;
	cache = Object.create(null);

	for (let route of F.routes.files) {

		if (route.all) {
			for (let ext in route.ext)
				cache['.' + ext] = route;
		}

		if (route.fixed) {
			cache[route.url2] = route;
			continue;
		}

		tmp = cache;
		let key = route.url.join('/');

		if (route.wildcard)
			key += '/*';

		if (cache[key])
			cache[key].push(route);
		else
			cache[key] = [route];
	}

	F.routes.filescache = cache;
	DEBUG && F.TSourceMap.refresh();
};

// Dynamic routes grouped by the count of segments and by the first segment, the order of routes is kept
function dynamicindex(routes) {

	if (!routes)
		return;

	let index = Object.create(null);

	// Wildcards have always a lower priority and they can match any count of segments
	index.wildcard = [];

	for (let route of routes) {
		if (route.wildcard)
			index.wildcard.push(route);
		else if (route.url[0][0] !== '{')
			index[route.url.length + '/' + route.url[0]] = [];
	}

	for (let route of routes) {

		if (route.wildcard)
			continue;

		let length = route.url.length;

		if (route.url[0][0] === '{') {

			// The first segment is a parameter, so the route belongs to all groups with the same count of segments
			for (let key in index) {
				if (key.startsWith(length + '/'))
					index[key].push(route);
			}

			if (index[length])
				index[length].push(route);
			else
				index[length] = [route];

		} else
			index[length + '/' + route.url[0]].push(route);
	}

	routes.index = index;
}

function checkflags(ctrl, route, auth) {

	if (route.ext && !route.ext[ctrl.ext])
		return false;

	if (auth && route.auth && route.auth !== auth)
		return false;

	if (route.flags.referrer || route.flags.referer) {
		if (!ctrl.headers.referer || ctrl.headers.referer.indexOf(ctrl.headers.host) === -1)
			return false;
	}

	if (route.flags.json && ctrl.datatype !== 'json')
		return false;

	if (route.flags.xml && ctrl.datatype !== 'xml')
		return false;

	if (route.flags.debug && !DEBUG)
		return false;

	if (route.flags.release && DEBUG)
		return false;

	if (route.flags.xhr && !ctrl.xhr)
		return false;

	if (route.flags.upload && ctrl.datatype !== 'multipart')
		return false;

	if (route.flags.mobile && !ctrl.mobile)
		return false;

	if (route.flags.robot && !ctrl.robot)
		return false;

	return true;
}

function compareflags(ctrl, routes, auth) {
	for (let route of routes) {
		if (checkflags(ctrl, route, auth))
			return route;
	}
}

function comparedynamic(ctrl, routes, auth, skip) {
	for (let route of routes) {
		if (route.compare(ctrl) && (skip || checkflags(ctrl, route, auth)))
			return route;
	}
}

function lookuproute(ctrl, cache, auth, skip) {

	var arr = ctrl.split2;
	var length = arr.length;
	var key = ctrl.uri.key;
	var route;

	// Checks fixed URL
	var routes = cache[key[key.length - 1] === '/' ? key.substring(1, key.length - 1) : key.substring(1)];
	if (routes) {
		route = skip ? routes[0] : compareflags(ctrl, routes, auth);
		if (route)
			return route;
	}

	// Dynamic routes
	if (cache.D && !(length === 1 && arr[0] === '/')) {

		let index = cache.D.index;

		routes = index[length + '/' + arr[0]] || index[length];
		route = routes ? comparedynamic(ctrl, routes, auth, skip) : null;

		if (!route && index.wildcard.length)
			route = comparedynamic(ctrl, index.wildcard, auth, skip);

		if (route)
			return route;
	}

	// Wildcard
	key = arr.join('/');

	for (let i = 0; i < length; i++) {
		routes = cache[key + '/*'];
		if (routes) {
			route = skip ? routes[0] : compareflags(ctrl, routes, auth);
			if (route)
				return route;
		}
		key = key.substring(0, key.lastIndexOf('/'));
	}

	routes = cache['/*'];
	return (routes ? skip ? routes[0] : compareflags(ctrl, routes, auth) : null) || null;
}

exports.lookup = function(ctrl, auth = 0, skip = false) {

	// auth 0: does not matter
	// auth 1: logged
	// auth 2: unlogged

	var cache = F.routes.routescache[ctrl.method];
	return cache ? lookuproute(ctrl, cache, auth, skip) : null;
};

exports.split = function(url, lowercase) {

	if (url[0] === '/')
		url = url.substring(1);

	if (url[url.length - 1] === '/')
		url = url.substring(0, url.length - 1);

	let count = 0;
	let end = 0;
	let arr = [];
	let tmp;

	for (let i = 0; i < url.length; i++) {
		switch (url[i]) {
			case '/':
				if (count === 0) {
					tmp = url.substring(end + (arr.length ? 1 : 0), i);
					if (lowercase && tmp[0] !== '{')
						tmp = tmp.toLowerCase();
					arr.push(tmp);
					end = i;
				}
				break;
			case '{':
				count++;
				break;
			case '}':
				count--;
				break;
		}
	}

	if (!count) {
		tmp = url.substring(end + (arr.length ? 1 : 0), url.length);
		if (lowercase && tmp[0] !== '{')
			tmp = tmp.toLowerCase();
		arr.push(tmp);
	}

	if (arr.length === 1 && !arr[0])
		arr[0] = '/';

	return arr;
};

// Compares the hostname of the origin (without the scheme and the port) with wildcards, e.g. "*.domain.com" is kept as ".domain.com"
function corswildcard(origin, wildcard) {

	let beg = origin.indexOf('://');

	beg = beg === -1 ? 0 : beg + 3;

	// The origin can't contain a path
	if (origin.indexOf('/', beg) !== -1)
		return false;

	// The port
	let end = origin.indexOf(':', beg);
	if (end === -1)
		end = origin.length;

	for (let i = 0; i < wildcard.length; i++) {
		let m = wildcard[i];
		// The hostname must end with the wildcard (a wildcard with a port is compared with the whole origin)
		if (((end - m.length) >= beg && origin.endsWith(m, end)) || (end !== origin.length && (origin.length - m.length) >= beg && origin.endsWith(m)))
			return true;
	}

	return false;
}

exports.lookupcors = function(ctrl) {

	// Custom handling
	if (F.def.onCORS) {
		F.def.onCORS(ctrl);
		return false;
	}

	let origin = ctrl.headers.origin || '';

	if (F.config.$cors !== '*') {

		// The same origin: "scheme://" + host (the char before the host must be "/")
		let host = ctrl.headers.host;
		let index = host ? origin.length - host.length : 0;

		if (index < 3 || origin.charCodeAt(index - 1) !== 47 || !origin.endsWith(host)) {

			let cors = F.temporary.cors;

			if (!cors || (cors.strict[origin] !== 1 && (!cors.wildcard.length || !corswildcard(origin, cors.wildcard)))) {
				ctrl.fallback(400, 'Invalid origin (CORS)');
				return false;
			}
		}
	}

	// The response depends on the origin
	ctrl.response.headers.vary = 'Origin';
	ctrl.response.headers['access-control-allow-origin'] = origin;
	ctrl.response.headers['access-control-allow-credentials'] = 'true';
	ctrl.response.headers['access-control-allow-methods'] = '*';
	ctrl.response.headers['access-control-allow-headers'] = '*';
	ctrl.response.headers['access-control-expose-headers'] = '*';

	if (ctrl.method === 'OPTIONS') {

		// Browsers don't accept "*" in requests with credentials
		let method = ctrl.headers['access-control-request-method'];
		let headers = ctrl.headers['access-control-request-headers'];

		if (method)
			ctrl.response.headers['access-control-allow-methods'] = method;

		if (headers)
			ctrl.response.headers['access-control-allow-headers'] = headers;

		ctrl.flush();
		return false;
	}

	// Continue
	return true;

};

exports.lookupfile = function(ctrl, auth = 0) {
	if (F.routes.files.length) {

		// fixed name
		let route = F.routes.filescache[ctrl.url];
		if (route)
			return route;

		// fixed extension
		route = F.routes.filescache['.' + ctrl.extension];
		if (route)
			return route;

		let key = '';
		for (let i = 0; i < ctrl.split2.length - 1; i++)
			key += (i ? '/' : '') + ctrl.split2[i];

		if (!key)
			key = '/';

		let routes = F.routes.filescache[key];
		if (routes)
			return compareflags(ctrl, routes, auth);

		// Wildcard
		key = ctrl.split2.join('/');

		for (let i = 0; i < ctrl.split2.length; i++) {
			let item = F.routes.filescache[key + '/*'];
			if (item)
				return item[0];
			key = key.substring(0, key.lastIndexOf('/'));
		}
	}
};

exports.lookupwebsocket = function(ctrl, auth = 0, skip = false) {

	// auth 0: does not matter
	// auth 1: logged
	// auth 2: unlogged

	return lookuproute(ctrl, F.routes.websocketscache, auth, skip);
};

function Proxy(url, target) {

	var t = this;

	t.url = url.toLowerCase();
	t.copypath = 'none'; // replace|extend|none

	if (typeof(target) === 'function')
		t.stream = target;
	else if ((/^(https|http):\/\//).test(target))
		t.target = F.TUtils.parseURI(target);
	else
		t.target = { socketPath: target };

	if (t.target) {
		if (t.target.href) {
			let index = t.target.href.indexOf('?');
			if (index !== -1)
				t.query = t.target.href.substring(index + 1);
			t.path = t.target.pathname[t.target.pathname.length - 1] === '/' ? t.target.pathname.substring(0, t.target.pathname.length - 1) : t.target.pathname;
		}

		t.uri = t.target;
	}
}

Proxy.prototype.copy = function(type) {

	// @type {String} none|replace|extend

	// "none":
	// PROXY('/cl/', 'https://yourdomain.com');
	// GET /cl/?q=search             --> https://yourdomain.com/?q=search');
	// GET /cl/something/?q=search   --> https://yourdomain.com/?q=search');

	// "replace":
	// PROXY('/cl/', 'https://yourdomain.com');
	// GET /cl/?q=search             --> https://yourdomain.com/');
	// GET /cl/something/?q=search   --> https://yourdomain.com/something/');

	// "extend":
	// PROXY('/cl/', 'https://yourdomain.com');
	// GET /cl/?q=search             --> https://yourdomain.com/?q=search');
	// GET /cl/something/?q=search   --> https://yourdomain.com/something/?q=search');

	var t = this;
	if (type === 'replace' && t.target.pathname.length > 1)
		type = 'extend';

	t.copypath = type;
	return t;
};

Proxy.prototype.after = function(callback) {
	// callback(response)
	var t = this;
	t.$after = callback;
	return t;
};

Proxy.prototype.timeout = function(timeout) {
	var t = this;
	t.$timeout = timeout ? timeout / 1000 : 0;
	return t;
};

Proxy.prototype.check = function(callback) {
	var t = this;
	// callback(ctrl)
	t.$check = callback;
	return t;
};

Proxy.prototype.before = function(callback) {
	// callback(uri, ctrl)
	var t = this;
	t.$before = callback;
	return t;
};

Proxy.prototype.remove = function() {
	var t = this;
	var index = F.routes.proxies.indexOf(t);
	if (index !== -1)
		F.routes.proxies.splice(index, 1);
};

exports.proxy = function(url, target) {

	// Apply proxy
	url = F.virtualpath(url);

	if (!target) {
		const index = F.routes.proxies.TfindIndex('url', url.toLowerCase());
		if (index !== -1)
			F.routes.proxies.splice(index, 1);
		return;
	}

	const proxy = new Proxy(url, target);
	F.routes.proxies.push(proxy);
	return proxy;
};

exports.lookupproxy = function(ctrl) {
	for (let proxy of F.routes.proxies) {
		let u = ctrl.uri.key.substring(0, proxy.url.length);
		if (u[u.length - 1] !== '/')
			u += '/';
		if (u === proxy.url && (!proxy.$check || proxy.$check(ctrl))) {
			F.stats.response.proxy++;
			proxycreate(proxy, ctrl);
			return true;
		}
	}
};

function proxyheadersws(header, headers) {

	const output = [];

	for (let key in headers) {
		const value = headers[key];
		if (value instanceof Array) {
			for (let item of value)
				output.push(key + ': ' + item);
		} else
			output.push(key + ': ' + value);
	}

	output.unshift(header);
	return output.join(NEWLINE) + NEWLINE + NEWLINE;
}

function proxycreate(proxy, ctrl) {

	if (proxy.stream) {
		F.stats.performance.external++;
		F.stats.request.external++;
		proxy.stream(ctrl);
		return;
	}

	var secured = proxy.uri.protocol === 'https:';
	var uri = {};

	if (proxy.uri.host) {
		uri.host = proxy.uri.host;
		uri.hostname = proxy.uri.hostname;
	} else
		uri.socketPath = proxy.uri.socketPath;

	var tmp;

	uri.method = ctrl.method === 'SOCKET' ? 'GET' : ctrl.method;
	uri.headers = ctrl.headers;
	ctrl.$proxy = proxy;

	if (uri.socketPath) {
		uri.path = (proxy.copypath == 'none' || proxy.copypath === 'replace' ? ctrl.url.substring(proxy.url.length - 1) : ctrl.uri.pathname) + (ctrl.uri.search ? ((proxy.uri.search && proxy.uri.search.length > 1 ? '&' : '?') + ctrl.uri.search) : '');
	} else {

		if (proxy.copypath === 'none') {
			uri.path = proxy.uri.path + (ctrl.uri.search ? ((proxy.uri.search && proxy.uri.search.length > 1 ? '&' : '?') + ctrl.uri.search) : '');
		} else if (proxy.copypath === 'replace') {
			uri.path = ctrl.url.substring(proxy.url.length - 1);
		} else if (proxy.copypath === 'extend') {
			tmp = ctrl.uri.pathname.substring(proxy.url.length) + (ctrl.uri.search ? ('?' + ctrl.uri.search) : '');
			uri.path = proxy.path + (tmp ? ((tmp[0] === '/' ? '' : '/') + tmp) : '') + (proxy.query ? (ctrl.uri.search ? ('&' + proxy.query) : ('?' + proxy.query)) : '');
		} else {
			tmp = ctrl.uri.pathname + (ctrl.uri.search ? ('?' + ctrl.uri.search) : '');
			uri.path = proxy.path + (tmp ? ((tmp[0] === '/' ? '' : '/') + tmp) : '') + (proxy.query ? (ctrl.uri.search ? ('&' + proxy.query) : ('?' + proxy.query)) : '');
		}

		if (proxy.uri.port)
			uri.port = proxy.uri.port;
	}

	if (!ctrl.iswebsocket && uri.headers.connection)
		delete uri.headers.connection;

	uri.headers['x-forwarded-for'] = ctrl.ip;
	uri.headers['x-forwarded-url'] = ctrl.url;
	uri.headers['x-forwarded-host'] = ctrl.headers.host;
	uri.agent = secured ? PROXY_KEEPALIVEHTTPS : PROXY_KEEPALIVE;

	delete uri.headers.host;

	proxy.$before && proxy.$before(uri, ctrl);
	F.stats.performance.external++;
	F.stats.request.external++;

	// ctrl.res {HttpResponse} or {Socket}
	if (ctrl.res.headersSent || ctrl.destroyed)
		return;

	var get = (ctrl.method === 'GET' || ctrl.method === 'HEAD' || ctrl.method === 'OPTIONS');
	var kind = secured ? F.Https : F.Http;
	var request = get && !ctrl.iswebsocket ? kind.get(uri, proxycreatecallback) : kind.request(uri, proxycreatecallback);

	request.on('error', proxyerror);
	request.on('abort', proxyerror);
	request.on('aborted', proxyerror);

	request.$controller = ctrl;
	request.$proxy = proxy;
	request.$timeout = ctrl.timeout = proxy.$timeout || F.config.$proxytimeout;
	request.iswebsocket = !!ctrl.iswebsocket;
	request.$destroy = proxyerror;

	if (!ctrl.iswebsocket && request.$timeout) {
		F.temporary.pending.push(ctrl);
		F.TUtils.onfinished(ctrl.res, function() {
			request.$destroyed = true;
			ctrl.destroyed = true;
		});
	}

	if (ctrl.iswebsocket) {

		ctrl.res.setTimeout(0);
		ctrl.res.setNoDelay(true);
		ctrl.res.setKeepAlive(true, 0);

		ctrl.iswebsocket && ctrl.head && ctrl.res.unshift(ctrl.head);
		request.on('response', function(proxyres) {

			if (request.$destroyed)
				return;

			if (!proxyres.upgrade) {
				ctrl.res.write(proxyheadersws('HTTP/' + proxyres.httpVersion + ' ' + proxyres.statusCode + ' ' + proxyres.statusMessage, proxyres.headers));
				proxyres.pipe(ctrl.res);
			}

		});

		request.on('upgrade', function(proxyres, proxysocket, proxyhead) {

			proxysocket.on('close', function() {
				ctrl.destroy();
				request.destroy();
				proxyres.destroy();
			});

			if (request.$destroyed)
				return;

			if (proxyhead && proxyhead.length)
				proxysocket.unshift(proxyhead);

			ctrl.res.write(proxyheadersws('HTTP/1.1 101 Switching Protocols', proxyres.headers));
			proxysocket.pipe(ctrl.res).pipe(proxysocket);
		});
	}

	if (get)
		request.end();
	else
		ctrl.req.pipe(request, PROXY_OPTIONS);
}

function proxydestroy(self, err) {
	if (!self.$destroyed) {
		self.$destroyed = true;
		if (self.$controller) {
			if (self.$controller.socket)
				self.$controller.destroy();
			else
				self.$controller.fallback(503, err);
		}
		self.destroy();
	}
}

function proxyerror(err) {
	proxydestroy(this, err);
}

function proxycreatecallback(response) {
	var self = this;
	if (!self.$destroyed) {
		let ctrl = self.$controller;
		ctrl.released = true;
		ctrl.destroyed = true;
		ctrl.$proxy.$after && self.$proxy.$after(response);
		ctrl.res.writeHead && ctrl.res.writeHead(response.statusCode, response.headers);
		response.pipe(ctrl.res, PROXY_OPTIONS);
	}
}
