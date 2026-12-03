/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Net = require('net');

const PORT = 8502;

CONF.$imprint = false;

var received = [];

// Creates a WebSocket frame
function frame(payload, opcode, masked, fin) {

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

	head[0] = (fin === false ? 0 : 0x80) | opcode;

	if (!masked)
		return Buffer.concat([head, payload]);

	head[1] |= 0x80;

	var mask = Buffer.from([0x1A, 0xF3, 0x07, 0xC4]);
	var data = Buffer.from(payload);

	for (let i = 0; i < data.length; i++)
		data[i] ^= mask[i % 4];

	return Buffer.concat([head, mask, data]);
}

function text(length) {
	var buf = Buffer.alloc(length);
	for (let i = 0; i < length; i++)
		buf[i] = 97 + ((i * 7) % 26);
	return buf;
}

// Sends chunks to the route and returns received messages
function send(path, chunks, count) {
	return new Promise(function(resolve) {

		received = [];

		var socket = Net.connect(PORT, '127.0.0.1');
		var response = Buffer.alloc(0);

		socket.on('error', NOOP);
		socket.on('data', function(data) {

			response = Buffer.concat([response, data]);

			if (socket.ready)
				return;

			var index = response.indexOf('\r\n\r\n');
			if (index === -1)
				return;

			socket.ready = true;
			response = response.subarray(index + 4);

			var writer = async function() {

				for (let chunk of chunks) {
					socket.write(chunk);
					if (chunks.length > 1)
						await new Promise(next => setTimeout(next, 30));
				}

				var attempts = 0;
				var timer = setInterval(function() {
					if (received.length >= count || attempts++ > 40) {
						clearInterval(timer);
						socket.destroy();
						resolve({ messages: received.slice(0), response: response });
					}
				}, 25);
			};

			writer();
		});

		socket.on('connect', function() {
			socket.write('GET ' + path + ' HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
		});
	});
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	ROUTE('SOCKET /text/ @text', function($) {
		$.on('message', (client, msg) => received.push(msg));
	});

	ROUTE('SOCKET /json/ @json', function($) {
		$.on('message', (client, msg) => received.push(msg));
	});

	// Sends messages to the client
	ROUTE('SOCKET /server/ @text', function($) {
		$.on('open', function(client) {
			for (let i = 0; i < 200; i++)
				client.send('message ' + i, true);
			client.send('', true);
			client.send('end', true);
		});
	});

	Test.push('WebSocket frames', function(next) {

		setTimeout(async function() {

			var hello = frame(Buffer.from('hello'), 1, true);
			var world = frame(Buffer.from('world'), 1, true);
			var empty = frame(Buffer.alloc(0), 1, true);
			var output;

			output = await send('/text/', [Buffer.concat([hello, empty, world])], 3);
			Test.print('An empty frame between two messages', output.messages.join('|') === 'hello||world' ? null : JSON.stringify(output.messages));

			output = await send('/text/', [Buffer.concat([hello, frame(Buffer.alloc(0), 9, true), world])], 2);
			Test.print('A ping without data between two messages', output.messages.join('|') === 'hello|world' && output.response.length && (output.response[0] & 0x0f) === 0x0A ? null : JSON.stringify(output.messages));

			// Lengths around all branches of removing of the mask
			var errors = [];
			var lengths = [1, 2, 3, 4, 5, 7, 8, 31, 125, 126, 127, 128, 129, 130, 131, 1000, 1001, 1002, 1003, 65535, 65536, 65537, 200001];
			var frames = [];

			for (let length of lengths) {
				frames.push(frame(text(length), 1, true));
				frames.push(frame(text(length), 1, false));
			}

			output = await send('/text/', [Buffer.concat(frames)], frames.length);

			for (let i = 0; i < lengths.length; i++) {
				let expected = text(lengths[i]).toString('utf8');
				if (output.messages[i * 2] !== expected)
					errors.push('masked ' + lengths[i]);
				if (output.messages[i * 2 + 1] !== expected)
					errors.push('without a mask ' + lengths[i]);
			}

			Test.print('Masked and not masked frames of different sizes', errors.length ? errors.join(', ') : null);

			// The header of the frame divided at every position
			errors = [];

			for (let length of [200, 70000]) {
				let item = frame(text(length), 1, true);
				let expected = text(length).toString('utf8');
				for (let i = 1; i < (length < 65536 ? 9 : 15); i++) {
					output = await send('/text/', [hello, item.subarray(0, i), Buffer.concat([item.subarray(i), world])], 3);
					if (output.messages.length !== 3 || output.messages[0] !== 'hello' || output.messages[1] !== expected || output.messages[2] !== 'world')
						errors.push(length + ' at ' + i);
				}
			}

			Test.print('The header of a frame divided between chunks', errors.length ? errors.join(', ') : null);

			// A lot of messages in one chunk
			frames = [];

			for (let i = 0; i < 5000; i++)
				frames.push(frame(Buffer.from('message ' + i), 1, true));

			output = await send('/text/', [Buffer.concat(frames)], 5000);
			errors = [];

			for (let i = 0; i < 5000; i++) {
				if (output.messages[i] !== 'message ' + i) {
					errors.push('message ' + i);
					break;
				}
			}

			Test.print('5000 messages in one chunk are delivered in order', output.messages.length === 5000 && !errors.length ? null : (output.messages.length + ' messages, ' + errors.join(',')));

			// A fragmented message with a ping between fragments
			output = await send('/text/', [Buffer.concat([frame(Buffer.from('hel'), 1, true, false), frame(Buffer.alloc(0), 9, true), frame(Buffer.from('lo'), 0, true, true), world])], 2);
			Test.print('A fragmented message with a ping between fragments', output.messages.join('|') === 'hello|world' ? null : JSON.stringify(output.messages));

			// JSON
			var dt = '2026-12-03T10:00:00.000Z';
			frames = [];
			frames.push(frame(Buffer.from(JSON.stringify({ name: 'Total.js', dt: dt, items: [{ dt: dt }, 'text', 1], sub: { sub: { dt: dt, text: 'endsWithZ' } } })), 1, true));
			frames.push(frame(Buffer.from(JSON.stringify({ name: 'no date', value: 1 })), 1, true));
			frames.push(frame(Buffer.from('["%00", 1]'), 1, true));
			frames.push(frame(Buffer.from('not a json'), 1, true));
			frames.push(frame(Buffer.from('{"end":true}'), 1, true));

			output = await send('/json/', [Buffer.concat(frames)], 4);

			var a = output.messages[0];
			var b = output.messages[1];
			var c = output.messages[2];
			var d = output.messages[3];
			var is = output.messages.length === 4 && a && a.dt instanceof Date && a.dt.toISOString() === dt && a.items[0].dt instanceof Date && a.items[1] === 'text' && a.sub.sub.dt instanceof Date && a.sub.sub.text === 'endsWithZ' && a.name === 'Total.js';
			is = is && b && b.name === 'no date' && b.value === 1 && c instanceof Array && c[0] === '%00' && c[1] === 1 && d && d.end === true;
			Test.print('JSON messages with dates', is ? null : JSON.stringify(output.messages));

			// String.parseJSON(true) is the same as JSON.parse() with a reviver
			var reviver = (key, value) => typeof(value) === 'string' && value.isJSONDate() ? new Date(value) : value;
			var samples = ['"' + dt + '"', '{"dt":"2026-12-03T10:00:00.000\\u005a"}', '{"a":"' + dt + ' "}', '{"' + dt + '":"' + dt + '"}', '[["' + dt + '"],{"a":{"b":["' + dt + '",1,null]}}]', '{"a":"0000-00-00T99:99:99.999Z"}', 'null', '123', '"text"', '{"a":"2026-12-03T10:00:00Z"}'];
			errors = [];

			for (let sample of samples) {
				if (JSON.stringify(sample.parseJSON(true)) !== JSON.stringify(JSON.parse(sample, reviver)) || (sample.parseJSON(true) instanceof Date) !== (JSON.parse(sample, reviver) instanceof Date))
					errors.push(sample);
			}

			if ((('{"dt":"' + dt + '"}').parseJSON(true).dt instanceof Date) === false ||typeof(('{"dt":"' + dt + '"}').parseJSON().dt) !== 'string' || '{invalid'.parseJSON(true) !== undefined)
				errors.push('dates');

			Test.print('String.parseJSON() with dates', errors.length ? errors.join(', ') : null);

			// The client: a lot of messages in one chunk, an empty message
			WEBSOCKETCLIENT(function(client) {

				var messages = [];
				var done = false;
				var finish = function() {

					if (done)
						return;

					done = true;

					var is = messages.length === 202 && messages[200] === '' && messages[201] === 'end';

					for (let i = 0; i < 200; i++) {
						if (messages[i] !== 'message ' + i)
							is = false;
					}

					Test.print('WebSocketClient receives all messages', is ? null : (messages.length + ' messages'));
					client.close();
					next();
				};

				client.options.type = 'text';
				client.options.reconnect = 0;
				client.on('message', function(msg) {
					messages.push(msg);
					msg === 'end' && finish();
				});
				client.on('error', NOOP);
				client.connect('ws://127.0.0.1:' + PORT + '/server/');
				setTimeout(finish, 2000);
			});

		}, 300);
	});

	Test.run();
});
