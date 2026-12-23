// Test: HTTP server handler (blacklist, limits, upgrade, exceptions, interrupted uploads)

require('../../index');
require('../../test');

const Net = require('net');
const Http = require('http');
const PORT = 8751;

const equal = (name, value, expected) => Test.print(name, JSON.stringify(value) === JSON.stringify(expected) ? null : ('Expected ' + JSON.stringify(expected) + ', but got ' + JSON.stringify(value)));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Sends raw data, "timeout" closes the connection
const raw = (data, timeout = 3000) => new Promise(function(resolve) {
	let response = '';
	let done = () => resolve(response);
	let socket = Net.connect(PORT, '127.0.0.1', () => socket.write(data));
	socket.on('data', chunk => response += chunk.toString('utf8'));
	socket.on('error', NOOP);
	socket.on('close', done);
	setTimeout(() => socket.destroy(), timeout);
});

const request = async function(method, url, headers = {}, body = '') {
	let data = method + ' ' + url + ' HTTP/1.1\r\nHost: example.com\r\n';
	headers = Object.assign({ Connection: 'close' }, headers);
	if (body)
		headers['Content-Length'] = body.length;
	for (let key in headers)
		data += key + ': ' + headers[key] + '\r\n';
	let response = await raw(data + '\r\n' + body);
	let index = response.indexOf('\r\n\r\n');
	return { status: +response.substring(9, 12), headers: response.substring(0, index).toLowerCase().split('\r\n'), body: response.substring(index + 4) };
};

const status = async (method, url, headers, body) => (await request(method, url, headers, body)).status;

// Values in the configuration can be numbers and booleans
F.http({ port: PORT, ip: '127.0.0.1', release: true, load: 'none', config: { $httpreqlimit: 0, test_number: 5, test_zero: 0, test_false: false, test_text: 'abc', test_array: [1], $imprint: false } });

async function run() {

	equal('Config: types', [CONF.$httpreqlimit, CONF.test_number, CONF.test_zero, CONF.test_false, CONF.test_text, CONF.test_array], [0, 5, 0, false, 'abc', [1]]);

	ROUTE('GET /', $ => $.plain('ok'));
	ROUTE('POST /upload/', $ => $.plain('ok'));
	ROUTE('POST /multipart/ @upload', $ => $.plain('ok'));
	ROUTE('GET /throw/', () => { throw new Error('action'); });

	// Routes are sorted with a delay
	await wait(500);

	var errors = [];
	var error = F.error;
	F.error = (err, name, url) => errors.push((err.message || err) + ' ' + url);

	// Upgrade
	var response = await request('GET', '/', { Connection: 'Upgrade, HTTP2-Settings, close', Upgrade: 'h2c', 'HTTP2-Settings': 'AAMAAABk' });
	equal('Upgrade: other protocol is answered', response.status === 200 || response.status === 400, true);
	response = await request('GET', '/', { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGVzdA==' });
	equal('Upgrade: WebSocket without routes', response.status, 400);

	// Blacklist
	var ips = ['10.0.0.15', '10.0.0.1', '0.0.0.1', '1.2.3.4', '192.168.1.20', '192.168.10.1', '::ffff:10.0.0.15', '::1'];
	var check = async function() {
		let arr = [];
		for (let ip of ips) {
			if (await status('GET', '/', { 'X-Forwarded-For': ip }) === 400)
				arr.push(ip);
		}
		return arr;
	};

	CONF.$blacklist = '10.0.0.15, 1.2.3.4;192.168.1.*';
	equal('Blacklist', await check(), ['10.0.0.15', '1.2.3.4', '192.168.1.20', '::ffff:10.0.0.15']);
	CONF.$blacklist = ['::1'];
	equal('Blacklist: changed', await check(), ['::1']);
	CONF.$blacklist = '';
	equal('Blacklist: empty', await check(), []);

	// Limit
	F.temporary.ddos = {};
	CONF.$httpreqlimit = 3;
	var arr = [];
	for (let i = 0; i < 5; i++)
		arr.push(await status('GET', '/'));
	equal('Limit of requests', arr, [200, 200, 200, 503, 503]);
	CONF.$httpreqlimit = 0;

	// Exceptions
	F.routes.virtual['/virtual.js'] = async function() { throw new Error('virtual'); };
	var handler = function(ctrl) {
		if (ctrl.url === '/event/')
			throw new Error('event');
	};
	ON('request', handler);
	arr = [await status('GET', '/virtual.js'), await status('GET', '/event/'), await status('GET', '/throw/'), await status('GET', '/')];
	equal('Exceptions are answered', arr, [500, 500, 500, 200]);
	equal('Exceptions are logged', errors, ['virtual /virtual.js', 'event /event/', 'action /throw/']);
	F.off('request', handler);

	// Files
	equal('Files can be only read', [await status('POST', '/file.json', { 'Content-Type': 'application/json' }, '{}'), await status('GET', '/file.json')], [404, 404]);
	equal('No pending requests', F.temporary.pending.length, 0);

	// Interrupted uploads
	var headers = 'POST /upload/ HTTP/1.1\r\nHost: a\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"a"';
	var multipart = 'POST /multipart/ HTTP/1.1\r\nHost: a\r\nContent-Type: multipart/form-data; boundary=abc\r\nContent-Length: 1000\r\n\r\n--abc\r\nContent-Disposition: form-data; name="a"\r\n\r\nabc';
	var pending = [];
	for (let data of [headers, multipart]) {
		let promises = [];
		for (let i = 0; i < 5; i++)
			promises.push(raw(data, 200));
		await wait(100);
		pending.push(F.temporary.pending.length);
		await Promise.all(promises);
		await wait(100);
		pending.push(F.temporary.pending.length);
	}
	equal('Interrupted uploads are released', pending, [5, 0, 5, 0]);
	equal('Upload', await status('POST', '/upload/', { 'Content-Type': 'application/json' }, '{"a":1}'), 200);

	// A proxy without WebSocket routes and POST to a file
	var target = Http.createServer((req, res) => req.resume().on('end', () => res.end(req.method + ' ' + req.url)));
	target.on('upgrade', (req, socket) => socket.end('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'));
	await new Promise(resolve => target.listen(PORT + 1, '127.0.0.1', resolve));
	PROXY('/api/', 'http://127.0.0.1:' + (PORT + 1));
	response = await request('POST', '/api/file.json', { 'Content-Type': 'application/json' }, '{}');
	equal('Proxy: POST to a file', [response.status, response.body], [200, 'POST /']);
	response = await request('GET', '/api/', { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': 'dGVzdA==' });
	equal('Proxy: WebSocket without WebSocket routes', response.status, 101);

	// CORS with credentials
	CORS('*');
	response = await request('OPTIONS', '/upload/', { Origin: 'https://a.b', 'Access-Control-Request-Method': 'DELETE', 'Access-Control-Request-Headers': 'content-type,x-token' });
	arr = ['access-control-allow-origin: https://a.b', 'access-control-allow-credentials: true', 'access-control-allow-methods: delete', 'access-control-allow-headers: content-type,x-token'];
	equal('CORS: preflight', [response.status, arr.filter(n => !response.headers.includes(n))], [200, []]);

	F.error = error;
	process.exit(0);
}

ON('ready', () => setTimeout(() => run().catch(e => Test.print('Unexpected error', e.stack)), 200));
