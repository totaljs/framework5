/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const PORT = 8534; // + 8535 target application, 8536 server with a token

CONF.$imprint = false;

// The client runs in a separate process: node proxy-tunnel.js client URL SOURCE TOKEN
if (process.argv[2] === 'client') {
	PROXYCLIENT(process.argv[3], process.argv[4], null, process.argv[5]);
	process.on('disconnect', () => process.exit(0));
	return;
}

// The server with a token
if (process.argv[2] === 'server') {
	PROXYSERVER('/', '/tunnel/', null, 'secret');
	F.http({ load: 'none', port: PORT + 2, ip: '127.0.0.1' });
	process.on('disconnect', () => process.exit(0));
	return;
}

const Fork = require('child_process').fork;
const text = 'Hello world čšž '.repeat(20000);
const binary = require('crypto').randomBytes(3 * 1024 * 1024);
const messages = [];

var live = 0;
var sent = 0;
var closed = 0;
var last = null;

var target = Http.createServer(function(req, res) {

	var url = req.url;
	last = req.headers;

	res.on('close', () => closed++);

	switch (url) {
		case '/text':
			res.setHeader('content-type', 'text/plain; charset=utf-8');
			return res.end(text);
		case '/binary':
			res.setHeader('content-type', 'image/png');
			return res.end(binary);
		case '/upload':
			var hash = require('crypto').createHash('md5');
			req.on('data', chunk => hash.update(chunk));
			req.on('end', () => res.end(hash.digest('hex')));
			return;
		case '/slowupload':
			setTimeout(function() {
				var size = 0;
				req.on('data', chunk => size += chunk.length);
				req.on('end', () => res.end(size + ''));
			}, 500);
			return;
		case '/early':
			res.writeHead(413);
			return res.end('too large');
		case '/interrupted':
			res.writeHead(200, { 'content-type': 'text/plain' });
			res.write('abc');
			return setTimeout(() => req.socket.destroy(), 50);
		case '/events':
			live++;
			res.writeHead(200, { 'content-type': 'text/event-stream' });
			res.write('data: 1\n\n');
			res.on('close', () => live--);
			return;
		case '/hang':
			return;
		case '/large':
			var chunk = Buffer.alloc(1024 * 1024);
			var count = 100;
			var write = function() {
				while (count-- > 0) {
					sent++;
					if (!res.write(chunk))
						return res.once('drain', write);
				}
				res.end();
			};
			res.writeHead(200, { 'content-type': 'application/octet-stream' });
			write();
			return;
	}

	res.setHeader('set-cookie', ['a=1', 'b=2']);
	res.end('OK');
});

function request(url, opt) {
	opt = opt || {};
	return new Promise(function(resolve) {
		var output = { status: 0, body: Buffer.alloc(0) };
		var req = Http.request({ host: '127.0.0.1', port: opt.port || PORT, path: url, method: opt.method || (opt.body ? 'POST' : 'GET'), headers: opt.headers, agent: false }, function(res) {
			var chunks = [];
			output.status = res.statusCode;
			output.headers = res.headers;
			res.on('data', chunk => chunks.push(chunk));
			res.on('error', () => output.interrupted = true);
			res.on('close', function() {
				clearTimeout(timeout);
				output.body = Buffer.concat(chunks);
				resolve(output);
			});
		});
		var timeout = setTimeout(function() {
			output.timeout = true;
			req.destroy();
			resolve(output);
		}, opt.timeout || 5000);
		req.on('error', function() {
			output.error = true;
			clearTimeout(timeout);
			resolve(output);
		});
		req.end(opt.body);
	});
}

var pause = ms => new Promise(resolve => setTimeout(resolve, ms));
var client = (port, source, token) => Fork(__filename, ['client', 'http://127.0.0.1:' + port + '/tunnel/', source || ('127.0.0.1:' + (PORT + 1)), token || '']);

async function until(fn, timeout) {
	var end = Date.now() + (timeout || 5000);
	while (Date.now() < end) {
		if (await fn())
			return true;
		await pause(50);
	}
	return false;
}

PROXYSERVER('/', '/tunnel/', function() {
	messages.push(Array.from(arguments).join(' '));
});

F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

Test.push('Proxy tunnel', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));
	var info = res => ({ status: res.status, body: res.body.toString('utf8', 0, 100), size: res.body.length, interrupted: res.interrupted, timeout: res.timeout });
	var available = port => until(async () => (await request('/', { port: port })).status === 200);
	var children = [];
	var run = function() {
		var child = client.apply(null, arguments);
		children.push(child);
		return child;
	};

	target.listen(PORT + 1, async function() {

		var res;

		try {

			await pause(500);

			res = await request('/');
			check('Without a client', res.status === 400, info(res));

			var a = run(PORT);
			check('Client is connected', await available());

			res = await request('/', { headers: { 'x-test': '1' }});
			check('Headers', res.status === 200 && res.headers['set-cookie'].join() === 'a=1,b=2' && last['x-test'] === '1' && last['x-proxy'] === 'Total.js', res.headers);

			res = await request('/text');
			check('Compressible response', res.status === 200 && res.body.toString('utf8') === text, info(res));

			res = await request('/binary');
			check('Binary response', res.status === 200 && res.body.equals(binary), info(res));

			var md5 = require('crypto').createHash('md5').update(binary).digest('hex');
			res = await request('/upload', { body: binary, headers: { 'content-type': 'application/octet-stream' }});
			check('Upload', res.body.toString('utf8') === md5, info(res));

			res = await request('/upload', { body: text, headers: { 'content-type': 'text/plain' }});
			check('Compressible upload', res.body.toString('utf8') === require('crypto').createHash('md5').update(text).digest('hex'), info(res));

			res = await request('/slowupload', { body: Buffer.alloc(20 * 1024 * 1024) });
			check('Upload to a slow target', res.body.toString('utf8') === (20 * 1024 * 1024) + '', info(res));

			res = await request('/', { method: 'HEAD' });
			check('HEAD', res.status === 200 && !res.body.length, info(res));

			var arr = await Promise.all(Array.from({ length: 40 }, (_, i) => request(i % 2 ? '/text' : '/binary')));
			check('Parallel requests', arr.every((n, i) => i % 2 ? n.body.toString('utf8') === text : n.body.equals(binary)));

			res = await request('/early', { body: binary });
			// The target can reset the connection, then the response is lost (also without the tunnel)
			check('Response before the end of the request', res.status === 413 || res.status === 502 || res.error, info(res));

			res = await request('/interrupted');
			check('Interrupted response is not complete', res.interrupted, info(res));

			// The browser closes the connection
			var events = [];
			for (var i = 0; i < 3; i++) {
				let req = Http.get('http://127.0.0.1:' + PORT + '/events', { agent: false }, res => res.on('error', NOOP).resume());
				req.on('error', NOOP);
				events.push(req);
			}
			await until(() => live === 3);
			var opened = live;
			for (var req of events)
				req.destroy();
			await until(() => !live, 2000);
			check('Closed browser closes the request in the target', opened === 3 && !live, [opened, live]);

			// A slow browser
			var slow = await new Promise(resolve => Http.get('http://127.0.0.1:' + PORT + '/large', { agent: false }, resolve));
			slow.pause();
			await pause(1000);
			var count = sent;
			check('Slow browser pauses the target', count < 60, count);
			var size = 0;
			slow.on('data', chunk => size += chunk.length);
			slow.resume();
			await new Promise(resolve => slow.on('close', resolve));
			check('Slow browser receives everything', size === 100 * 1024 * 1024, size);

			// The second client is refused, the first one stays connected
			var b = run(PORT);
			await until(() => messages.some(n => n.indexOf('already in use') !== -1));
			await pause(500);
			res = await request('/');
			check('Second client does not disconnect the first one', res.status === 200, info(res));

			// The first client is frozen, the second one replaces it
			if (!F.isWindows) {
				a.kill('SIGSTOP');
				check('Frozen client is replaced', await until(async () => (await request('/', { timeout: 500 })).status === 200, 12000));
				a.kill('SIGKILL');
			}
			b.kill('SIGKILL');
			a.kill('SIGKILL');
			await until(async () => (await request('/', { timeout: 500 })).status === 400);

			// Lost tunnel
			a = run(PORT);
			await available();
			var pending = request('/hang');
			await pause(300);
			a.kill('SIGKILL');
			res = await pending;
			check('Lost tunnel finishes pending requests', res.status === 502, info(res));

			// The target is not running
			a = run(PORT, '127.0.0.1:1');
			await until(async () => (await request('/')).status !== 400);
			res = await request('/');
			check('Unavailable target', res.status === 502, info(res));
			check('Unavailable target is logged', messages.some(n => n.indexOf('ECONNREFUSED') !== -1 || n.indexOf('onnect') !== -1), messages);
			a.kill('SIGKILL');

			// Token
			children.push(Fork(__filename, ['server']));
			await until(async () => (await request('/', { port: PORT + 2 })).status === 400);
			a = run(PORT + 2, '', 'invalid');
			await pause(1000);
			res = await request('/', { port: PORT + 2 });
			check('Invalid token', res.status === 400, info(res));
			a.kill('SIGKILL');
			a = run(PORT + 2, '', 'secret');
			check('Valid token', await available(PORT + 2));

		} catch (e) {
			check('Unexpected exception', false, e.stack);
		}

		for (var child of children)
			child.kill('SIGKILL');

		target.close();
		target.closeAllConnections && target.closeAllConnections();
		next();
	});

});

Test.run(() => process.exit(0));
