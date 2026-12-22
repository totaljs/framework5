/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const Https = require('https');
const Net = require('net');
const Zlib = require('zlib');
const U = F.TUtils;
const PORT = 8527; // + 8528 another host, 8529 HTTPS, 8530 proxy A, 8532 proxy B
const URLADDRESS = 'http://127.0.0.1:' + PORT;

// A self-signed certificate for "example.test", it's used by this test only
const CERT = '-----BEGIN CERTIFICATE-----\nMIIBZDCCAQqgAwIBAgIUUBd6l8NYkTEheugha4qcvOP8i8wwCgYIKoZIzj0EAwIw\nFzEVMBMGA1UEAwwMZXhhbXBsZS50ZXN0MCAXDTI2MTIyMjA4MjExOFoYDzIxMjYx\nMTI4MDgyMTE4WjAXMRUwEwYDVQQDDAxleGFtcGxlLnRlc3QwWTATBgcqhkjOPQIB\nBggqhkjOPQMBBwNCAAS/mMXOi16kotUDqpn9MsTFtR4xJu2ofrJWCwTo8zqw7rCS\n8CxE2royXcPqxnOY2uv+PQYquvJnxLCFv9DRVeCgozIwMDAdBgNVHQ4EFgQUoZ84\nHhxbIrK/+wHlchEPTjtFvEMwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNI\nADBFAiEA+uF8OVOS4m+fqCdKRM7IOkUtTE+0w18U94HTT8TI8vECICzhM2NvovRz\n/i1rT1Z3fMBNDRMyz+HHBAU8lLe52jL9\n-----END CERTIFICATE-----';
const KEY = '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgklNIaLz0q5q8SUdU\nf13e5/tadDnuiwv29WOYNTxwKtChRANCAAS/mMXOi16kotUDqpn9MsTFtR4xJu2o\nfrJWCwTo8zqw7rCS8CxE2royXcPqxnOY2uv+PQYquvJnxLCFv9DRVeCg\n-----END PRIVATE KEY-----';

var last = {};
var proxylog = [];
var gzip = Zlib.gzipSync('compressed');

function handler(req, res) {
	var chunks = [];
	req.on('data', chunk => chunks.push(chunk));
	req.on('end', function() {

		var url = req.url;
		last = { url: url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString('latin1') };

		var redirect = function(status, location, cookies) {
			var headers = { location: location };
			if (cookies)
				headers['set-cookie'] = cookies;
			res.writeHead(status, headers);
			res.end();
		};

		if (url.substring(0, 10) === '/redirect-')
			return redirect(+url.substring(10), '/ok');

		switch (url) {
			case '/dir/relative':
				return redirect(302, 'page');
			case '/nolocation':
				res.writeHead(302, { 'content-type': 'text/plain' });
				return res.end('nolocation');
			case '/another':
				return redirect(302, 'http://localhost:' + (PORT + 1) + '/ok', 'token=1; path=/');
			case '/same':
				return redirect(302, '/ok', ['a=100%; path=/', 'b=2']);
			case '/stalled':
				res.writeHead(200, { 'content-type': 'text/plain' });
				return res.write('abc');
			case '/slow':
				res.writeHead(200, { 'content-type': 'text/plain' });
				var count = 0;
				var timer = setInterval(function() {
					res.write('x');
					if (++count === 6) {
						clearInterval(timer);
						res.end();
					}
				}, 100);
				return;
			case '/interrupted':
				res.writeHead(200, { 'content-type': 'text/plain', 'content-length': 100 });
				res.write('abc');
				return setTimeout(() => req.socket.destroy(), 50);
			case '/badgzip':
				res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
				return res.end('this is not gzip');
			case '/gzip':
				res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
				return res.end(req.method === 'HEAD' ? undefined : gzip);
			case '/emptygzip':
				res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
				return res.end();
			case '/big':
				res.writeHead(200, { 'content-type': 'text/plain' });
				return res.end(Buffer.alloc(300 * 1024, 97));
		}

		res.writeHead(200, { 'content-type': 'text/plain' });
		res.end('OK');
	});
}

function proxy(name) {
	var server = Http.createServer(function(req, res) {
		proxylog.push(name + ' ' + req.method + ' ' + (req.headers['proxy-authorization'] ? 'auth' : 'anonymous'));
		res.end('PROXY');
	});
	server.on('connect', function(req, socket) {
		proxylog.push(name + ' CONNECT ' + (req.headers['proxy-authorization'] ? 'auth' : 'anonymous'));
		socket.on('error', NOOP);
		if (req.url === 'denied.test:443')
			return socket.end('HTTP/1.1 407 Denied\r\n\r\n');
		if (req.url === 'stalled.test:443')
			return;
		var target = Net.connect(PORT + 2, '127.0.0.1', function() {
			socket.write('HTTP/1.1 200 OK\r\n\r\n');
			target.pipe(socket);
			socket.pipe(target);
		});
		target.on('error', NOOP);
	});
	return server;
}

// Returns { count, err, status, body }, "count" is a count of callback executions
function request(opt) {
	return new Promise(function(resolve) {
		var output = { count: 0 };
		var timeout = setTimeout(() => resolve(output), 3000);
		if (!opt.timeout)
			opt.timeout = 1000;
		U.request(opt, function(err, response) {
			output.count++;
			output.err = err ? (err.message || err.toString()) : null;
			output.status = response.status;
			output.body = response.body;
			output.cookies = response.cookies;
			clearTimeout(timeout);
			setTimeout(resolve, 30, output);
		});
	});
}

var listen = (server, port) => new Promise(resolve => server.listen(port, () => resolve(server)));

Test.push('Request fixes', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail || null).substring(0, 400)));
	var success = (name, res, body) => check(name, res.count === 1 && !res.err && res.status === 200 && res.body === (body || 'OK'), res);
	var failed = (name, res, status) => check(name, res.count === 1 && res.err && res.status === (status || 0), res);

	setTimeout(async function() {

		var servers = [];
		var res;

		try {

			servers.push(await listen(Http.createServer(handler), PORT));
			servers.push(await listen(Http.createServer(handler), PORT + 1));
			servers.push(await listen(Https.createServer({ key: KEY, cert: CERT }, handler), PORT + 2));
			servers.push(await listen(proxy('A'), PORT + 3));
			servers.push(await listen(proxy('B'), PORT + 5));

			// Redirects
			for (var status of [301, 302, 307, 308]) {
				res = await request({ url: URLADDRESS + '/redirect-' + status, method: 'POST', type: 'json', body: '{}' });
				success('Redirect ' + status, res);
				check('Redirect ' + status + ' keeps the method', last.method === 'POST' && last.body === '{}', last);
			}

			success('Redirect 303', await request({ url: URLADDRESS + '/redirect-303', method: 'POST', type: 'json', body: '{}' }));
			check('Redirect 303 changes the method to GET', last.method === 'GET' && !last.body && !last.headers['content-type'] && !last.headers['content-length'], last);

			res = await request({ url: URLADDRESS + '/redirect-307', noredirect: true });
			check('Redirect 307 with "noredirect"', res.count === 1 && res.status === 307, res);

			success('Relative redirect', await request({ url: URLADDRESS + '/dir/relative' }));
			check('Relative redirect resolves the address', last.url === '/dir/page', last);

			res = await request({ url: URLADDRESS + '/nolocation' });
			check('Redirect without a location', res.count === 1 && !res.err && res.status === 302, res);

			success('Redirect to a different server', await request({ url: URLADDRESS + '/another', headers: { Authorization: 'Bearer 123', 'X-Test': '1' }, cookies: { sid: '1' }}));
			check('Redirect to a different server does not send credentials', last.headers.host === 'localhost:' + (PORT + 1) && !last.headers.authorization && !last.headers.cookie && last.headers['x-test'] === '1', last);

			res = await request({ url: URLADDRESS + '/same', headers: { Authorization: 'Bearer 123' }, cookies: { sid: '1' }});
			success('Redirect in the same server', res);
			check('Redirect in the same server keeps credentials', last.headers.authorization === 'Bearer 123' && last.headers.cookie === 'sid=1; a=100%; b=2', last);
			check('Redirect returns cookies', res.cookies && res.cookies.a === '100%' && res.cookies.b === '2', res);

			// Broken responses
			failed('Stalled response', await request({ url: URLADDRESS + '/stalled', timeout: 300 }), 408);
			failed('Interrupted response', await request({ url: URLADDRESS + '/interrupted' }));
			failed('Invalid gzip', await request({ url: URLADDRESS + '/badgzip' }));
			success('Slow response with data', await request({ url: URLADDRESS + '/slow', timeout: 300 }), 'xxxxxx');
			success('Gzip', await request({ url: URLADDRESS + '/gzip' }), 'compressed');
			res = await request({ url: URLADDRESS + '/gzip', method: 'HEAD' });
			check('HEAD with gzip', res.count === 1 && !res.err && res.status === 200, res);

			res = await request({ url: URLADDRESS + '/emptygzip' });
			check('Empty body with gzip', res.count === 1 && !res.err && res.status === 200 && res.body === '', res);

			// Limit
			failed('Response over the limit', await request({ url: URLADDRESS + '/big', limit: 100 }));
			success('Response in the limit', await request({ url: URLADDRESS + '/big', limit: 300 }), 'a'.repeat(300 * 1024));

			// Files
			res = await request({ url: URLADDRESS + '/ok', method: 'POST', files: [{ name: 'file', filename: '/not/existing/file.txt' }]});
			failed('Missing file', res);
			check('Missing file returns the reason', (res.err || '').indexOf('ENOENT') !== -1, res);
			success('File', await request({ url: URLADDRESS + '/ok', method: 'POST', body: { 'a"b': 1 }, files: [{ name: 'file', filename: 'a"\r\nX: 1.txt', buffer: Buffer.from('content') }]}));
			check('Names in the multipart are escaped', last.body.indexOf('filename="a%22%0D%0AX: 1.txt"') !== -1 && last.body.indexOf('name="a%22b"') !== -1, last);
			success('File from the disk', await request({ url: URLADDRESS + '/ok', method: 'POST', files: [{ name: 'file', filename: __filename }]}));
			check('Content of the file from the disk', last.body.indexOf('Content of the file from the disk') !== -1);

			// Repeated usage of options
			var opt = { url: URLADDRESS + '/ok', query: { a: 1 }};
			await request(opt);
			success('Options can be used repeatedly', await request(opt));
			check('Query is not duplicated', last.url === '/ok?a=1', last);

			// HTTPS
			success('HTTPS with "insecure"', await request({ url: 'https://127.0.0.1:' + (PORT + 2) + '/ok', insecure: true }));
			success('HTTPS with "insecure" and redirect', await request({ url: 'https://127.0.0.1:' + (PORT + 2) + '/redirect-302', insecure: true }));
			failed('HTTPS without "insecure"', await request({ url: 'https://127.0.0.1:' + (PORT + 2) + '/ok' }));

			// Proxy
			var a = 'http://user:password@127.0.0.1:' + (PORT + 3);
			var b = 'http://127.0.0.1:' + (PORT + 5);
			success('Proxy: HTTP', await request({ url: 'http://example.test/', proxy: a }), 'PROXY');
			success('Proxy: HTTPS with "insecure"', await request({ url: 'https://example.test/ok', proxy: a, insecure: true }));
			failed('Proxy: HTTPS without "insecure"', await request({ url: 'https://example.test/ok', proxy: a }));
			success('Proxy: HTTP after HTTPS', await request({ url: 'http://example.test/', proxy: a }), 'PROXY');
			success('Proxy without authorization', await request({ url: 'https://example.test/ok', proxy: b, insecure: true }));
			check('Proxy authorization is not shared', proxylog.join() === 'A GET auth,A CONNECT auth,A CONNECT auth,A GET auth,B CONNECT anonymous', proxylog);
			failed('Proxy: denied', await request({ url: 'https://denied.test/', proxy: b }));
			failed('Proxy: stalled', await request({ url: 'https://stalled.test/', proxy: b, timeout: 300 }), 408);
			failed('Proxy: refused', await request({ url: 'https://example.test/', proxy: 'http://127.0.0.1:1' }));

		} catch (e) {
			check('Unexpected exception', false, e.stack);
		}

		for (var server of servers) {
			server.close();
			server.closeAllConnections && server.closeAllConnections();
		}

		next();

	}, 500);

});

Test.run(() => process.exit(0));
