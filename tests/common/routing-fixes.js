/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8511;
const Http = require('http');

CONF.$imprint = false;
CONF.secret_csrf = 'csrf-secret';

// Runs one check: "fn(done)" calls "done(error)" once, a check that does not finish fails
function check(name, fn) {
	return function(resume) {
		let finished = false;
		const done = function(err) {
			if (finished)
				return;
			finished = true;
			clearTimeout(timeout);
			Test.print(name, err || null);
			resume();
		};
		const timeout = setTimeout(() => done('The check did not finish'), 3000);
		fn(done).catch(e => done(e + ''));
	};
}

function call(method, url, headers, body) {
	return new Promise(function(resolve) {
		const req = Http.request({ host: '127.0.0.1', port: PORT, path: url, method: method, agent: false, timeout: 1000, headers: Object.assign({ 'user-agent': 'test' }, body ? { 'content-type': 'application/json' } : {}, headers) }, function(res) {
			const buffer = [];
			res.on('data', chunk => buffer.push(chunk));
			res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(buffer).toString('utf8') }));
		});
		req.on('timeout', () => req.destroy());
		req.on('error', () => resolve({ status: 0, body: 'No answer' }));
		req.end(body ? JSON.stringify(body) : undefined);
	});
}

function open(url) {
	return new Promise(function(resolve) {
		const client = new WebSocket('ws://127.0.0.1:' + PORT + url);
		client.onopen = function() {
			resolve(true);
			client.close();
		};
		client.onerror = () => resolve(false);
	});
}

// The middleware of each request
var log = [];

NEWMIDDLEWARE('Log', function($, next) {
	log.push('Log');
	next();
});

NEWMIDDLEWARE('Second', function($, next) {
	log.push('Second');
	next();
});

NEWMIDDLEWARE('Admin', function($, next) {
	log.push('Admin:' + ($.user ? $.user.id : ''));
	if ($.headers['x-admin'])
		next();
	else
		$.invalid(401);
});

AUTH(function($) {
	if ($.headers['x-user'])
		$.success({ id: $.headers['x-user'] });
	else
		$.invalid();
});

NEWACTION('RoutingFixes', { action: $ => $.callback($.params.id || $.query.q || 'done') });

// The middleware of an endpoint declared first, later and with the authorization
ROUTE('API /first/ -open --> RoutingFixes');
ROUTE('API /first/ -admin #Admin --> RoutingFixes');
ROUTE('API /first/ +both #Log #Admin #Second --> RoutingFixes');
ROUTE('API /first/ -item/{id} #Admin --> RoutingFixes');
ROUTE('+API /first/ -private #Admin --> RoutingFixes');
ROUTE('API /first/ -custom #Admin', $ => $.plain('custom'));
ROUTE('API /first/ -xhr @xhr --> RoutingFixes');
ROUTE('API /first/ -debug @debug --> RoutingFixes');
ROUTE('API /first/ -csrf @csrf --> RoutingFixes');

// The middleware of the first endpoint belongs to the whole route
ROUTE('API /second/ -one #Log --> RoutingFixes');
ROUTE('API /second/ -two #Log #Second --> RoutingFixes');
ROUTE('API /second/ -three --> RoutingFixes');

ROUTE('GET /token/', $ => $.plain($.csrf()));
ROUTE('GET /hello/', $ => $.plain('hello'));
ROUTE('FILE /files/*.txt', $ => $.plain($.url));
ROUTE('FILE /protected/*.txt #Log #Admin', $ => $.plain($.url));
ROUTE('FILE /fixed.txt #Log', $ => $.plain($.url));

NEWMIDDLEWARE('Refuse', $ => $.destroy());
ROUTE('SOCKET /refused/ #Missing #Refuse', $ => $.autodestroy());
ROUTE('SOCKET /opened/ #Missing', $ => $.autodestroy());

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Routing fixes', function(next) {

		const arr = [];
		const api = async function(url, schema, headers) {
			log = [];
			const response = await call('POST', url, headers, { schema: schema, data: {} });
			return response.status + ' ' + response.body.replace(/"/g, '').substring(0, 6) + ' ' + log.join(',');
		};

		const compare = (value, expected) => value === expected ? null : ('Expected "' + expected + '", got "' + value + '"');

		arr.push(resume => setTimeout(resume, 300));

		arr.push(check('API: an endpoint without a middleware', async done => done(compare(await api('/first/', 'open'), '200 done '))));
		arr.push(check('API: the middleware of a later endpoint refuses', async done => done(compare(await api('/first/', 'admin'), '401 [{erro Admin:'))));
		arr.push(check('API: the middleware of a later endpoint continues', async done => done(compare(await api('/first/', 'admin', { 'x-admin': 1 }), '200 done Admin:'))));
		arr.push(check('API: the middleware with a query in the schema', async done => done(compare(await api('/first/', 'admin?q=query'), '401 [{erro Admin:'))));
		arr.push(check('API: the query is kept after the middleware', async done => done(compare(await api('/first/', 'admin?q=query', { 'x-admin': 1 }), '200 query Admin:'))));
		arr.push(check('API: the middleware with params refuses', async done => done(compare(await api('/first/', 'item/123'), '401 [{erro Admin:'))));
		arr.push(check('API: the middleware with params continues', async done => done(compare(await api('/first/', 'item/123', { 'x-admin': 1 }), '200 123 Admin:'))));
		arr.push(check('API: more middleware of a "+" endpoint refuse', async done => done(compare(await api('/first/', 'both'), '401 [{erro Log,Admin:'))));
		arr.push(check('API: more middleware of a "+" endpoint continue', async done => done(compare(await api('/first/', 'both', { 'x-admin': 1 }), '200 done Log,Admin:,Second'))));
		arr.push(check('API: the authorization goes before the middleware of the endpoint', async done => done(compare(await api('/first/', 'private', { 'x-admin': 1 }), '401 <!DOCT '))));
		arr.push(check('API: the middleware of an authorized endpoint refuses', async done => done(compare(await api('/first/', 'private', { 'x-user': 'peter' }), '401 [{erro Admin:peter'))));
		arr.push(check('API: the middleware of an authorized endpoint continues', async done => done(compare(await api('/first/', 'private', { 'x-user': 'peter', 'x-admin': 1 }), '200 done Admin:peter'))));
		arr.push(check('API: the middleware of an endpoint with a function', async done => done(compare(await api('/first/', 'custom'), '401 [{erro Admin:'))));

		arr.push(check('API: the flag "@xhr" of a later endpoint', async function(done) {
			const a = await api('/first/', 'xhr');
			const b = await api('/first/', 'xhr', { 'x-requested-with': 'XMLHttpRequest' });
			done(compare(a + '|' + b, '400 <!DOCT |200 done '));
		}));

		arr.push(check('API: the flag "@debug" of a later endpoint', async done => done(compare(await api('/first/', 'debug'), '400 <!DOCT '))));

		arr.push(check('API: the flag "@csrf" of a later endpoint', async function(done) {
			const token = (await call('GET', '/token/')).body;
			const a = await api('/first/', 'csrf');
			const b = await api('/first/', 'csrf', { 'x-csrf-token': token });
			done(compare(a + '|' + b, '403 <!DOCT |200 done '));
		}));

		arr.push(check('API: the middleware of the first endpoint runs once for each endpoint', async function(done) {
			const a = await api('/second/', 'one');
			const b = await api('/second/', 'two');
			const c = await api('/second/', 'three');
			done(compare(a + '|' + b + '|' + c, '200 done Log|200 done Log,Second|200 done Log'));
		}));

		arr.push(check('API: an unknown endpoint gets an answer', async function(done) {
			const a = await api('/first/', 'unknown');
			const b = await api('/first/', 'constructor');
			const c = await api('/first/', '__proto__');
			done(compare(a + '|' + b + '|' + c, '400 <!DOCT |400 <!DOCT |400 <!DOCT '));
		}));

		arr.push(check('FILE: a route with a middleware', async function(done) {
			log = [];
			const a = await call('GET', '/files/a.txt');
			const b = await call('GET', '/protected/b.txt');
			const c = await call('GET', '/protected/c.txt', { 'x-admin': 1 });
			const d = await call('GET', '/fixed.txt');
			done(compare([a.body, b.status, c.body, d.body, log.join(',')].join('|'), '/files/a.txt|401|/protected/c.txt|/fixed.txt|Log,Admin:,Log,Admin:,Log'));
		}));

		arr.push(check('WebSocket: an unregistered middleware does not skip the next one', async function(done) {
			const a = await open('/refused/');
			const b = await open('/opened/');
			done(compare(a + '|' + b, 'false|true'));
		}));

		arr.async(next);
	});

	Test.run();
});
