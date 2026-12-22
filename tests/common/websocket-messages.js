/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Net = require('net');
const Zlib = require('zlib');
const Http = require('http');

const PORT = 8537; // + 8538 the proxy tunnel

// The server of the proxy tunnel runs in a separate process
if (process.argv[2] === 'server') {
	CONF.$imprint = false;
	PROXYSERVER('/', '/tunnel/', null);
	F.http({ load: 'none', port: PORT + 1, ip: '127.0.0.1' });
	process.on('disconnect', () => process.exit(0));
	return;
}

CONF.$imprint = false;

const Fork = require('child_process').fork;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const large = 'Žltý kôň '.repeat(30000);
const random = require('crypto').randomBytes(20 * 1024 * 1024);

var text;
var json;
var binary;
var received = [];
var cookie;

ROUTE('SOCKET /text/ @text <30MB', function($) {
	text = $;
	$.on('open', client => cookie = [client.headers.cookie, client.cookie('a'), client.cookie('b')]);
	$.on('message', (client, msg) => received.push(msg));
	$.on('close', (client, code, msg) => received.push('close ' + code + ' ' + msg));
});

ROUTE('SOCKET /json/ <30MB', function($) {
	json = $;
	$.on('message', (client, msg) => msg.echo && client.send(msg));
});

ROUTE('SOCKET /binary/ @binary <30MB', function($) {
	binary = $;
	$.on('message', (client, msg) => client.send(msg));
});

ROUTE('SOCKET /close/ <30MB', function($) {
	$.on('open', function(client) {
		for (var i = 0; i < 5; i++)
			client.send({ index: i, body: large });
		client.send({ index: 5 });
		client.close(4005, 'Koniec čšž');
	});
});

ROUTE('SOCKET /throw/ @text', function($) {
	$.on('message', function(client, msg) {
		received.push(msg);
		if (msg === 'throw')
			throw new Error('Test');
	});
});

F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

async function until(fn, timeout) {
	var end = Date.now() + (timeout || 5000);
	while (Date.now() < end) {
		if (await fn())
			return true;
		await pause(20);
	}
	return false;
}

function connect(path, options, cookies) {
	return new Promise(function(resolve) {
		var client = WEBSOCKETCLIENT();
		client.messages = [];
		client.options.reconnect = 0;
		Object.assign(client.options, options);
		if (cookies)
			client.cookies = cookies;
		client.on('message', msg => client.messages.push(msg));
		client.on('close', (code, msg) => client.messages.push('close ' + code + ' ' + msg));
		client.on('open', () => resolve(client));
		client.connect('ws://127.0.0.1:' + PORT + path);
	});
}

// A raw connection
function raw(path, headers) {
	return new Promise(function(resolve) {
		var socket = Net.connect(PORT, '127.0.0.1');
		var builder = ['GET ' + path + ' HTTP/1.1', 'Host: localhost', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: abc'];
		for (var key in headers)
			builder.push(key + ': ' + headers[key]);
		socket.write(builder.join('\r\n') + '\r\n\r\n');
		socket.on('error', NOOP);
		socket.once('data', function(data) {
			socket.head = data.toString('utf8');
			socket.output = [];
			socket.on('data', chunk => socket.output.push(chunk));
			setTimeout(resolve, 50, socket);
		});
	});
}

function frame(payload, opcode, final, compressed) {
	payload = Buffer.from(payload);
	var mask = Buffer.from([1, 2, 3, 4]);
	var first = (final === false ? 0 : 0x80) | (compressed ? 0x40 : 0) | opcode;
	var head = payload.length < 126 ? Buffer.from([first, 0x80 | payload.length]) : Buffer.from([first, 0x80 | 126, payload.length >> 8, payload.length & 255]);
	return Buffer.concat([head, mask, payload.map((n, i) => n ^ mask[i % 4])]);
}

const deflate = value => Zlib.deflateRawSync(value, { finishFlush: Zlib.constants.Z_SYNC_FLUSH }).subarray(0, -4);

// Reads the first byte (type) of all small frames
function types(socket) {
	var buffer = Buffer.concat(socket.output);
	var output = [];
	while (buffer.length) {
		var length = buffer[1] & 127;
		var index = 2;
		if (length === 126) {
			length = buffer.readUInt16BE(2);
			index = 4;
		} else if (length === 127) {
			length = buffer.readUInt32BE(6);
			index = 10;
		}
		output.push(buffer[0]);
		buffer = buffer.subarray(index + length);
	}
	return output.join();
}

Test.push('WebSocket messages', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));
	var short = arr => arr.map(n => typeof(n) === 'string' ? n.substring(0, 40) : n);

	(async function() {

		await pause(500);

		for (var masking of [false, true]) {
			for (var compress of [true, false]) {

				var name = ' (compress: ' + compress + ', masking: ' + masking + ')';
				var options = { type: 'text', compress: compress, masking: masking };

				var client = await connect('/text/', options, { a: '1', b: '2' });
				check('Cookies' + name, cookie.join('|') === 'a=1; b=2|1|2', cookie);

				// Different sizes, so different types of compression
				var messages = ['Žltý kôň', large, 'small', 'x'.repeat(2000), large + large, '', 'last'];
				received = [];
				client.sendcustom('text', messages[0]);
				for (var i = 1; i < messages.length; i++)
					client.options.type === 'text' && client.send(messages[i]);
				client.close(4000, 'Dovidenia čšž');
				await until(() => received.length > messages.length);
				check('Client: send and close' + name, received.join('|') === messages.join('|') + '|close 4000 Dovidenia čšž', short(received));

				client = await connect('/close/', { type: 'json', compress: compress, masking: masking });
				await until(() => client.messages.length > 6);
				check('Server: send and close' + name, client.messages.length === 7 && client.messages.slice(0, 5).every((n, i) => n.index === i && n.body === large) && client.messages[5].index === 5 && client.messages[6] === 'close 4005 Koniec čšž', client.messages.length);

				client = await connect('/binary/', { type: 'binary', compress: compress, masking: masking });
				client.send(random);
				client.send(Buffer.from('small'));
				client.send(Buffer.from(large), true);
				await until(() => client.messages.length > 2, 10000);
				check('Binary messages' + name, client.messages.length === 3 && client.messages[0].equals(random) && client.messages[1].toString() === 'small' && client.messages[2].toString() === large, client.messages.length);
				client.close();
			}
		}

		// Broadcast
		var clients = [];
		for (var i = 0; i < 6; i++)
			clients.push(await connect('/json/', { type: 'json', compress: i % 2 === 0 }, { id: i + '' }));

		json.send({ index: 1 });
		json.send({ index: 2, body: large });
		clients[0].send({ echo: 1, index: 3 });
		json.send({ index: 4, body: 'x'.repeat(5000) }, ctrl => ctrl.cookie('id') !== '1');
		json.send({ index: 5 });
		await until(() => clients.every(n => n.messages.length > 3 && n.messages.some(m => m.index === 5)));
		await pause(100);
		check('Broadcast', clients.every((n, i) => n.messages.filter(m => m.index !== 3).map(m => m.index).join() === (i === 1 ? '1,2,5' : '1,2,4,5') && n.messages[1].body === large), clients.map(n => n.messages.map(m => m.index).join()));
		check('Broadcast and answer', clients[0].messages.some(n => n.index === 3));

		json.encrypt();
		CONF.secret_encryption = 'test';
		clients.forEach(n => {
			n.messages = [];
			n.options.encrypt = 'test';
		});
		json.send({ index: 6 });
		await until(() => clients.every(n => n.messages.length));
		check('Encrypted broadcast', clients.every(n => n.messages[0] && n.messages[0].index === 6), clients.map(n => n.messages));
		json.encrypt(false);
		CONF.secret_encryption = '';
		clients.forEach(n => n.close());

		// Browsers
		var socket = await raw('/text/', { 'Sec-WebSocket-Extensions': 'permessage-deflate' });
		check('Handshake', socket.head.indexOf('permessage-deflate') !== -1 && socket.head.indexOf('X-Total') === -1, socket.head);

		var parts = deflate('part1part2');
		received = [];
		socket.write(Buffer.concat([frame(deflate('compressed'), 1, true, true), frame('plain', 1), frame(parts.subarray(0, 5), 1, false, true), frame('ping', 9), frame(parts.subarray(5), 0), frame('part3', 1, false), frame('', 0, false), frame('part4', 0)]));
		await until(() => received.length > 3);
		check('Order of messages', received.join() === 'compressed,plain,part1part2,part3part4', received);

		var pong = Buffer.concat(socket.output);
		check('Pong returns a payload', pong[0] === 0x8a && pong.toString('utf8', 2) === 'ping', pong.toString('utf8'));

		socket.output = [];
		text.send('small');
		text.send('x'.repeat(5000));
		await pause(100);
		check('Browser: small messages are not compressed', types(socket) === [0x81, 0xC1].join(), types(socket));

		// The last message is decompressed after closing
		received = [];
		socket.end(Buffer.concat([frame(deflate('bye'), 1, true, true), frame(Buffer.concat([Buffer.from([0x0F, 0xA1]), Buffer.from('čšž')]), 8)]));
		await until(() => received.length > 1);
		check('Compressed message and close', received.join() === 'bye,close 4001 čšž', received);

		// Older Total.js
		socket = await raw('/text/', { 'Sec-WebSocket-Extensions': 'permessage-deflate', 'User-Agent': 'Total.js/v5' });
		text.send('small');
		text.send('x'.repeat(5000));
		await pause(100);
		check('Older Total.js: all messages are compressed', types(socket) === [0xC1, 0xC1].join(), types(socket));
		socket.destroy();
		await until(() => !text.online);

		// Invalid data
		received = [];
		socket = await raw('/text/', { 'Sec-WebSocket-Extensions': 'permessage-deflate' });
		socket.write(frame(Buffer.from([255, 255, 255, 255, 1, 2, 3]), 1, true, true));
		await until(() => received.length, 3000);
		check('Invalid compressed data', received.join().indexOf('close 1003') === 0 && !text.online, [received, text.online]);
		socket.destroy();

		// Size
		client = await connect('/text/', { type: 'text', size: 1000, compress: false });
		text.send('y'.repeat(5000));
		await until(() => client.messages.length, 2000);
		check('Client: options.size', client.messages.every(n => n.indexOf('yyy') === -1) && !!client.messages.length, short(client.messages));

		// Exception
		received = [];
		socket = await raw('/throw/');
		process.removeAllListeners('uncaughtException');
		process.on('uncaughtException', NOOP);
		socket.write(frame('throw', 1));
		await pause(50);
		socket.write(frame('next', 1));
		await pause(100);
		check('Exception in the handler', received.join() === 'throw,next', received);
		socket.destroy();

		// The tunnel is reconnected after a longer outage
		var target = Http.createServer((req, res) => res.end('OK'));
		target.listen(PORT + 2);
		var available = () => new Promise(resolve => Http.get({ host: '127.0.0.1', port: PORT + 1, path: '/', agent: false }, res => resolve(res.resume().statusCode === 200)).on('error', () => resolve(false)));
		var server = Fork(__filename, ['server']);
		PROXYCLIENT('http://127.0.0.1:' + (PORT + 1) + '/tunnel/', PORT + 2, null);
		var connected = await until(available, 8000);
		server.kill('SIGKILL');
		await pause(4500);
		server = Fork(__filename, ['server']);
		check('Tunnel is reconnected', connected && await until(available, 8000), connected);
		server.kill('SIGKILL');
		target.close();
		next();

	})().catch(function(e) {
		check('Unexpected exception', false, e.stack);
	});
});

Test.run(() => process.exit(0));
