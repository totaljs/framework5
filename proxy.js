// Total.js client for Proxy
// The MIT License
// Copyright 2017-2026 (c) Peter Širka <petersirka@gmail.com>

// Protocol: 1 byte type, 4 bytes request ID (UInt32BE) and data
// 0: init, 1: data, 2: end, 3: error, 4: abort, 5: pause, 6: resume
// Unknown types are ignored, so older versions of the client/server are compatible (without the flow control)
const TYPE_INIT = 0;
const TYPE_DATA = 1;
const TYPE_END = 2;
const TYPE_ERROR = 3;
const TYPE_ABORT = 4;
const TYPE_PAUSE = 5;
const TYPE_RESUME = 6;

// Max. size of unsent data in the tunnel, then reading of the source is paused
const MAXBUFFER = 1024 * 1024 * 2;
const MAXPENDING = 16;
const MINCOMPRESS = 1024;

const REG_COMPRESSIBLE = /text\/|json|javascript|xml|x-www-form-urlencoded/i;
const REG_EVENTSTREAM = /event-stream/i;

function log() {
	let arr = [new Date().format('yyyy-MM-dd HH:mm:ss')];
	for (let arg of arguments)
		arr.push(arg);
	console.log.apply(console, arr);
}

// Already compressed and small content is sent without a compression
function compressible(headers) {
	const type = headers['content-type'];
	const length = headers['content-length'];
	return !!type && !headers['content-encoding'] && REG_COMPRESSIBLE.test(type) && !REG_EVENTSTREAM.test(type) && (!length || +length >= MINCOMPRESS);
}

// Compressed and uncompressed messages can overtake each other,
// so all messages of one request (in one direction) must have the same "compress" value
function send(socket, type, id, data, compress) {
	const buffer = Buffer.allocUnsafe(5 + (data ? data.length : 0));
	buffer[0] = type;
	buffer.writeUInt32BE(id, 1);
	data && data.copy(buffer, 5);
	socket.send(buffer, !compress);
}

function isbusy(socket) {
	return !socket.isclosed && socket.socket && (socket.socket.writableLength > MAXBUFFER || (socket.deflatepending && socket.deflatepending.length > MAXPENDING));
}

// Controls reading of the source: "remote" - the opposite side is slow, "local" - the tunnel is slow
function Flow(stream, socket) {
	const t = this;
	t.stream = stream;
	t.socket = socket;
	t.remote = false;
	t.local = false;
	t.timer = null;
	t.check = function() {
		t.timer = null;
		t.next();
	};
}

Flow.prototype.refresh = function() {
	if (this.remote || this.local)
		this.stream.pause();
	else
		this.stream.resume();
};

Flow.prototype.next = function() {
	const t = this;
	const is = !t.stream.destroyed && isbusy(t.socket);
	if (is && !t.timer)
		t.timer = setTimeout(t.check, 5);
	if (t.local !== is) {
		t.local = is;
		t.refresh();
	}
};

Flow.prototype.pause = function(is) {
	this.remote = is;
	this.refresh();
};

// Writes data to the target, a slow target pauses the source on the opposite side
function write(target, data, socket, id, item) {
	if (!target.write(data) && !item.paused) {
		item.paused = true;
		send(socket, TYPE_PAUSE, id);
		target.once('drain', function() {
			item.paused = false;
			send(socket, TYPE_RESUME, id);
		});
	}
}

function tokenhash(value) {
	return F.Crypto.createHash('sha256').update(value + '').digest();
}

// Client implementation
(function() {

	function help() {
		console.log('Proxy client arguments:');
		console.log('client [WSS proxy server] [port or ip:port] [token]');
	}

	function request(client, pending, id, meta, source, logger) {

		const opt = {};
		opt.hostname = source[0];
		opt.port = source[1];
		opt.headers = meta.headers;
		opt.headers['x-proxy'] = 'Total.js';
		opt.headers.host = source[0] + ':' + source[1];
		opt.method = meta.method;
		opt.path = meta.url;

		logger && logger('[' + opt.method + ']', meta.ip, opt.path);

		const item = { paused: false, compress: false };

		const done = function(type, data) {
			if (pending[id] === item) {
				delete pending[id];
				send(client, type, id, data, item.compress);
			}
		};

		const onerror = err => done(TYPE_ERROR, Buffer.from(err.toString(), 'utf8'));

		pending[id] = item;

		try {
			item.req = Total.Http.request(opt);
		} catch (e) {
			onerror(e);
			return;
		}

		item.req.on('error', onerror);
		item.req.on('response', function(res) {

			if (pending[id] !== item) {
				res.destroy();
				return;
			}

			item.compress = meta.method !== 'HEAD' && compressible(res.headers);
			item.flow = new Flow(res, client);
			send(client, TYPE_INIT, id, Buffer.from(JSON.stringify({ status: res.statusCode, headers: res.headers }), 'utf8'), item.compress);

			res.on('data', function(chunk) {
				if (pending[id] === item) {
					send(client, TYPE_DATA, id, chunk, item.compress);
					item.flow.next();
				}
			});

			res.on('error', onerror);
			res.on('close', () => done(TYPE_ABORT));
			res.on('end', function() {
				done(TYPE_END);
				// The response can be sent before the end of the request
				!item.req.writableEnded && item.req.destroy();
			});
		});
	}

	function connect(source, target, logger, token) {

		const client = F.websocketclient();
		let pending = {};

		const clear = function() {
			const items = pending;
			pending = {};
			for (let key in items)
				items[key].req && items[key].req.destroy();
		};

		client.options.type = 'binary';
		client.options.reconnectserver = true;

		if (token)
			client.headers['x-proxy-token'] = token;

		client.connect(target.replace(/^http/i, 'ws'));

		client.on('open', function() {
			clear();
			logger && logger('[OK]', 'Proxy client successfully connected to ' + target);
		});

		client.on('close', function(code, message) {
			clear();
			logger && logger('[NO]', 'Proxy client is disconnected' + (message ? (': ' + message) : '.'));
		});

		client.on('message', function(msg) {

			const type = msg[0];
			const id = msg.readUInt32BE(1);
			const data = msg.subarray(5);

			if (type === TYPE_INIT) {
				request(client, pending, id, JSON.parse(data.toString('utf8')), source, logger);
				return;
			}

			const item = pending[id];
			if (!item)
				return;

			switch (type) {
				case TYPE_DATA:
					write(item.req, data, client, id, item);
					break;
				case TYPE_END:
					item.req.end();
					break;
				case TYPE_ABORT:
					delete pending[id];
					item.req.destroy();
					break;
				case TYPE_PAUSE:
				case TYPE_RESUME:
					item.flow && item.flow.pause(type === TYPE_PAUSE);
					break;
			}

		});

		return client;
	}

	exports.client = function(proxyserver, port, logger = log, token) {

		if (!proxyserver || !port) {
			help();
			return;
		}

		const source = (port + '').split(':');

		if (!source[1]) {
			source[1] = +source[0];
			source[0] = '127.0.0.1';
		}

		return connect(source, proxyserver, logger, token);
	};

})();

// Server implementation
(function() {

	const CHECKTIMEOUT = 2500;

	var Messages = 0;
	var Client = null;
	var Pending = {};
	var Logger = null;
	var Token = null;

	// The request failed, the part of the response can be already sent
	function fail(item) {
		const ctrl = item.ctrl;
		if (ctrl.res.headersSent)
			ctrl.res.destroy();
		else
			ctrl.fallback(502);
	}

	function clear() {
		const items = Pending;
		Pending = {};
		for (let key in items)
			fail(items[key]);
	}

	// The connection can be dead without closing (e.g. a lost network), then the next client replaces it
	function checkclient() {
		const client = Client;
		if (!client.$checking) {
			client.$checking = true;
			client.ping();
			setTimeout(function() {
				client.$checking = false;
				if (client === Client && client.latency == null)
					client.socket.destroy();
			}, CHECKTIMEOUT);
		}
	}

	// Handles communication between the server and proxy client
	function socket($) {

		$.autodestroy();

		$.on('open', function(client) {

			if (Token && !F.Crypto.timingSafeEqual(Token, tokenhash(client.headers['x-proxy-token'] || ''))) {
				let err = 'Invalid token';
				Logger && Logger('[NO]', err);
				client.close(4001, err);
				return;
			}

			if (Client) {
				let err = 'Proxy client is already in use';
				Logger && Logger('[NO]', err);
				client.close(4001, err);
				checkclient();
			} else {
				Logger && Logger('[OK]', 'Proxy client is connected');
				Client = client;
			}
		});

		$.on('close', function(client) {
			if (Client === client) {
				Client = null;
				clear();
				Logger && Logger('[NO]', 'Proxy client is disconnected.');
			}
		});

		$.on('message', function(client, msg) {

			if (client !== Client)
				return;

			const type = msg[0];
			const id = msg.readUInt32BE(1);
			const data = msg.subarray(5);
			const item = Pending[id];

			// The request could be canceled
			if (!item)
				return;

			const ctrl = item.ctrl;

			switch (type) {
				case TYPE_INIT:
					const tmp = JSON.parse(data.toString('utf8'));
					delete tmp.headers.connection;
					delete tmp.headers['content-length'];
					ctrl.res.writeHead(tmp.status, tmp.headers);
					break;
				case TYPE_DATA:
					write(ctrl.res, data, client, id, item);
					break;
				case TYPE_END:
					delete Pending[id];
					ctrl.res.end();
					break;
				case TYPE_ERROR:
					delete Pending[id];
					Logger && Logger('[NO]', ctrl.req.method, ctrl.req.url, data.toString('utf8'));
					fail(item);
					break;
				case TYPE_ABORT:
					delete Pending[id];
					fail(item);
					break;
				case TYPE_PAUSE:
				case TYPE_RESUME:
					item.flow.pause(type === TYPE_PAUSE);
					break;
			}

		});
	}

	// Handles communication between the client and server
	function proxy(ctrl) {

		if (!Client) {
			ctrl.invalid('Not yet available.');
			return;
		}

		const client = Client;
		const req = ctrl.req;
		const id = Messages;
		const compress = compressible(req.headers);
		const item = { ctrl: ctrl, paused: false, flow: new Flow(req, client) };

		Messages = (Messages + 1) >>> 0;

		// For answer
		Pending[id] = item;

		// Sent initial data
		send(client, TYPE_INIT, id, Buffer.from(JSON.stringify({ headers: req.headers, url: req.url, method: req.method, ip: ctrl.ip }), 'utf8'), compress);

		// Send data
		req.on('data', function(chunk) {
			if (Pending[id] === item) {
				send(client, TYPE_DATA, id, chunk, compress);
				item.flow.next();
			}
		});

		// Send empty buffer
		req.on('end', () => Pending[id] === item && send(client, TYPE_END, id, null, compress));

		// The browser closed the connection before the end of the response
		ctrl.res.on('close', function() {
			if (Pending[id] === item) {
				delete Pending[id];
				send(client, TYPE_ABORT, id, null, compress);
			}
		});
	}

	exports.server = function(endpoint = '/', socketendpoint = '/', logger = log, token) {
		PROXY(endpoint, proxy).check(ctrl => ctrl.method !== 'SOCKET');
		ROUTE('SOCKET {0} @binary <100MB'.format(socketendpoint), socket);
		Logger = logger;
		Token = token ? tokenhash(token) : null;
	};

})();
