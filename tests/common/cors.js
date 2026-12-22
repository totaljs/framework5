/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const PORT = 8504;

CONF.$imprint = false;

// Returns the allowed origin, or the status code when the origin is refused
function request(origin, host, path) {
	return new Promise(function(resolve) {
		var req = Http.request({ host: '127.0.0.1', port: PORT, path: path || '/cors/', method: 'GET', headers: { Origin: origin, Host: host || 'example.com' } }, function(res) {
			res.resume();
			res.on('end', () => resolve({ status: res.statusCode, origin: res.headers['access-control-allow-origin'], credentials: res.headers['access-control-allow-credentials'], vary: res.headers.vary }));
		});
		req.on('error', () => resolve({ status: 0 }));
		req.end();
	});
}

async function check(items, allowed) {
	var errors = [];
	for (let item of items) {
		let origin = item instanceof Array ? item[0] : item;
		let host = item instanceof Array ? item[1] : '';
		let response = await request(origin, host);
		let is = response.status === 200 && response.origin === origin && response.credentials === 'true';
		if (is !== allowed || (!allowed && (response.status !== 400 || response.origin)))
			errors.push(origin + (host ? (' [' + host + ']') : '') + ' (' + response.status + ')');
	}
	return errors.length ? errors.join(', ') : null;
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	ROUTE('GET /cors/', $ => $.json({ success: true }));
	ROUTE('GET /html/', $ => $.html('<b>CORS</b>'));

	Test.push('CORS', function(next) {

		setTimeout(async function() {

			CORS('https://app.trusted.com,*.partner.com,*.local.test:3000');

			Test.print('The same origin', await check(['https://example.com', 'http://example.com', ['https://api.example.com:8080', 'api.example.com:8080']], true));
			Test.print('A domain ending with the host is refused', await check(['https://evilexample.com', 'https://example.com.evil.com', ['https://evil.com', ''], ['https://notapi.example.com', 'api.example.com'], 'example.com', 'constructor', '__proto__'], false));
			Test.print('Allowed origins', await check(['https://app.trusted.com'], true));
			Test.print('Not allowed origins', await check(['https://evil.com', 'https://app.trusted.com.evil.com', 'https://xapp.trusted.com', 'http://app.trusted.com', 'https://app.trusted.com:8443'], false));
			Test.print('Wildcards', await check(['https://a.partner.com', 'https://a.b.partner.com', 'http://a.partner.com', 'https://a.partner.com:8443', 'https://a.local.test:3000'], true));
			Test.print('A domain which only contains the wildcard is refused', await check(['https://a.partner.com.evil.com', 'https://evil.com/?x=.partner.com', 'https://evil.com/.partner.com', 'https://partner.com', 'https://a.partner.com.evil.com:8443', 'https://a.local.test:3001', 'https://a.local.test'], false));

			var response = await request('https://app.trusted.com', '', '/html/');
			Test.print('The response varies according to the origin', (response.vary || '').split(', ').includes('Origin') ? null : ('vary: ' + response.vary));

			// Everything is allowed
			CORS('*');
			Test.print('CORS(\'*\') allows everything', await check(['https://evil.com', 'https://a.partner.com.evil.com', 'http://localhost:3000'], true));


			next();

		}, 300);
	});

	Test.run();
});
