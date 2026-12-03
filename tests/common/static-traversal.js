/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8501;
const Fs = require('fs');
const Net = require('net');
const Path = require('path');

const PUBLIC = Path.join(__dirname, 'public');
const HASPUBLIC = Fs.existsSync(PUBLIC);

// Served files are cached in the "tmp" directory
const TMP = Path.join(__dirname, 'tmp');
const HASTMP = Fs.existsSync(TMP);

// Files in the "public" directory and files outside of it (their extensions are the allowed ones after removing the first char)
const INSIDE = Path.join(PUBLIC, 'traversal-inside.txt');
const INSIDEDIR = Path.join(PUBLIC, 'traversal-dir');
const OUTSIDE = [Path.join(__dirname, 'traversal-secret.mjs'), Path.join(__dirname, 'traversal-secret.scss')];

function cleanup() {
	for (let path of [INSIDE, INSIDEDIR].concat(OUTSIDE)) {
		try {
			Fs.rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
		} catch (e) {}
	}
	for (let item of [[HASPUBLIC, PUBLIC], [HASTMP, TMP]]) {
		if (!item[0]) {
			try {
				Fs.rmSync(item[1], { recursive: true, force: true });
			} catch (e) {}
		}
	}
}

Fs.mkdirSync(INSIDEDIR, { recursive: true });
Fs.writeFileSync(INSIDE, 'INSIDE');
Fs.writeFileSync(Path.join(INSIDEDIR, 'style.css'), 'body{}');

for (let path of OUTSIDE)
	Fs.writeFileSync(path, 'SECRET');

process.on('exit', cleanup);

// A raw request, because HTTP clients normalize the path
function request(path) {
	return new Promise(function(resolve) {
		var socket = Net.connect(PORT, '127.0.0.1');
		var data = '';
		socket.on('connect', () => socket.write('GET ' + path + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'));
		socket.on('data', chunk => data += chunk);
		socket.on('close', () => resolve({ status: +data.substring(9, 12), body: data }));
		socket.on('error', () => resolve({ status: 0, body: '' }));
		setTimeout(() => socket.destroy(), 3000);
	});
}

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	// A route isn't affected by ".." in the query string
	ROUTE('GET /traversal-route/', $ => $.plain('ROUTE'));

	Test.push('Static files: path traversal', function(next) {

		(async function() {

			var errors = [];

			// Routes are prepared a moment after their registration
			await new Promise(resolve => setTimeout(resolve, 300));

			// Parsing
			var uri = F.TUtils.parseURI2('/css/default.min.css?v=1');
			if (uri.pathname !== '/css/default.min.css' || uri.ext !== 'css' || !uri.file || uri.search !== 'v=1' || uri.split.join('/') !== 'css/default.min.css')
				errors.push('parseURI2 of a file: ' + JSON.stringify(uri));

			uri = F.TUtils.parseURI2('/API/Users?q=a..b');
			if (uri.pathname !== '/API/Users/' || uri.key !== '/api/users/' || uri.file || uri.ext !== '' || uri.search !== 'q=a..b')
				errors.push('parseURI2 of a route: ' + JSON.stringify(uri));

			uri = F.TUtils.parseURI2('/%../traversal-secret.mjs');
			if (uri.pathname !== '/' || uri.ext !== '' || !uri.file || uri.split.length)
				errors.push('parseURI2 of a traversal: ' + JSON.stringify(uri));

			// The extension is always the real extension of the file
			uri = F.TUtils.parseURI2('/a%20b.mjs');
			if (uri.ext !== 'mjs')
				errors.push('parseURI2 extension with "%": ' + JSON.stringify(uri));

			// Files in the "public" directory
			for (let path of ['/traversal-route/', '/traversal-route/?q=a..b%2f', '/traversal-inside.txt', '/traversal-dir/style.css', '//traversal-dir//style.css', '/traversal-dir/./style.css']) {
				let response = await request(path);
				if (response.status !== 200)
					errors.push(path + ' --> ' + response.status);
			}

			// Files outside of the "public" directory
			var attacks = ['/%../traversal-secret.mjs', '/%../traversal-secret.scss', '/../traversal-secret.mjs', '/.%./traversal-secret.mjs', '/traversal-dir/%/../../traversal-secret.mjs', '/traversal-dir/../../traversal-secret.mjs', '/%%../traversal-secret.mjs', '/..\\traversal-secret.mjs', '/traversal-dir/..\\..\\traversal-secret.mjs', '/%2e%2e/traversal-secret.mjs', '/.%2e/traversal-secret.mjs', '/traversal-dir%2f..%2f..%2ftraversal-secret.mjs'];

			for (let path of attacks) {
				let response = await request(path);
				if (response.status !== 404 || response.body.includes('SECRET'))
					errors.push(path + ' --> ' + response.status);
			}

			Test.print('Static files: files outside of the "public" directory are not served', errors.length ? errors.join('; ') : null);
			next();

		})();
	});

	Test.run();
});
