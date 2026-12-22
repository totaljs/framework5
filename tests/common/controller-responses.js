/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Http = require('http');
const Path = require('path');
const Zlib = require('zlib');
const PORT = 8525;

// The app has its own temporary directory
var dir = Fs.mkdtempSync(Path.join(require('os').tmpdir(), 'total5-controller-'));
F.dir(dir);

// Static files are cached in the release mode only
global.DEBUG = false;

CONF.$imprint = false;
CONF.$cors = '*';

Fs.mkdirSync(PATH.public(), { recursive: true });

const TEXT = 'Total.js framework '.repeat(100);
const LARGE = 'abcdefghij'.repeat(120000); // > 1 MB

Fs.writeFileSync(PATH.public('text.txt'), TEXT);
Fs.writeFileSync(PATH.public('large.txt'), LARGE);
Fs.writeFileSync(PATH.public('style.css'), 'body { color: red; }\n'.repeat(50));
Fs.writeFileSync(PATH.public('image.png'), Buffer.alloc(2000, 5));
Fs.writeFileSync(Path.join(dir, 'user1.txt'), 'user1 '.repeat(100));
Fs.writeFileSync(Path.join(dir, 'user2.txt'), 'user2 '.repeat(100));

ROUTE('GET /json/', $ => $.json({ ok: 1 }));
ROUTE('GET /invalid/', $ => $.invalid('Problem'));
ROUTE('GET /html/', $ => $.html('<b>OK</b>'));
ROUTE('GET /user/', $ => $.file(Path.join(dir, $.query.id + '.txt')));
ROUTE('GET /nocache/', function($) {
	$.response.cache = false;
	$.file(Path.join(dir, 'user1.txt'));
});
ROUTE('GET /broken/', $ => $.fallback(500, 'Secret'));
ROUTE('POST /upload/ @upload', async function($) {
	var output = {};
	var file = $.files[0];
	try {
		await file.copy(Path.join(dir, 'copy.txt'));
		output.copy = Fs.readFileSync(Path.join(dir, 'copy.txt'), 'utf8');
	} catch (e) {
		output.copy = e + '';
	}
	try {
		await file.copy(Path.join(dir, 'missing', 'copy.txt'));
		output.error = false;
	} catch (e) {
		output.error = e.code === 'ENOENT';
	}
	file.copy(Path.join(dir, 'copy2.txt'), function(err) {
		output.callback = !err && Fs.readFileSync(Path.join(dir, 'copy2.txt'), 'utf8') === output.copy;
		$.json(output);
	});
});

function request(url, headers, method, body) {
	return new Promise(function(resolve) {
		var req = Http.request({ host: '127.0.0.1', port: PORT, path: url, method: method || 'GET', headers: headers || {}, agent: false, timeout: 5000 }, function(res) {
			var chunks = [];
			res.on('data', chunk => chunks.push(chunk));
			res.on('end', function() {
				var buffer = Buffer.concat(chunks);
				var body = res.headers['content-encoding'] === 'gzip' && buffer.length ? Zlib.gunzipSync(buffer) : buffer;
				resolve({ status: res.statusCode, headers: res.headers, size: buffer.length, body: body.toString('utf8') });
			});
		});
		req.on('timeout', () => { req.destroy(); resolve({ status: 0, headers: {}, body: 'timeout' }); });
		req.on('error', err => resolve({ status: 0, headers: {}, body: err + '' }));
		req.end(body);
	});
}

F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

Test.push('Controller responses', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail || null).substring(0, 300)));
	var gzip = { 'accept-encoding': 'gzip, deflate' };

	setTimeout(async function() {

		try {

			var r, r2;

			// Compressed files
			r = await request('/text.txt', gzip);
			r2 = await request('/text.txt', gzip);
			check('A compressed file', r.status === 200 && r.headers['content-encoding'] === 'gzip' && r.body === TEXT && r2.body === TEXT && r2.headers['content-length'] == r2.size, r2.headers);

			var opened = F.stats.performance.open;
			var all = await Promise.all(new Array(20).fill(0).map(() => request('/text.txt', gzip)));
			check('Parallel requests', all.every(n => n.status === 200 && n.body === TEXT), all.length);
			check('The compressed file is sent from the memory', F.stats.performance.open - opened === 20, F.stats.performance.open - opened);

			r = await request('/text.txt');
			check('A file without compression', r.body === TEXT && !r.headers['content-encoding'], r.headers);

			r = await request('/text.txt', gzip, 'HEAD');
			check('HEAD', r.status === 200 && !r.size && r.headers['content-encoding'] === 'gzip', r.headers);

			r = await request('/text.txt', { 'accept-encoding': 'gzip', range: 'bytes=0-4' });
			check('Range', r.status === 206 && r.body === 'Total' && !r.headers['content-encoding'], r);

			r = await request('/large.txt', gzip);
			check('A large file is streamed', r.body === LARGE && r.headers['content-encoding'] === 'gzip' && !r.headers['content-length'], r.headers);

			r = await request('/style.css', gzip);
			r2 = await request('/style.css', gzip);
			check('A minified file', r.status === 200 && r.body === r2.body && r.body.indexOf('body{color:red') === 0, r2.body);

			Fs.writeFileSync(PATH.public('text.txt'), 'Changed '.repeat(100));
			r = await request('/text.txt', gzip);
			check('A changed file is compressed again', r.body === 'Changed '.repeat(100), r.body);

			r = await request('/user/?id=user1', gzip);
			r2 = await request('/user/?id=user2', gzip);
			check('One URL address can send various files', r.body.indexOf('user1') === 0 && r2.body.indexOf('user2') === 0, [r.body, r2.body]);

			r = await request('/nocache/', gzip);
			check('A file without HTTP cache', r.body.indexOf('user1') === 0 && r.headers['cache-control'].indexOf('no-store') !== -1, r.headers);

			// Vary
			r = await request('/text.txt', gzip);
			r2 = await request('/text.txt', { 'if-modified-since': r.headers['last-modified'] });
			check('Vary of a static file', r.headers.vary === 'Accept-Encoding' && r2.status === 304 && r2.headers.vary === 'Accept-Encoding', [r.headers.vary, r2.status, r2.headers.vary]);

			r = await request('/image.png', gzip);
			check('An image is not compressed', !r.headers.vary && !r.headers['content-encoding'] && r.size === 2000, r.headers);

			r = await request('/json/', { origin: 'https://www.totaljs.com' });
			check('Vary of JSON keeps the origin', r.headers.vary === 'Origin, Accept-Encoding, Last-Modified, User-Agent', r.headers.vary);

			r = await request('/json/');
			check('Vary of JSON', r.headers.vary === 'Accept-Encoding, Last-Modified, User-Agent', r.headers.vary);

			r = await request('/html/');
			check('Vary of HTML', r.headers.vary === 'Accept-Encoding' && r.body === '<b>OK</b>', r.headers.vary);

			// Errors
			r = await request('/invalid/');
			check('invalid()', r.status === 400 && r.body.indexOf('Problem') !== -1, r);

			r = await request('/nothing/');
			r2 = await request('/nothing/');
			check('The error page 404', r.status === 404 && r.body.indexOf('<b>404</b>') !== -1 && r.body === r2.body && r.headers['content-type'].indexOf('text/html') === 0, r);

			r = await request('/broken/');
			check('The error page 500 without the message in the release mode', r.status === 500 && r.body.indexOf('<b>500</b>') !== -1 && r.body.indexOf('Secret') === -1, r);

			global.DEBUG = true;
			r = await request('/broken/');
			check('The error page 500 with the message in the debug mode', r.status === 500 && r.body.indexOf('Secret') !== -1, r);
			global.DEBUG = false;

			// Uploaded files
			var boundary = '----test';
			var body = '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nUPLOADED\r\n--' + boundary + '--\r\n';
			r = await request('/upload/', { 'content-type': 'multipart/form-data; boundary=' + boundary, 'content-length': Buffer.byteLength(body) }, 'POST', body);
			r = r.status === 200 ? JSON.parse(r.body) : r;
			check('copy() of an uploaded file', r.copy === 'UPLOADED' && r.error === true && r.callback === true, r);

		} catch (e) {
			Test.print('Unexpected error', e.stack);
		}

		try {
			Fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
		} catch (e) {}

		next();
	}, 500);
});

Test.run();
