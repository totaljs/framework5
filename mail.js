// Total.js SMTP sender
// The MIT License
// Copyright 2016-2023 (c) Peter Širka <petersirka@gmail.com>

const CRLF = '\r\n';
const REG_ESMTP = /\besmtp\b/i;
const REG_STATE = /^\d{3}/;
const REG_WINLINE = /\r\n/g;
const REG_NEWLINE = /\n/g;
const REG_AUTH = /(AUTH LOGIN|AUTH PLAIN|PLAIN LOGIN|XOAUTH2|XOAUTH)/i;
const REG_STARTTLS = /STARTTLS/;
const REG_HEADER = /[\r\n\0]+[ \t]*/g;
const REG_CONTROL = /[\r\n\0]/;
const REG_ASCII = /^[\x20-\x7e]*$/;
const REG_QUOTES = /["\\]/g;
const REG_RFC5987 = /['()*]/g;

// A connection reset by the server. The errors of Bun's TLS have no "stack", so the code and the message are checked too
function isreset(err) {
	return err.code === 'ECONNRESET' || ((err.stack || err.message || '') + '').indexOf('ECONNRESET') !== -1;
}

// Attachments are written in blocks, one line contains 51 bytes (68 characters in Base64)
const LINE = 51;
const BLOCK = LINE * 1024;

var INDEXATTACHMENT = 0;

var Mailer = {};
Mailer.debug = false;
Mailer.Message = Message;
Mailer.Mail = Message;
Mailer.connections = {};
Mailer.create = (subject, body) => new Message(subject, body);
F.TUtils.EventEmitter2.extend(Mailer);

function Message(subject, body) {
	var self = this;
	self.subject = subject || '';
	self.body = body || '';
	self.type = 'html';
	// self.files;
	self.email_to = [];
	// self.email_reply;
	// self.email_cc;
	// self.email_bcc;
	self.email_from = '';
	self.closed = false;
	self.tls = false;
	// self.$callback;

	// t.headers;
	// t.$unsubscribe;
}

Message.prototype.preview = function(val) {
	this.$preview = val;
	return this;
};

Message.prototype.unsubscribe = function(url) {
	var tmp = url ? url.substring(0, 6) : '';
	this.$unsubscribe = url ? (tmp === 'http:/' || tmp === 'https:' ? '<' + url + '>' : '<mailto:' + url + '>') : null;
	return this;
};

Message.prototype.callback = function(fn) {
	this.$callback = fn;
	return this;
};

Message.prototype.sender = Message.prototype.from = function(email, name) {
	this.email_from = email;
	this.email_from_name = name;
	return this;
};

Message.prototype.high = function() {
	this.$priority = 1;
	return this;
};

Message.prototype.low = function() {
	this.$priority = 5;
	return this;
};

Message.prototype.confidential = function() {
	this.$confidential = true;
	return this;
};

Message.prototype.to = function(value, clear) {
	var self = this;
	if (clear)
		self.email_to.length = 0;
	self.email_to.push(value);
	return self;
};

Message.prototype.cc = function(value, clear) {
	var self = this;
	if (clear || !self.email_cc)
		self.email_cc = [];
	self.email_cc.push(value);
	return self;
};

Message.prototype.bcc = function(value, clear) {
	var self = this;
	if (clear || !self.email_bcc)
		self.email_bcc = [];
	self.email_bcc.push(value);
	return self;
};

Message.prototype.reply = function(value, clear) {
	var self = this;
	if (clear || !self.email_reply)
		self.email_reply = [];
	self.email_reply.push(value);
	return self;
};

Message.prototype.attachment = function(filename, name, contentid) {

	var self = this;
	var type;
	var ext;

	if (!name)
		name = typeof(filename) === 'string' ? F.Path.basename(filename) : 'attachment.bin';

	if (name) {
		ext = F.TUtils.getExtension(name);
		type = F.TUtils.contentTypes[ext] || 'application/octet-stream';
	}

	var obj = {};
	obj.name = name;
	obj.filename = filename;
	obj.type = type;
	obj.ext = ext;

	if (contentid) {
		obj.disposition = 'inline';
		obj.contentid = contentid;
	}

	if (!self.files)
		self.files = [];

	self.files.push(obj);
	return self;
};

Message.prototype.attachmentfs = function(storage, id, name, contentid) {

	var self = this;
	var ext;
	var type;

	if (name) {
		ext = F.TUtils.getExtension(name);
		type = F.TUtils.contentTypes[ext] || 'application/octet-stream';
	}

	var obj = {};
	obj.storage = storage;
	obj.name = name;
	obj.filename = id;
	obj.type = type;
	obj.ext = ext;

	if (contentid) {
		obj.disposition = 'inline';
		obj.contentid = contentid;
	}

	if (!self.files)
		self.files = [];

	self.files.push(obj);
	return self;
};

Message.prototype.manually = function() {
	this.$sending && clearImmediate(this.$sending);
	return this;
};

Message.prototype.send2 = function(callback) {

	var self = this;

	if (F.config.$tapi && F.config.$tapimail) {

		var data = {};

		data.to = [];

		for (let m of self.email_to)
			data.to.push(m);

		if (self.email_cc && self.email_cc.length) {
			data.cc = [];
			for (let m of self.email_cc)
				data.cc.push(m);
		}

		if (self.email_bcc && self.email_bcc.length) {
			data.bcc = [];
			for (let m of self.email_bcc)
				data.bcc.push(m);
		}

		if (self.email_reply && self.email_reply.length) {
			data.reply = [];
			for (let m of self.email_reply)
				data.reply.push(m);
		}

		data.from = self.email_from;
		data.subject = self.subject;
		data.type = self.type;
		data.body = self.body;
		data.priority = self.$priority;
		data.unsubscribe = self.$unsubscribe;
		data.confidential = self.$confidential;

		F.api('TAPI', 'mail', data).callback(callback || self.$callback || NOOP);
		return;
	}

	// Removes unused connections to different servers
	for (let key in F.temporary.smtp) {
		let conn = F.temporary.smtp[key];
		if (!conn.sending && !conn.messages.length && (!F.config.smtp || F.TUtils.tohost(F.config.smtp.server || '') !== key))
			Mailer.destroy(conn);
	}

	Mailer.send(F.config.smtp, self, callback);
};

Message.prototype.send = function(options, callback) {
	var self = this;
	Mailer.send(options, self, callback);
	return self;
};

// Finds the open connection with "keepalive"
function findcached(server) {
	var obj = F.temporary.smtp[server];
	return obj && !obj.destroyed ? obj : null;
}

// Adds messages to the queue of the connection
// A batch represents one call of "Mail.send()", so its callback is executed once
function enqueue(obj, messages, callback) {

	var isarray = messages instanceof Array;
	var arr = isarray ? messages : [messages];
	var batch = { callback: callback, pending: arr.length, count: 0, err: null, isarray: isarray };

	for (let m of arr) {
		obj.messages.push(m);
		obj.batches.push(batch);
	}

	F.stats.performance.mail += arr.length;
}

function execcallback(fn, err, response) {
	try {
		fn(err, response);
	} catch (e) {
		// It can't stop next messages
		F.error(e, 'Mail.callback()');
	}
}

// Finishes the message, it returns "false" if nobody listens to the result
function finishmessage(message, batch, err) {

	var is = false;

	if (message.$callback) {
		is = true;
		execcallback(message.$callback, err || null, message);
	}

	if (batch) {

		if (err)
			batch.err = batch.err || err;
		else
			batch.count++;

		batch.pending--;

		if (batch.callback) {
			is = true;
			if (!batch.pending)
				execcallback(batch.callback, batch.err, batch.isarray ? batch.count : message);
		}
	}

	return is;
}

// Finishes the message which is being sent
function finishcurrent(obj, err) {

	var message = obj.instance;
	var batch = obj.batch;

	if (!message)
		return true;

	obj.instance = null;
	obj.batch = null;
	obj.sent = false;
	return finishmessage(message, batch, err);
}

// Tells the error to every message of the connection, or logs it when none listens
Mailer.messagescallback = function(obj, err) {

	var messages = obj.messages;
	var batches = obj.batches || F.EMPTYARRAY;
	var is = false;

	obj.messages = [];
	obj.batches = [];

	if (obj.instance)
		is = finishcurrent(obj, err);

	for (let i = 0; i < messages.length; i++) {
		if (finishmessage(messages[i], batches[i], err))
			is = true;
	}

	!is && F.error(err, 'mail_smtp', obj.smtp && obj.smtp.server);
};

// The connection can't continue
function failconnection(obj, err) {

	if (obj.destroyed)
		return;

	var callback = obj.callback;
	var pending = obj.instance || obj.messages.length;

	obj.callback = null;
	Mailer.destroy(obj);

	if (obj.try) {
		callback && execcallback(callback, err);
		return;
	}

	// An idle connection
	if (!pending && (!err || isreset(err)))
		return;

	err && Mailer.$events.error && Mailer.emit('error', err, obj);
	pending && Mailer.messagescallback(obj, err);
}

// The server closed the connection
function closedconnection(obj) {
	if (obj.destroyed)
		return;
	if (obj.try && obj.quit) {
		let callback = obj.callback;
		obj.callback = null;
		Mailer.destroy(obj);
		callback && execcallback(callback, null, true);
	} else
		failconnection(obj, obj.try || obj.instance || obj.messages.length ? new Error('The SMTP server closed the connection.') : null);
}

function listenconnection(obj, socket, opt) {

	var onerror = err => failconnection(obj, err);

	socket.on('error', onerror);
	socket.on('clientError', onerror);
	socket.on('end', () => closedconnection(obj));
	socket.on('close', () => closedconnection(obj));

	socket.setTimeout(opt.timeout || 60000, function() {
		// The connection with "keepalive" can wait for next messages
		if (!obj.cached || obj.sending)
			failconnection(obj, F.TUtils.httpstatus(408));
	});
}

Mailer.tls = function(obj, opt) {

	var self = this;

	obj.tls = true;
	obj.socket.removeAllListeners();
	obj.socket.setTimeout(0);

	var tlsoptions = { socket: obj.socket, host: obj.socket.$host };

	for (let key in opt.tls)
		tlsoptions[key] = opt.tls[key];

	obj.socket2 = F.Tls.connect(tlsoptions, () => self.$send(obj, opt, true));

	// The callbacks belong to the connection ("obj"), not to the Mailer
	listenconnection(obj, obj.socket2, opt);
};

function destroysocket(socket) {
	socket.removeAllListeners();
	socket.on('error', NOOP);
	socket.end();
	socket.destroy();
}

Mailer.destroy = function(obj) {

	var self = this;

	if (obj.destroyed)
		return self;

	obj.destroyed = true;
	obj.closed = true;
	obj.sending = false;

	if (obj.stream) {
		obj.stream.destroy();
		obj.stream = null;
	}

	if (obj.socket) {
		destroysocket(obj.socket);
		obj.socket = null;
	}

	if (obj.socket2) {
		destroysocket(obj.socket2);
		obj.socket2 = null;
	}

	if (obj === F.temporary.smtp[obj.server])
		delete F.temporary.smtp[obj.server];

	delete self.connections[obj.id];
	return self;
};

Mailer.$writeattachment = function(obj) {

	if (obj.closed)
		return this;

	var attachment = obj.files ? obj.files.shift() : false;
	if (!attachment) {
		// The message is finished when the server confirms it
		obj.sent = true;
		Mailer.$writeline(obj, '--' + obj.boundary + '--' + CRLF + '.');
		return this;
	}

	if (attachment.storage) {
		FILESTORAGE(attachment.storage).readbuffer(attachment.filename, function(err, buffer, meta) {
			if (err) {
				F.error(err, 'Mail.filestorage()', attachment.filename);
				Mailer.$writeattachment(obj);
			} else {

				if (!attachment.name) {
					// The message can be sent again, so its attachments aren't changed
					attachment = Object.assign({}, attachment);
					attachment.name = meta.name;
					attachment.type = meta.type || 'application/octet-stream';
					attachment.extension = meta.ext;
				}

				writeattachment_buffer(attachment, obj, buffer);
			}
		});
	} else if (attachment.filename instanceof Buffer)
		writeattachment_buffer(attachment, obj, attachment.filename);
	else
		writeattachment_file(attachment, obj);

	return this;
};

// Encodes the name of the attachment
function encodefilename(value) {

	value = cleanheader(value);

	if (REG_ASCII.test(value))
		return 'filename="' + value.replace(REG_QUOTES, '\\$&') + '"';

	return 'filename="' + unicode_encode(value) + '"; filename*=UTF-8\'\'' + encodeURIComponent(value).replace(REG_RFC5987, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function writeattachment_header(attachment, obj) {

	var isCalendar = attachment.extension === 'ics';
	var message = [];

	message.push('--' + obj.boundary);

	if (!isCalendar) {
		let name = encodefilename(attachment.name);
		if (attachment.contentid) {
			message.push('Content-Disposition: inline; ' + name);
			message.push('Content-ID: <' + cleanheader(attachment.contentid) + '>');
		} else
			message.push('Content-Disposition: attachment; ' + name);
	}

	message.push('Content-Type: ' + cleanheader(attachment.type) + ';' + (isCalendar ? ' charset="utf-8"; method=REQUEST' : ''));
	message.push('Content-Transfer-Encoding: base64');
	message.push(CRLF);

	Mailer.$writeline(obj, message.join(CRLF));
}

function writeattachment_buffer(attachment, obj, buffer) {

	if (obj.closed)
		return;

	writeattachment_header(attachment, obj);

	for (let i = 0; i < buffer.length; i += BLOCK)
		writeblock(obj, buffer.subarray(i, i + BLOCK));

	Mailer.$writeline(obj, CRLF);
	Mailer.$writeattachment(obj);
}

function writeattachment_file(attachment, obj) {

	F.stats.performance.open++;

	var stream = F.Fs.createReadStream(attachment.filename, { highWaterMark: BLOCK });
	var isopen = false;
	var rest = null;

	obj.stream = stream;

	stream.on('error', function(err) {

		if (obj.closed)
			return;

		obj.stream = null;

		if (isopen) {
			// The attachment is not complete, so the message can't be finished
			failconnection(obj, err);
		} else {
			F.error(err, 'Mail.attachment()', attachment.filename);
			Mailer.$writeattachment(obj);
		}
	});

	stream.on('open', function() {
		isopen = true;
		!obj.closed && writeattachment_header(attachment, obj);
	});

	stream.on('data', function(chunk) {

		if (obj.closed)
			return;

		if (rest)
			chunk = Buffer.concat([rest, chunk]);

		// Only complete lines, otherwise the padding would be in the middle
		var length = chunk.length - (chunk.length % LINE);
		rest = length === chunk.length ? null : chunk.subarray(length);

		// Waits for a slow server
		if (length && !writeblock(obj, chunk.subarray(0, length))) {
			stream.pause();
			(obj.socket2 || obj.socket).once('drain', () => stream.resume());
		}
	});

	stream.on('end', function() {

		if (obj.closed)
			return;

		obj.stream = null;
		rest && writeblock(obj, rest);
		Mailer.$writeline(obj, CRLF);
		Mailer.$writeattachment(obj);
	});
}

// Writes binary data as lines in Base64
function writeblock(obj, buffer) {
	return obj.closed || (obj.socket2 || obj.socket).write(prepareBASE64(buffer.toString('base64')));
}

Mailer.try = function(options, callback) {
	var self = this;
	if (callback)
		self.send(options, undefined, callback);
	else
		return new Promise((resolve, reject) => self.send(options, undefined, err => err ? reject(err) : resolve()));
};

Mailer.send2 = function(messages, callback) {
	return this.send(F.config.smtp, messages, callback);
};

Mailer.send = function(opt, messages, callback) {

	var self = this;

	if (!opt)
		opt = {};

	var istry = messages === undefined;

	if (messages instanceof Array && !messages.length) {
		callback && callback(null, 0);
		return self;
	}

	var server = opt.server ? F.TUtils.tohost(opt.server) : '';
	var cache = istry ? null : opt.keepalive;
	var obj = cache && server ? findcached(server) : null;

	if (obj) {
		enqueue(obj, messages, callback);
		obj.trytosend();
		return self;
	}

	obj = {};
	obj.id = F.TUtils.guid();
	obj.buffer = [];
	obj.try = istry;
	obj.messages = [];
	obj.batches = [];
	obj.callback = istry ? callback : null;
	obj.closed = false;
	obj.message = null;
	obj.instance = null;
	obj.batch = null;
	obj.sent = false;
	obj.files = null;
	obj.count = 0;
	obj.socket = null;
	obj.tls = false;
	obj.date = new Date();

	if (!istry)
		enqueue(obj, messages, callback);

	if (!server)  {
		const err = new Error(opt.server ? 'Invalid SMTP server hostname.' : 'No SMTP server configuration.');
		if (istry)
			callback ? callback(err) : F.error(err, 'mail_smtp');
		else
			Mailer.messagescallback(obj, err);
		return self;
	}

	if (opt.secure && !opt.port)
		opt.port = 465;

	if (server !== opt.server)
		opt = Object.assign({}, opt, { server: server });

	self.connections[obj.id] = obj;

	if (opt.secure) {
		let internal = F.TUtils.copy(opt);
		internal.host = opt.server;
		obj.socket = F.Tls.connect(internal, () => Mailer.$send(obj, opt));
	} else
		obj.socket = F.Net.createConnection(opt.port || 25, opt.server);

	if (cache) {
		obj.trytosend = function() {
			if (!obj.sending && obj.messages.length) {
				obj.sending = true;
				nextmessage(obj);
			}
		};
		obj.TS = NOW.add(cache === true ? '10 minutes' : typeof(cache) === 'number' ? (cache + ' minutes') : cache);
		F.temporary.smtp[server] = obj;
	}

	obj.cached = cache;
	obj.server = server;
	obj.smtp = opt;
	obj.socket.$host = server;
	obj.host = server.substring(server.lastIndexOf('.', server.lastIndexOf('.') - 1) + 1);
	obj.sending = true;

	listenconnection(obj, obj.socket, opt);
	!opt.secure && obj.socket.on('connect', () => Mailer.$send(obj, opt));
	return self;
};

// Sends a next message or it finishes the connection
function nextmessage(obj) {

	while (obj.messages.length) {

		obj.buffer = [];

		try {
			Mailer.$writemessage(obj, obj.buffer);
			Mailer.$writeline(obj, obj.buffer.shift());
			return;
		} catch (err) {
			// An invalid message
			obj.buffer = [];
			obj.message = null;
			obj.files = null;
			Mailer.$events.error && Mailer.emit('error', err, obj);
			!finishcurrent(obj, err) && F.error(err, 'mail_smtp', obj.server);
			if (obj.closed)
				return;
		}
	}

	obj.sending = false;

	if (!obj.cached) {
		obj.quit = true;
		Mailer.$writeline(obj, 'QUIT');
	}
}

// Values in headers can't contain a new line, otherwise they could add next headers
function cleanheader(value) {
	return (value == null ? '' : (value + '')).replace(REG_HEADER, ' ');
}

function checkaddress(value) {
	value = value == null ? '' : (value + '');
	if (REG_CONTROL.test(value))
		throw new Error('Invalid email address: ' + value.replace(REG_HEADER, ' '));
	return value;
}

Mailer.$writemessage = function(obj, buffer) {

	var self = this;
	var msg = obj.messages.shift();
	var message = [];

	obj.instance = msg;
	obj.batch = obj.batches.shift();
	obj.sent = false;

	F.stats.other.mail++;
	F.$events.$mail && F.emit('$mail', msg);

	// The connection can be used for a long time
	obj.date = new Date();

	var dt = obj.date.getTime();
	var from = checkaddress(msg.email_from);

	obj.boundary = '--total5' + dt;
	obj.files = msg.files ? msg.files.slice(0) : null;

	message.push('MIME-Version: 1.0');
	buffer.push('MAIL FROM: <' + from + '>');

	if (!Mailer.domain)
		Mailer.domain = from.substring(from.lastIndexOf('@'));

	message.push('Message-ID: <total5X' + dt.toString(36) + 'X' + (INDEXATTACHMENT++) + 'X' + (INDEXATTACHMENT) + Mailer.domain + '>');

	msg.$priority && message.push('X-Priority: ' + msg.$priority);
	msg.$confidential && message.push('Sensitivity: Company-Confidential');

	message.push('From: ' + (msg.email_from_name ? (unicode_encode(msg.email_from_name) + ' <' + from + '>') : from));

	if (msg.headers) {
		for (let key in msg.headers)
			message.push(cleanheader(key) + ': ' + cleanheader(msg.headers[key]));
	}

	var builder = '';
	var mail;

	if (msg.email_to.length) {
		for (let item of msg.email_to) {
			mail = '<' + checkaddress(item) + '>';
			buffer.push('RCPT TO: ' + mail);
			builder += (builder ? ', ' : '') + mail;
		}
		message.push('To: ' + builder);
		builder = '';
	}

	if (msg.email_cc) {
		for (let item of msg.email_cc) {
			mail = '<' + checkaddress(item) + '>';
			buffer.push('RCPT TO: ' + mail);
			builder += (builder ? ', ' : '') + mail;
		}
		message.push('Cc: ' + builder);
		builder = '';
	}

	if (msg.email_bcc) {
		for (let item of msg.email_bcc)
			buffer.push('RCPT TO: <' + checkaddress(item) + '>');
	}

	buffer.push('DATA');

	message.push('Date: ' + obj.date.toUTCString());
	message.push('Subject: ' + unicode_encode(msg.subject));

	if (msg.$unsubscribe) {
		message.push('List-Unsubscribe: ' + cleanheader(msg.$unsubscribe));
		message.push('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
	}

	if (msg.email_reply) {
		for (let item of msg.email_reply)
			builder += (builder !== '' ? ', ' : '') + '<' + checkaddress(item) + '>';
		message.push('Reply-To: ' + builder);
		builder = '';
	}

	message.push('Content-Type: multipart/mixed; boundary="' + obj.boundary + '"');
	message.push('');
	message.push('--' + obj.boundary);
	message.push('Content-Type: text/' + msg.type + '; charset="utf-8"');
	message.push('Content-Transfer-Encoding: base64');
	message.push('');
	message.push(prepareBASE64(Buffer.from(msg.body.replace(REG_WINLINE, '\n').replace(REG_NEWLINE, CRLF)).toString('base64')));

	// if (msg.type === 'html' && msg.$preview) {
	// 	message.push('--' + obj.boundary);
	// 	message.push('Content-Type: text/plain; charset="utf-8"; format="fixed"');
	// 	message.push('Content-Transfer-Encoding: base64');
	// 	message.push('');
	// 	message.push(prepareBASE64(Buffer.from(msg.$preview.replace(REG_WINLINE, '\n').replace(REG_NEWLINE, CRLF)).toString('base64')));
	// }

	obj.message = message.join(CRLF);
	return self;
};

Mailer.$writeline = function(obj) {

	if (obj.closed)
		return false;

	var socket = obj.socket2 ? obj.socket2 : obj.socket;

	for (var i = 1; i < arguments.length; i++) {
		var line = arguments[i];
		if (line) {
			Mailer.debug && console.log('SEND', line);
			socket.write(line + CRLF);
		}
	}

	return true;
};

Mailer.$send = function(obj, options, autosend) {

	var self = this;
	var isAuthorized = false;
	var isAuthorization = false;
	var isHELO = false;
	var command = '';
	var auth = [];
	var socket = obj.socket2 ? obj.socket2 : obj.socket;
	var host = obj.host;
	var buffer = '';
	var isAttach = !options.tls || (obj.tls && options.tls);

	isAttach && Mailer.$events.send && Mailer.emit('send', obj);
	socket.setEncoding('utf8');

	var starttls = function() {
		obj.isTLS = true;
		Mailer.$writeline(obj, 'STARTTLS');
	};

	var online = function(line) {

		line = line.toUpperCase();
		Mailer.debug && console.log('<---', line);

		var code = line.match(REG_STATE);
		if (!code)
			return;

		code = +code[0];

		// The server offers STARTTLS: the password must not travel before it
		if (code === 250 && REG_STARTTLS.test(line))
			obj.canstarttls = true;

		if (code === 250 && !isAuthorization) {
			if (REG_AUTH.test(line) && (options.user && (options.password || options.token))) {
				isAuthorization = true;
				if (options.token && line.indexOf('XOAUTH2') !== -1) {
					auth.push('AUTH XOAUTH2');
					auth.push(Buffer.from('user=' + options.user + '\x01auth=Bearer ' + options.token + '\x01\x01').toString('base64'));
				} else if (line.lastIndexOf('XOAUTH') === -1) {
					auth.push('AUTH LOGIN');
					auth.push(Buffer.from(options.user).toString('base64'));
					auth.push(Buffer.from(options.password).toString('base64'));
				} else
					auth.push('AUTH PLAIN ' + Buffer.from('\0'+ options.user + '\0' + options.password).toString('base64'));
			}
		}

		// help
		if (line.substring(3, 4) === '-')
			return;

		if (!isAuthorized && isAuthorization) {
			isAuthorized = true;
			code = 334;
		}

		switch (code) {
			case 220:

				if (obj.isTLS) {
					!obj.tls && Mailer.tls(obj, options);
				} else {
					obj.secured = REG_ESMTP.test(line);
					command = options.heloid ? options.heloid : ((options.user && options.password) || obj.secured ? 'EHLO' : 'HELO');
					Mailer.$writeline(obj, command + ' ' + host);
				}

				return;

			case 250: // OPERATION
			case 251: // FORWARD
			case 235: // VERIFY

				// The server confirmed the message
				if (obj.sent) {
					obj.count++;
					let message = obj.instance;
					let batch = obj.batch;
					obj.instance = null;
					obj.batch = null;
					obj.sent = false;
					nextmessage(obj);
					finishmessage(message, batch);
					return;
				}

				if (obj.secured && !obj.isTLS && !obj.logged && obj.smtp.user && obj.smtp.password && (options.tls || obj.canstarttls)) {
					starttls();
					return;
				}

				if (obj.buffer.length)
					Mailer.$writeline(obj, obj.buffer.shift());
				else
					nextmessage(obj);

				return;

			case 221: // BYE
				closedconnection(obj);
				return;

			case 334: // LOGIN

				if (!obj.tls && !obj.isTLS && (options.tls || obj.canstarttls)) {
					starttls();
					return;
				}

				var value = auth.shift();
				if (value) {
					obj.logged = true;
					Mailer.$writeline(obj, value);
				} else
					failconnection(obj, new Error('Forbidden.'));

				return;

			case 354:
				Mailer.$writeline(obj, obj.message);
				obj.message = null;
				Mailer.$writeattachment(obj);
				return;

			default:

				if (code < 400)
					return;

				if (!obj.isTLS && code === 530 && REG_STARTTLS.test(line)) {
					// The message is sent again via the secured connection
					if (obj.instance) {
						obj.messages.unshift(obj.instance);
						obj.batches.unshift(obj.batch);
						obj.instance = null;
						obj.batch = null;
						obj.buffer = [];
					}
					starttls();
					return;
				}

				// An old server
				if (!obj.instance && !isHELO && !obj.logged && !options.heloid && command === 'EHLO' && (code === 500 || code === 502 || code === 504) && (!obj.isTLS || obj.tls)) {
					isHELO = true;
					Mailer.$writeline(obj, 'HELO ' + host);
					return;
				}

				// The server closes the connection or the message isn't sent completely
				if (!obj.instance || code === 421 || (!obj.message && !obj.sent)) {
					failconnection(obj, line);
					return;
				}

				// A problem with the current message only
				Mailer.$events.error && Mailer.emit('error', line, obj);

				let message = obj.instance;
				let batch = obj.batch;

				obj.instance = null;
				obj.batch = null;
				obj.sent = false;
				obj.buffer = [];
				obj.message = null;
				obj.files = null;

				if (obj.messages.length || obj.cached)
					Mailer.$writeline(obj, 'RSET');
				else
					nextmessage(obj);

				if (!finishmessage(message, batch, line))
					F.error(line, 'SMTP error');

				return;
		}
	};

	socket.on('data', function(data) {

		// An answer can be divided into more packets
		buffer += data;

		// Data received before the TLS can't be processed as a part of the secured connection
		while (!obj.closed && socket === (obj.socket2 || obj.socket)) {
			var index = buffer.indexOf(CRLF);
			if (index === -1)
				break;
			var line = buffer.substring(0, index);
			buffer = buffer.substring(index + CRLF.length);
			line && online(line);
		}
	});

	if (autosend) {
		command = 'EHLO';
		self.$writeline(obj, 'EHLO ' + host);
	}
};

Mailer.restart = function() {
	var self = this;
	self.off();
	self.debug = false;
	INDEXATTACHMENT = 0;
};

// Split Base64 to lines with 68 characters
function prepareBASE64(value) {

	var index = 0;
	var output = '';
	var length = value.length;

	while (index < length) {
		var max = index + 68;
		if (max > length)
			max = length;
		output += value.substring(index, max) + CRLF;
		index = max;
	}

	return output;
}

function unicode_encode(val) {
	return val ? '=?utf-8?B?' + Buffer.from(val.toString()).toString('base64') + '?=' : '';
}

// ======================================================
// EXPORTS
// ======================================================

exports.Mailer = Mailer;
exports.Message = Message;
exports.refresh = function() {
	for (let key in F.temporary.smtp) {
		let conn = F.temporary.smtp[key];
		if (conn.TS < NOW && !conn.sending && !conn.messages.length)
			Mailer.destroy(F.temporary.smtp[key]);
	}
};
