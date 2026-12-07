/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8509;

CONF.$imprint = false;

var serverclose = null;
var errors = [];

ON('error', e => errors.push(e));

// The server answers with a compressed message and closes the connection
ROUTE('SOCKET /server/', function($) {
	$.on('message', function(client, message) {
		client.send(message);
		setTimeout(() => client.close(4001, 'server'), 100);
	});
});

// The client sends a compressed message and closes the connection
ROUTE('SOCKET /client/', function($) {
	$.on('close', function(client, code, message) {
		serverclose = { code: code, message: message };
	});
});

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('WebSocket: close after a compressed message', function(next) {

		var arr = [];
		var body = { text: 'Total.js '.repeat(200) };

		arr.push(function(resume) {
			WEBSOCKETCLIENT(function(client) {
				var message = null;
				client.options.reconnect = 0;
				client.connect('ws://127.0.0.1:' + PORT + '/server/');
				client.on('open', () => client.send(body));
				client.on('message', msg => message = msg);
				client.on('close', function(code, reason) {
					Test.print('Client: a message before closing', message && message.text === body.text ? null : 'Unexpected message');
					Test.print('Client: a code and a message of closing', code === 4001 && reason === 'server' ? null : 'Unexpected: ' + code + ' ' + reason);
					resume();
				});
			});
		});

		arr.push(function(resume) {
			WEBSOCKETCLIENT(function(client) {
				client.options.reconnect = 0;
				client.connect('ws://127.0.0.1:' + PORT + '/client/');
				client.on('open', function() {
					client.send(body);
					setTimeout(() => client.close(4002, 'client'), 100);
				});
				client.on('close', function() {
					setTimeout(function() {
						Test.print('Server: a code and a message of closing', serverclose && serverclose.code === 4002 && serverclose.message === 'client' ? null : 'Unexpected: ' + JSON.stringify(serverclose));
						Test.print('Without errors', errors.length ? errors.join(', ') : null);
						resume();
					}, 200);
				});
			});
		});

		arr.async(next);
	});

	setTimeout(() => Test.run(), 300);
});
