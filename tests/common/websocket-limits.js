/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Net = require('net');
const Zlib = require('zlib');

const PORT = 8501;
const MB = 1024 * 1024;

CONF.$imprint = false;

var received = [];

// Creates a WebSocket frame without masking
function frame(payload, opcode, fin, rsv1) {

	var length = payload.length;
	var head;

	if (length < 126) {
		head = Buffer.alloc(2);
		head[1] = length;
	} else if (length < 65536) {
		head = Buffer.alloc(4);
		head[1] = 126;
		head.writeUInt16BE(length, 2);
	} else {
		head = Buffer.alloc(10);
		head[1] = 127;
		head.writeUInt32BE(length, 6);
	}

	head[0] = (fin ? 0x80 : 0) | (rsv1 ? 0x40 : 0) | opcode;
	return Buffer.concat([head, payload]);
}

// Compresses a fragment of a message
function deflate(buffer, final) {
	var output = Zlib.deflateRawSync(buffer, { finishFlush: Zlib.constants.Z_SYNC_FLUSH });
	return final ? output.subarray(0, output.length - 4) : output;
}

function connect(compress) {
	return new Promise(function(resolve) {
		var socket = Net.connect(PORT, '127.0.0.1');
		var response = Buffer.alloc(0);
		socket.on('error', NOOP);
		socket.on('data', function(data) {
			response = Buffer.concat([response, data]);
			if (!socket.ready) {
				let index = response.indexOf('\r\n\r\n');
				if (index !== -1) {
					socket.ready = true;
					response = response.subarray(index + 4);
					resolve(socket);
				}
			}
			socket.response = response;
		});
		socket.on('connect', function() {
			socket.write('GET /limits/ HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n' + (compress ? 'Sec-WebSocket-Extensions: permessage-deflate\r\n' : '') + '\r\n');
		});
	});
}

// Returns the closing code sent by the server
function closecode(socket) {
	var buf = socket.response;
	return buf && buf.length >= 4 && (buf[0] & 0x0f) === 8 ? buf.readUInt16BE(2) : 0;
}

// Sends frames and waits for the closing frame or for the expected count of messages
function send(compress, frames, messages) {
	return new Promise(function(resolve) {
		received = [];
		connect(compress).then(function(socket) {

			for (let item of frames)
				socket.write(item);

			var count = 0;
			var timer = setInterval(function() {
				var code = closecode(socket);
				if (code || received.length >= messages || count++ > 100) {
					clearInterval(timer);
					socket.destroy();
					resolve({ code: code, messages: received.slice(0) });
				}
			}, 50);
		});
	});
}

function fragments(payload, count, compress) {
	var frames = [];
	for (let i = 0; i < count; i++)
		frames.push(frame(compress ? deflate(payload, i === count - 1) : payload, i ? 0 : 1, i === count - 1, compress && i === 0));
	return frames;
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	ROUTE('SOCKET /limits/ @text', function($) {
		$.on('message', (client, msg) => received.push(msg.length));
	});

	// Sends a message bigger than the limit of the client
	ROUTE('SOCKET /big/ @text', function($) {
		$.on('open', client => client.send(''.padEnd(100000, 'a')));
	});

	Test.push('WebSocket limits', function(next) {

		setTimeout(async function() {

			var limit = CONF.$wsmaxsize * 1024;
			var part = Buffer.alloc(50000, 97);
			var output;

			// Messages within the limit
			output = await send(true, [frame(deflate(Buffer.from('hello world'), true), 1, true, true)], 1);
			Test.print('A compressed message', output.messages[0] === 11 && !output.code ? null : JSON.stringify(output));

			output = await send(false, fragments(part, 3), 1);
			Test.print('A fragmented message within the limit', output.messages[0] === 150000 && !output.code ? null : JSON.stringify(output));

			output = await send(true, fragments(part, 3, true), 1);
			Test.print('A compressed fragmented message within the limit', output.messages[0] === 150000 && !output.code ? null : JSON.stringify(output));

			// A small compressed frame with a lot of data
			var bomb = Zlib.deflateRawSync(Buffer.alloc(32 * MB, 97), { level: 9 });
			var memory = process.memoryUsage().arrayBuffers;
			var peak = 0;
			var timer = setInterval(() => peak = Math.max(peak, process.memoryUsage().arrayBuffers - memory), 1);

			output = await send(true, [frame(bomb, 1, true, true)], 1);
			clearInterval(timer);
			Test.print('A compressed frame of ' + bomb.length + ' bytes with 32 MB of data is refused', bomb.length < limit && output.code === 1009 && !output.messages.length && peak < 8 * MB ? null : (JSON.stringify(output) + ', buffers: ' + peak));

			// Fragments bigger than the limit
			output = await send(false, fragments(part, 20), 1);
			Test.print('A fragmented message bigger than the limit is refused', output.code === 1009 && !output.messages.length ? null : JSON.stringify(output));

			output = await send(true, fragments(part, 20, true), 1);
			Test.print('A compressed fragmented message bigger than the limit is refused', output.code === 1009 && !output.messages.length ? null : JSON.stringify(output));

			// The client with the limit
			WEBSOCKETCLIENT(function(client) {

				var messages = 0;
				var done = false;
				var finish = function() {
					if (!done) {
						done = true;
						Test.print('WebSocketClient refuses a compressed message bigger than "options.size"', messages ? 'the message has been received' : null);
						client.close();
						next();
					}
				};

				client.options.type = 'text';
				client.options.size = 1024;
				client.options.reconnect = 0;
				client.on('message', () => messages++);
				client.on('close', finish);
				client.on('error', NOOP);
				client.connect('ws://127.0.0.1:' + PORT + '/big/');
				setTimeout(finish, 2000);
			});

		}, 300);
	});

	Test.run();
});
