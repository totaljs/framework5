/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const PORT = 8505;

CONF.$imprint = false;

var errors = [];
var calls = 0;

function request(method, path, token, body, query) {
	return new Promise(function(resolve) {

		var headers = { 'User-Agent': 'Total.js test' };

		if (token && !query)
			headers['X-Csrf-Token'] = token;

		if (body) {
			body = JSON.stringify(body);
			headers['Content-Type'] = 'application/json';
			headers['Content-Length'] = Buffer.byteLength(body);
		}

		var req = Http.request({ host: '127.0.0.1', port: PORT, path: path + (token && query ? ('?csrf=' + encodeURIComponent(token)) : ''), method: method, headers: headers }, function(res) {
			var chunks = [];
			res.on('data', chunk => chunks.push(chunk));
			res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
		});

		req.on('error', () => resolve({ status: 0, body: '' }));
		body && req.write(body);
		req.end();
	});
}

async function check(name, method, path, token, body) {

	var output = [];
	var response;

	// Without a token
	response = await request(method, path, null, body);
	response.status !== 403 && output.push('without a token: ' + response.status);

	// An invalid token
	response = await request(method, path, 'invalid-token-1234567890', body);
	response.status !== 403 && output.push('invalid token: ' + response.status);

	// A valid token
	response = await request(method, path, token, body);
	response.status !== 200 && output.push('valid token: ' + response.status + ' ' + response.body);

	Test.print(name, output.length ? output.join(', ') : null);
}

ON('error', e => errors.push(e));

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	ROUTE('GET /token/', $ => $.text($.csrf()));
	ROUTE('POST /protected/ @csrf', $ => $.success());
	ROUTE('POST /open/', $ => $.success());
	ROUTE('POST /middleware/ @csrf #csrfmiddleware', $ => $.success());
	ROUTE('POST /action/ --> Csrf/protected');
	ROUTE('POST /chain/ --> Csrf/protected Csrf/protected2 (response)');
	ROUTE('API /api/ -csrf_protected --> Csrf/open @csrf');
	ROUTE('API /api/ -csrf_open --> Csrf/open');
	ROUTE('API /api/ -csrf_action --> Csrf/protected');

	MIDDLEWARE('csrfmiddleware', ($, next) => next());

	NEWACTION('Csrf/open', {
		action: function($) {
			$.success();
		}
	});

	NEWACTION('Csrf/protected', {
		csrf: true,
		action: function($) {
			calls++;
			$.success();
		}
	});

	NEWACTION('Csrf/protected2', {
		csrf: true,
		action: function($) {
			calls++;
			$.success();
		}
	});

	// The action creates the route by itself
	NEWACTION('Csrf/route', {
		route: 'POST /actionroute/',
		csrf: true,
		action: function($) {
			$.success();
		}
	});

	Test.push('CSRF', function(next) {

		setTimeout(async function() {

			var response;

			// Without the secret: tokens can't be verified
			response = await request('POST', '/protected/');
			Test.print('Without "secret_csrf": the request is processed with a warning', response.status === 200 && errors.length === 1 ? null : (response.status + ', warnings: ' + errors.length));

			response = await request('POST', '/protected/');
			Test.print('The warning is printed only once', response.status === 200 && errors.length === 1 ? null : (response.status + ', warnings: ' + errors.length));

			CONF.secret_csrf = 'cSrFsEcReT123456';

			response = await request('GET', '/token/');

			var token = response.body;
			Test.print('A token', token && token.length > 10 ? null : ('token: ' + token));

			await check('A route with @csrf', 'POST', '/protected/', token);
			await check('A route with @csrf and a middleware', 'POST', '/middleware/', token);
			await check('An action with "csrf: true" in a route', 'POST', '/action/', token);
			await check('An action with "csrf: true" and with its own route', 'POST', '/actionroute/', token);
			await check('An API endpoint with @csrf', 'POST', '/api/', token, { schema: 'csrf_protected' });
			await check('An API endpoint with an action with "csrf: true"', 'POST', '/api/', token, { schema: 'csrf_action' });

			response = await request('POST', '/protected/', token, null, true);
			Test.print('A token in the query', response.status === 200 ? null : ('status: ' + response.status));

			calls = 0;
			response = await request('POST', '/chain/', token);
			Test.print('Chained actions', response.status === 200 && calls === 2 ? null : (response.status + ', calls: ' + calls));

			calls = 0;
			response = await request('POST', '/chain/');
			Test.print('Chained actions without a token', response.status === 403 && calls === 0 ? null : (response.status + ', calls: ' + calls));

			// Not protected
			response = await request('POST', '/open/');
			Test.print('A route without @csrf', response.status === 200 ? null : ('status: ' + response.status));

			response = await request('POST', '/api/', null, { schema: 'csrf_open' });
			Test.print('An API endpoint without @csrf in the same route', response.status === 200 ? null : ('status: ' + response.status));

			// An action called from the code isn't verified
			ACTION('Csrf/protected', {}).callback(function(err, response) {
				Test.print('An action called from the code', !err && response && response.success ? null : JSON.stringify(err));
				next();
			});

		}, 300);
	});

	Test.run();
});
