/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// SMTP client: results of messages, lost connections, keepalive, TLS and attachments

const Fs = require('fs');
const Os = require('os');
const Net = require('net');
const Tls = require('tls');
const Path = require('path');
const PORT = 8542;

// For the test only
const KEY = '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgQhFpkWUfj56vEHNg\n1aikSjBWO5iw0UwEah6B6dE8tcqhRANCAATDQ+T8zlD5OPELFjVUAtbctd+HZ5K4\nubBOBJquP4rmHwLNZ/hDrpwObwRKMBqlibO6RG8aawiblTnNEJb33ubL\n-----END PRIVATE KEY-----\n';
const CERT = '-----BEGIN CERTIFICATE-----\nMIIBXjCCAQSgAwIBAgIUb994S1uPbtS2+QWcRC+fms/Q554wCgYIKoZIzj0EAwIw\nFDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTExNjE3MjIyMFoYDzIxMjYxMDIz\nMTcyMjIwWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO\nPQMBBwNCAATDQ+T8zlD5OPELFjVUAtbctd+HZ5K4ubBOBJquP4rmHwLNZ/hDrpwO\nbwRKMBqlibO6RG8aawiblTnNEJb33ubLozIwMDAdBgNVHQ4EFgQUBcjvoE+IpbA9\nReakkeZzYX789iUwDwYDVR0TAQH/BAUwAwEB/zAKBggqhkjOPQQDAgNIADBFAiAI\nUT9PSY4zKulj4PESs3//gpIow7X24Qqi+m8RJC4ZvgIhAPnQ6r1bMzwmfL/Zte7x\nWwSyWhBEJZcrHkLowRTbX3QV\n-----END CERTIFICATE-----\n';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const errors = [];
const logs = [];

CONF.$imprint = false;
console.error = NOOP; // expected errors
process.on('uncaughtException', err => errors.push(err.message));

const ferror = F.error;
F.error = function(err, name) {
	if (!err)
		return ferror.apply(this, arguments);
	logs.push((err.message || err) + '|' + name);
};

// A strict SMTP server, the behavior depends on recipients
function smtp(port, opt) {

	var self = { mails: [], commands: [], connections: 0, socket: null };

	var process = function(socket, secured) {

		var mail = null;
		var data = false;
		var buffer = '';
		var auth = 0;

		var write = function(value) {
			if (opt.split) {
				// Each answer is divided into two packets
				socket.write(value.substring(0, 2));
				setTimeout(() => socket.writable && socket.write(value.substring(2) + '\r\n'), 10);
			} else
				socket.writable && socket.write(value + '\r\n');
		};

		var is = name => mail.to.some(n => n.indexOf(name) !== -1);

		self.socket = socket;
		socket.on('error', NOOP);
		!secured && write('220 test ESMTP');

		var ondata = function(chunk) {
			buffer += chunk.toString('utf8');
			while (true) {

				var index = buffer.indexOf(data ? '\r\n.\r\n' : '\r\n');
				if (index === -1)
					return;

				var line = buffer.substring(0, index);
				buffer = buffer.substring(index + (data ? 5 : 2));

				if (data) {
					data = false;
					mail.data = line;
					if (is('spam'))
						write('554 Spam');
					else {
						self.mails.push(mail);
						write('250 Queued');
					}
					mail = null;
					continue;
				}

				self.commands.push((secured ? 'TLS ' : '') + line);

				if (auth) {
					auth--;
					write(auth ? '334 Password' : opt.forbidden ? '535 Invalid credentials' : '235 OK');
					continue;
				}

				switch (line.split(/\s|:/)[0]) {
					case 'EHLO':
						if (opt.old)
							write('502 Unknown command');
						else
							write(opt.tls && !secured ? '250-test\r\n250 STARTTLS' : opt.auth ? '250-test\r\n250 AUTH LOGIN PLAIN' : '250 test');
						break;
					case 'HELO':
						write('250 test');
						break;
					case 'AUTH':
						auth = 2;
						write('334 Username');
						break;
					case 'STARTTLS':
						socket.removeListener('data', ondata);
						// The second answer is an attack, it can't be processed
						socket.write('220 Ready\r\n250 AUTH LOGIN\r\n'.substring(0, opt.inject ? 100 : 11));
						var tls = new Tls.TLSSocket(socket, { isServer: true, key: KEY, cert: CERT, maxVersion: opt.maxversion, ciphers: opt.ciphers });
						tls.on('secure', () => self.cipher = tls.getCipher().name);
						if (opt.silent) {
							tls.on('error', NOOP);
							tls.resume();
						} else
							process(tls, true);
						return;
					case 'MAIL':
						if (mail)
							write('503 Nested MAIL');
						else {
							mail = { to: [] };
							write('250 OK');
						}
						break;
					case 'RCPT':
						if (line.indexOf('reject') !== -1)
							write('550 No such user');
						else {
							mail.to.push(line);
							write('250 OK');
						}
						break;
					case 'DATA':
						if (is('drop'))
							socket.destroy();
						else if (is('end'))
							socket.end();
						else if (!is('silent')) {
							data = true;
							write('354 Go');
						}
						break;
					case 'RSET':
						mail = null;
						write('250 OK');
						break;
					case 'QUIT':
						write('221 Bye');
						socket.end();
						break;
				}
			}
		};

		socket.on('data', ondata);
	};

	self.server = Net.createServer(function(socket) {
		self.connections++;
		process(socket);
	});

	return new Promise(resolve => self.server.listen(port, '127.0.0.1', () => resolve(self)));
}

Test.push('Mail connections', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 600)));
	var compare = (name, response, expected) => check(name, JSON.stringify(response) === JSON.stringify(expected), response);

	var make = function(to, callback) {
		var message = new Mail.Message('Subject', '<b>Body</b>\nľščťž');
		message.from('from@example.com');
		message.to(to + '@example.com');
		callback && message.callback(callback);
		return message;
	};

	// Returns results of callbacks of messages and the callback of "send()"
	var send = async function(opt, names, timeout) {
		var output = { messages: [], send: [] };
		var isarray = names instanceof Array;
		var messages = (isarray ? names : [names]).map(name => typeof(name) === 'string' ? make(name, err => output.messages.push(name + ': ' + (err ? (err.message || err) : 'OK'))) : name);
		Mail.send(opt, isarray ? messages : messages[0], (err, response) => output.send.push(err ? (err.message || err) + '' : 'OK', typeof(response) === 'object' ? 'message' : response));
		await pause(timeout || 150);
		return output;
	};

	(async function() {

		var opt = { server: '127.0.0.1', port: PORT };
		var server = await smtp(PORT, {});
		var CLOSED = 'The SMTP server closed the connection.';
		var res;

		await pause(200);

		// Results
		compare('A message', await send(opt, 'a'), { messages: ['a: OK'], send: ['OK', 'message'] });
		compare('A rejected recipient', await send(opt, 'reject'), { messages: ['reject: 550 NO SUCH USER'], send: ['550 NO SUCH USER', 'message'] });
		compare('A rejected message', await send(opt, 'spam'), { messages: ['spam: 554 SPAM'], send: ['554 SPAM', 'message'] });
		compare('A dropped connection', await send(opt, 'drop'), { messages: ['drop: ' + CLOSED], send: [CLOSED, 'message'] });
		compare('A closed connection', await send(opt, 'end'), { messages: ['end: ' + CLOSED], send: [CLOSED, 'message'] });
		compare('Timeout', await send(Object.assign({ timeout: 100 }, opt), 'silent', 300), { messages: ['silent: 408: Request Timeout'], send: ['408: Request Timeout', 'message'] });

		var count = 0;
		make('a').send(opt, () => count++);
		await pause(100);
		compare('message.send() executes the callback once', count, 1);

		logs.length = 0;
		Mail.send(opt, make('drop'));
		await pause(100);
		compare('An error without callbacks is logged', logs, [CLOSED + '|mail_smtp']);

		// More messages
		server.mails = [];
		var arr = [make('a'), make('b'), make('c')];
		compare('More messages', (await send(opt, arr)).send, ['OK', 3]);
		check('More messages: the array is not changed', arr.length === 3 && server.mails.length === 3, [arr.length, server.mails.length]);

		server.mails = [];
		res = await send(opt, ['reject', 'b', 'spam', 'd']);
		compare('More messages with problems', res, { messages: ['reject: 550 NO SUCH USER', 'b: OK', 'spam: 554 SPAM', 'd: OK'], send: ['550 NO SUCH USER', 2] });
		check('More messages with problems: delivered', server.mails.length === 2, server.mails.length);
		compare('More messages and a dropped connection', (await send(opt, ['a', 'drop', 'c'])).messages, ['a: OK', 'drop: ' + CLOSED, 'c: ' + CLOSED]);
		compare('An empty array', (await send(opt, [])).send, ['OK', 0]);

		// Exceptions in callbacks
		server.mails = [];
		Mail.send(opt, [make('a', () => { throw new Error('Callback'); }), make('b')]);
		await pause(150);
		check('An exception in the callback', server.mails.length === 2 && !errors.length, [server.mails.length, errors]);

		// Keepalive
		var keepalive = Object.assign({ keepalive: true, timeout: 200 }, opt);
		var connections = server.connections;
		server.mails = [];
		await send(keepalive, 'a', 1100);
		res = await send(keepalive, 'b');
		check('Keepalive', res.send[0] === 'OK' && res.messages[0] === 'b: OK' && server.connections === connections + 1, [res, server.connections - connections]);
		var dates = server.mails.map(n => n.data.match(/Date: (.*)/)[1]);
		check('Keepalive: each message has own date', dates.length === 2 && dates[0] !== dates[1], dates);
		await send(keepalive, 'reject');
		check('Keepalive: a rejected message keeps the connection', (await send(keepalive, 'c')).messages[0] === 'c: OK' && server.connections === connections + 1, server.connections - connections);
		server.socket.end();
		await pause(100);
		check('Keepalive: the server closed the connection', (await send(keepalive, 'd')).messages[0] === 'd: OK' && server.connections === connections + 2);
		F.temporary.smtp['127.0.0.1'].TS = new Date(0);
		F.TMail.refresh();
		check('Keepalive: expiration', (await send(keepalive, 'e')).messages[0] === 'e: OK' && server.connections === connections + 3);
		Mail.destroy(F.temporary.smtp['127.0.0.1']);

		// Verification
		compare('Mail.try()', await Mail.try(opt).then(() => 'OK').catch(err => err), 'OK');
		check('Mail.try(): an error', await Mail.try({ server: '127.0.0.1', port: PORT + 9 }).then(() => false).catch(() => true));

		// Injection
		server.commands = [];
		server.mails = [];
		var message = make('a');
		message.to('b@example.com>\r\nRCPT TO: <victim@example.com');
		res = await send(opt, [message, make('c')]);
		check('An invalid address', res.send[0].indexOf('Invalid email address') === 0 && res.send[1] === 1 && !server.commands.some(n => n.indexOf('victim') !== -1), [res, server.commands]);

		message = make('a');
		message.headers = { 'X-Test': 'a\r\nX-Injected: 1' };
		message.attachment(Buffer.from('A'), 'a"b\r\nX-Injected: 2.txt');
		server.mails = [];
		await send(opt, message);
		check('Headers can\'t contain a new line', server.mails[0] && !/^X-Injected/m.test(server.mails[0].data) && server.mails[0].data.indexOf('filename="a\\"b X-Injected: 2.txt"') !== -1, server.mails[0]);

		// Attachments
		var filename = Path.join(Os.tmpdir(), 'total5mail' + process.pid + '.txt');
		var content = Buffer.alloc(3000001);
		for (var i = 0; i < content.length; i++)
			content[i] = i % 251;
		Fs.writeFileSync(filename, content);
		message = make('a');
		message.attachment(filename);
		message.attachment(filename + '.missing', 'missing.txt');
		message.attachment(content, 'Účtovný \'súbor\'.pdf');
		server.mails = [];
		logs.length = 0;
		await send(opt, message, 500);
		await send(opt, message, 500);
		Fs.unlinkSync(filename);

		for (var i = 0; i < 2; i++) {
			var parts = server.mails[i].data.split('\r\n--');
			var files = parts.filter(n => n.indexOf('Content-Disposition') !== -1);
			var valid = files.length === 2 && files.every(n => Buffer.from(n.substring(n.indexOf('\r\n\r\n')), 'base64').equals(content)) && files.every(n => n.split('\r\n').every(m => m.length < 200));
			check('Attachments ' + (i + 1), valid && files[0].indexOf('filename="' + Path.basename(filename) + '"') !== -1 && files[1].indexOf("filename*=UTF-8''%C3%9A%C4%8Dtovn%C3%BD%20%27s%C3%BAbor%27.pdf") !== -1, files.map(n => n.substring(0, 300)));
		}
		check('A missing attachment is logged', logs.length === 2 && logs[0].indexOf('Mail.attachment()') !== -1, logs);

		// Answers
		server = await smtp(PORT + 1, { split: true });
		compare('Divided answers', (await send({ server: '127.0.0.1', port: PORT + 1 }, ['a', 'b'], 500)).send, ['OK', 2]);
		server = await smtp(PORT + 2, { old: true });
		compare('An old server without EHLO', (await send({ server: '127.0.0.1', port: PORT + 2 }, 'a')).messages, ['a: OK']);

		// TLS
		var secured = { server: '127.0.0.1', user: 'user', password: 'password', timeout: 300, tls: { rejectUnauthorized: false }};
		server = await smtp(PORT + 3, { tls: true, auth: true, inject: true, maxversion: 'TLSv1.2', ciphers: 'ECDHE-ECDSA-AES256-GCM-SHA384:ECDHE-ECDSA-AES128-GCM-SHA256' });
		secured.port = PORT + 3;
		compare('TLS', (await send(secured, ['a', 'b'], 300)).messages, ['a: OK', 'b: OK']);
		check('TLS: modern ciphers', server.cipher && server.cipher.indexOf('GCM') !== -1 && server.commands.every(n => /^(EHLO|STARTTLS|TLS)/.test(n)), [server.cipher, server.commands]);
		compare('TLS: an invalid certificate', (await send(Object.assign({}, secured, { tls: undefined }), 'a', 300)).messages.length, 1);
		await smtp(PORT + 4, { tls: true, silent: true });
		secured.port = PORT + 4;
		compare('TLS: timeout', (await send(secured, 'a', 700)).messages, ['a: 408: Request Timeout']);
		await smtp(PORT + 5, { auth: true, forbidden: true });
		compare('Invalid credentials', (await send({ server: '127.0.0.1', port: PORT + 5, user: 'user', password: 'password' }, ['a', 'b'])).messages, ['a: 535 INVALID CREDENTIALS', 'b: 535 INVALID CREDENTIALS']);

		// Configuration
		F.config.smtp = null;
		F.config.$tapimail = false;
		res = [];
		make('a').send2(err => res.push(err.message));
		HTMLMAIL('a@example.com', 'Subject', 'Body', err => res.push(err.message));
		await pause(50);
		compare('Without configuration', res, ['No SMTP server configuration.', 'No SMTP server configuration.']);
		check('unsubscribe(null)', make('a').unsubscribe(null).$unsubscribe === null);
		check('Connections are released', !Object.keys(Mail.connections).length && !Object.keys(F.temporary.smtp).length && !errors.length, [Object.keys(Mail.connections).length, errors]);
		next();

	})().catch(function(e) {
		check('Unexpected exception', false, e.stack);
	});
});

setTimeout(() => Test.run(() => process.exit(0)), 300);
