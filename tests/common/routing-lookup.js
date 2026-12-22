/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const PORT = 8524;

CONF.$imprint = false;

var R = F.TRouting;

// A simple implementation without any index: routes are compared one by one
function reference(ctrl, list, auth, skip) {

	var ok = function(route) {
		return skip || ((!auth || !route.auth || route.auth === auth) && (!route.flags.xhr || ctrl.xhr) && (!route.flags.json || ctrl.datatype === 'json'));
	};

	var path = ctrl.split2.join('/') || '/';
	var isdynamic = route => route.url.some(n => n[0] === '{');
	var name = route => route.url.join('/');

	// 1. fixed
	for (let route of list) {
		if (!isdynamic(route) && !route.wildcard && name(route) === path && ok(route))
			return route;
	}

	// 2. dynamic
	for (let route of list) {
		if (isdynamic(route) && (route.wildcard || route.url.length === ctrl.split2.length) && route.url.every((n, i) => n[0] === '{' || n === ctrl.split2[i]) && ok(route))
			return route;
	}

	// 3. wildcards, from the longest one
	for (let i = ctrl.split2.length; i >= 0; i--) {
		let tmp = i ? ctrl.split2.slice(0, i).join('/') : '/';
		for (let route of list) {
			if (!isdynamic(route) && route.wildcard && name(route) === tmp && ok(route))
				return route;
		}
	}

	return null;
}

function create(url, method, xhr, datatype) {
	var uri = F.TUtils.parseURI2(url);
	return { method: method, uri: uri, url: uri.pathname, split: uri.split, split2: uri.split.map(n => n.toLowerCase()), headers: { host: 'localhost' }, ext: uri.ext, extension: uri.ext, xhr: xhr, datatype: datatype };
}

Test.push('Routing lookup', function(next) {

	var check = (name, err) => Test.print(name, err ? (typeof(err) === 'string' ? err : JSON.stringify(err)) : null);
	var action = $ => $.plain('OK ' + $.route.url2);
	var backup = { routes: F.routes.routes, websockets: F.routes.websockets };

	// A repeatable random generator
	var seed = 12345;
	var random = function(max) {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return Math.floor(seed / 2147483648 * max);
	};

	var segments = ['a', 'b', 'c', 'api', 'constructor', '{id}', '{name}'];
	var paths = ['a', 'b', 'c', 'api', 'x', 'A', 'constructor', '__proto__', 'd'];
	var flags = ['', '', '', ' @xhr', ' @json'];
	var auth = ['', '', '+', '-'];

	for (let type of ['routes', 'websockets']) {

		let errors = [];
		let found = 0;

		for (let i = 0; i < 60; i++) {

			F.routes.routes = [];
			F.routes.websockets = [];

			let count = random(40) + 1;
			for (let j = 0; j < count; j++) {
				let url = [];
				let length = random(5);
				for (let k = 0; k < length; k++)
					url.push(segments[random(segments.length)]);
				if (random(5) === 0)
					url.push('*');
				ROUTE(auth[random(4)] + (type === 'routes' ? 'GET' : 'SOCKET') + ' /' + url.join('/') + (url.length && url[url.length - 1] !== '*' ? '/' : '') + flags[random(5)], action);
			}

			R.sort();

			for (let j = 0; j < 200; j++) {

				let url = [];
				let length = random(6);
				for (let k = 0; k < length; k++)
					url.push(paths[random(paths.length)]);

				let ctrl = create('/' + url.join('/') + (url.length ? '/' : ''), 'GET', random(2) === 1, random(2) === 1 ? 'json' : '');
				let user = random(3);
				let skip = random(4) === 0;
				let expected = reference(ctrl, F.routes[type], user, skip);
				let current = type === 'routes' ? R.lookup(ctrl, user, skip) : R.lookupwebsocket(ctrl, user, skip);

				if (expected)
					found++;

				if (current !== expected && errors.length < 3)
					errors.push([ctrl.url, 'expected ' + (expected && expected.url2), 'got ' + (current && current.url2)]);
			}
		}

		check('Lookup of ' + type + ' returns the same route as a comparison one by one', errors.length ? errors : found < 1000 ? 'Few matches: ' + found : null);
	}

	F.routes.routes = backup.routes;
	F.routes.websockets = backup.websockets;

	// The order of registration
	ROUTE('GET /{category}/{id}/', action);
	ROUTE('GET /users/{id}/', action);
	R.sort();
	check('The first registered dynamic route is used', R.lookup(create('/users/1/', 'GET')).url2 === '/{category}/{id}/' ? null : 'A wrong route');
	F.routes.routes = [];

	// Removing
	ROUTE('GET /users/{id}/', action);
	var route = ROUTE('GET /users/{name}/', action);
	F.routes.routes[0].remove();
	check('A removed dynamic route is not used', R.lookup(create('/users/1/', 'GET')) === route ? null : 'A wrong route');
	route.remove();
	check('No route', R.lookup(create('/users/1/', 'GET')) == null ? null : 'Unexpected route');

	// HTTP
	ROUTE('GET /', action);
	ROUTE('GET /products/{id}/', action);
	ROUTE('GET /docs/*', action);
	ROUTE('FILE /down/*.*', action);
	ROUTE('FILE /all/*', action);
	F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

	setTimeout(async function() {

		var get = url => new Promise(function(resolve) {
			var req = Http.get({ host: '127.0.0.1', port: PORT, path: url, agent: false, timeout: 2000 }, function(res) {
				var body = '';
				res.on('data', chunk => body += chunk);
				res.on('end', () => resolve(res.statusCode + (res.statusCode === 200 ? ' ' + body : '')));
			});
			req.on('timeout', () => { req.destroy(); resolve('no response'); });
			req.on('error', err => resolve(err + ''));
		});

		var expected = {
			'/': '200 OK /',
			'/products/1/': '200 OK /products/{id}/',
			'/PRODUCTS/1': '200 OK /products/{id}/',
			'/docs/a/b/c/': '200 OK /docs/*',
			'/docs/': '200 OK /docs/*',
			'/down/a.txt': '200 OK /down/*.*',
			'/all/x/a.txt': '200 OK /all/*',
			'/constructor/': '404',
			'/__proto__/': '404',
			'/docs/constructor/': '200 OK /docs/*',
			'/constructor/a.js': '404',
			'/__proto__/a.js': '404'
		};

		for (let url in expected) {
			let response = await get(url);
			check('GET ' + url, response === expected[url] ? null : 'Expected "' + expected[url] + '", got "' + response + '"');
		}

		next();
	}, 500);
});

Test.run();
