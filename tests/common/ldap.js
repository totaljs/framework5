/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// Tests with a simple fake LDAP server

const Net = require('net');
const PORT = 8730;

const equal = (name, a, b) => Test.print(name, JSON.stringify(a) === JSON.stringify(b) ? null : ('Expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)));
const uncaught = [];

process.removeAllListeners('uncaughtException');
process.on('uncaughtException', err => uncaught.push(err + ''));

// BER encoder
function ber(tag, ...values) {
	var body = Buffer.concat(values.map(n => Buffer.isBuffer(n) ? n : Buffer.from(n)));
	var len = body.length;
	return Buffer.concat([Buffer.from(len < 128 ? [tag, len] : len < 65536 ? [tag, 0x82, len >> 8, len & 255] : [tag, 0x83, len >> 16, (len >> 8) & 255, len & 255]), body]);
}

const PAGING = '1.2.840.113556.1.4.319';
const int = n => ber(2, [n]);
const str = n => ber(4, n);
const result = (tag, status, err) => ber(tag, ber(10, [status]), str(''), str(err || ''));
const message = (...values) => ber(0x30, int(1), ...values);
const bind = (status, err) => message(result(0x61, status, err));
const done = (status, err) => message(result(0x65, status, err));
const page = cookie => message(result(0x65, 0), ber(0xa0, ber(0x30, str(PAGING), str(ber(0x30, int(0), str(cookie))))));
const entry = attrs => message(ber(0x64, str('cn=test'), ber(0x30, ...Object.keys(attrs).map(key => ber(0x30, str(key), ber(0x31, ...[].concat(attrs[key]).map(str)))))));

var handler;
var requests = [];

const server = Net.createServer(function(socket) {
	var index = 0;
	socket.on('error', NOOP);
	socket.on('data', function(chunk) {
		requests.push(chunk);
		handler(socket, index++);
	});
});

// "respond" is executed after the successful bind
function call(opt, respond, callback) {

	requests = [];
	handler = (socket, index) => index ? respond(socket, index) : socket.write(bind(0));

	opt = Object.assign({ ldap: { host: '127.0.0.1', port: PORT }, user: 'cn=admin', password: '123456', dn: 'dc=test', type: 'person' }, opt);

	var count = 0;
	var beg = Date.now();

	LDAP(opt, function(err, response) {
		count++;
		// Waits for an unexpected second call
		count === 1 && setTimeout(() => callback(err ? ((err.message || err) + '') : null, response, { count: count, time: time, opt: opt }), 30);
		var time = Date.now() - beg;
	});
}

Test.push('LDAP', function(next) {

	var arr = [];

	arr.push(next => server.listen(PORT, '127.0.0.1', next));

	arr.push(function(next) {
		var guid = Buffer.from([1, 2, 254, 255]);
		var attrs = { cn: 'Peter Širka', memberOf: ['a', 'b'], mail: ['', 'a@b.sk'], objectGUID: guid, photo: guid, code: guid, age: '30', constructor: 'x' };
		call({ attributes: { photo: 'buffer', code: 'base64', age: 'number' } }, socket => socket.write(Buffer.concat([entry(attrs), entry({ cn: 'B' }), done(0)])), function(err, response, meta) {
			equal('Without error', err, null);
			equal('Count of entries', response.length, 2);
			equal('Text', response[0].cn, 'Peter Širka');
			equal('More values', response[0].memberOf, ['a', 'b']);
			equal('Empty first value', response[0].mail, ['', 'a@b.sk']);
			equal('objectGUID', response[0].objectGUID, '0102feff');
			equal('Buffer', Buffer.isBuffer(response[0].photo) && response[0].photo.equals(guid), true);
			equal('Base64', response[0].code, guid.toString('base64'));
			equal('Number', response[0].age, 30);
			equal('Name of attribute from Object.prototype', response[0].constructor, 'x');
			Test.print('Without waiting (' + meta.time + ' ms)', meta.time < 1000 ? null : 'Too slow');
			next();
		});
	});

	arr.push(function(next) {
		// Every byte in own chunk + a long pause in the middle of the message
		var data = Buffer.concat([entry({ cn: 'A'.repeat(300) }), entry({ cn: 'B' }), done(0)]);
		call({}, function(socket) {
			socket.setNoDelay(true);
			for (var i = 0; i < 200; i++)
				socket.write(data.subarray(i, i + 1));
			setTimeout(() => socket.write(data.subarray(200)), 1700);
		}, function(err, response) {
			equal('Split response', [err, response.map(n => n.cn.length)], [null, [300, 1]]);
			next();
		});
	});

	arr.push(function(next) {
		handler = function(socket, index) {
			if (index) {
				socket.write(Buffer.concat([entry({ cn: 'A' }), done(0)]));
				return;
			}
			var data = bind(0);
			socket.write(data.subarray(0, 5));
			setTimeout(() => socket.write(data.subarray(5)), 50);
		};
		LDAP({ ldap: { host: '127.0.0.1', port: PORT }, user: 'a', password: 'b', dn: 'dc=test', type: 'person' }, function(err, response) {
			equal('Split bind', [err, response], [null, [{ cn: 'A' }]]);
			next();
		});
	});

	arr.push(function(next) {
		var pages = [page('page2'), page('page3'), page('')];
		call({}, (socket, index) => socket.write(Buffer.concat([entry({ cn: index + '' }), pages[index - 1]])), function(err, response) {
			equal('Paging', [err, response.map(n => n.cn).join('')], [null, '123']);
			equal('Paging: control', requests.slice(1).map(n => n.includes(PAGING)), [true, true, true]);
			equal('Paging: cookies', [requests[2].includes('page2'), requests[3].includes('page3')], [true, true]);
			next();
		});
	});

	arr.push(function(next) {
		var big = entry({ photo: Buffer.alloc(200000, 1) });
		call({ attributes: { photo: 'buffer' } }, socket => socket.write(Buffer.concat([big, done(0)])), function(err, response) {
			equal('Big entry', [err, response[0].photo.length], [null, 200000]);
			next();
		});
	});

	arr.push(function(next) {
		call({ type: 'profile', login: 'peter.širka' }, socket => socket.write(Buffer.concat([entry({ cn: 'A' }), entry({ cn: 'B' }), done(4)])), function(err, response) {
			equal('Profile', [err, response], [null, { cn: 'A' }]);
			equal('Profile: login in UTF-8', requests[1].includes('peter.širka'), true);
			next();
		});
	});

	arr.push(function(next) {
		call({ type: 'profile', login: 'x' }, socket => socket.write(done(0)), function(err, response) {
			equal('Profile: not found', [err, response], [null, null]);
			next();
		});
	});

	arr.push(function(next) {
		var respond = socket => socket.write(Buffer.concat([entry({ cn: 'A' }), done(0)]));
		call({ dn: undefined }, respond, function(err, response, meta) {
			equal('Without DN', response, { cn: 'A' });
			equal('Options are not changed', [meta.opt.dn, meta.opt.type], [undefined, 'person']);
			call(meta.opt, respond, function(err, response) {
				equal('Without DN: the same options again', response, { cn: 'A' });
				next();
			});
		});
	});

	arr.push(function(next) {
		call({ password: '' }, NOOP, function(err, response) {
			equal('Empty password', [err, response, requests.length], ['LDAP password is empty', [], 0]);
			next();
		});
	});

	arr.push(function(next) {
		requests = [];
		handler = socket => socket.write(Buffer.concat([entry({ cn: 'A' }), done(0)]));
		LDAP({ ldap: { host: '127.0.0.1', port: PORT }, noauth: true, dn: 'dc=test', type: 'group' }).then(function(response) {
			equal('noauth + Promise', [response, requests.length], [[{ cn: 'A' }], 1]);
			next();
		});
	});

	var errors = [
		['Size limit', socket => socket.write(Buffer.concat([entry({ cn: 'A' }), done(4)])), 'LDAP search error 4', 1],
		['Unknown DN', socket => socket.write(done(32)), 'LDAP search error 32', 0],
		['Error with a text', socket => socket.write(done(1, 'Problem')), 'Problem', 0],
		['Closed connection', socket => socket.end(entry({ cn: 'A' })), 'LDAP connection closed', 1],
		['Reset connection', socket => socket.resetAndDestroy(), null, 0],
		['Silent server', NOOP, 'LDAP timeout', 0],
		['Notice of disconnection', socket => socket.write(message(result(0x78, 52, 'Shutdown'))), 'Shutdown', 0],
		['Invalid message', socket => socket.write('HTTP/1.1 400 Bad Request'), 'Invalid LDAP message', 0],
		['Invalid entry', socket => socket.write(message(ber(0x64, [4, 100, 1]))), 'Unexpected end of LDAP message', 0]
	];

	errors.forEach(function(item) {
		arr.push(function(next) {
			call({ timeout: 300 }, item[1], function(err, response, meta) {
				Test.print(item[0], err && (!item[2] || err === item[2]) ? null : ('Unexpected error: ' + err));
				equal(item[0] + ': entries and calls', [response.length, meta.count], [item[3], 1]);
				next();
			});
		});
	});

	arr.push(function(next) {
		handler = socket => socket.write(bind(49));
		LDAP({ ldap: { host: '127.0.0.1', port: PORT }, user: 'a', password: 'b' }, function(err, response) {
			equal('Invalid password', [err, response], ['LDAP bind error 49', null]);
			next();
		});
	});

	arr.push(function(next) {
		LDAP({ ldap: { host: '127.0.0.1', port: PORT + 1 }, user: 'a', password: 'b' }, function(err) {
			Test.print('Refused connection', err ? null : 'Expected error');
			equal('Uncaught errors', uncaught, []);
			server.close();
			next();
		});
	});

	arr.async(next);
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
