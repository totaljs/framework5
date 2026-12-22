/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// TMS: publishing, subscribing, calls and lost connections

const PORT = 8540;
const URL = 'http://127.0.0.1:' + PORT;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const promise = (fn, timeout) => Promise.race([new Promise(fn), pause(timeout || 2000).then(() => 'timeout')]);

CONF.$imprint = false;
CONF.$tms = true;
CONF.secret_tms = 'token';
console.error = NOOP; // expected errors

const errors = [];
process.on('uncaughtException', err => errors.push(err.message));

var sockets = [];

ROUTE('SOCKET /autodestroy/', function($) {
	sockets.push($);
	$.autodestroy(() => $.cleaned = true);
	$.on('message', function(client, msg) {
		if (msg.error)
			throw new Error('Test');
		client.send(msg);
	});
});

F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

Test.push('TMS messages', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));
	var tms = F.TTMS.cache;

	var connect = token => promise(function(resolve) {
		var client = TMSCLIENT(URL + '/$tms/', token || 'token');
		client.on('error', NOOP);
		client.on('ready', () => resolve(client));
	});

	var call = (client, name, data, timeout) => promise(resolve => client.call(name, data, (err, response) => resolve(err ? { error: err.output ? err.output()[0].error : (err + '') } : response), timeout));

	(async function() {

		await pause(300);
		F.emit('$tms');
		await pause(300); // sorting of routes

		var received = [];
		var context;

		NEWPUBLISH('pub', 'value:Number');
		NEWSUBSCRIBE('sub', 'value:Number', (data, client) => received.push(data));
		NEWSUBSCRIBE('raw', { type: 'object', properties: { value: { type: 'number' }}}, data => received.push(data));
		NEWCALL('ok', 'value:Number', (data, next, client) => { context = client; next(null, data); next(null, { value: 0 }); });
		NEWCALL('required', '*value:Number', (data, next) => next(null, data));
		NEWCALL('error', 'value:Number', (data, next) => next('Problem'));
		NEWCALL('exception', 'value:Number', () => { throw new Error('Exception'); });
		NEWCALL('hang', 'value:Number', NOOP);

		var a = await connect();
		var b = await connect();
		var res;

		// Subscribing
		a.publish('sub', { value: 5, unknown: 1 });
		a.publish('raw', { value: 6 });
		await pause(100);
		check('SUBSCRIBE() receives data', JSON.stringify(received) === '[{"value":5},{"value":6}]', received);

		// Identifiers from clients
		received = [];
		for (var id of ['constructor', '__proto__', 'toString']) {
			a.send({ type: 'subscribe', id: id, data: {}});
			a.send({ type: 'subscribers', subscribers: [id] });
		}
		a.publish('sub', { value: 7 });
		await pause(100);
		check('Invalid identifiers', !errors.length && received.length === 1, [errors, received]);
		check('Invalid identifiers aren\'t subscribed', !F.TTMS.subscribed('constructor') && !F.TTMS.subscribed('pub'));
		res = await call(a, 'constructor', {});
		check('call: invalid identifier', res.error && res !== 'timeout', res);

		// Calls
		res = await call(a, 'ok', { value: 1 });
		check('call', res.value === 1 && context && context.tmsready, res);
		res = await call(a, 'required', {});
		check('call: invalid data', res.error && res.error.indexOf('value') !== -1, res);
		res = await call(a, 'error', {});
		check('call: error', res.error === 'Problem', res);
		res = await call(a, 'exception', {});
		check('call: exception', res.error === 'Error: Exception', res);
		res = await call(a, 'missing', {});
		check('call: missing', res.error && res.error !== 'timeout', res);
		res = await call(a, 'hang', {}, 200);
		check('call: timeout', res.error === '408: Timeout', res);

		var count = 0;
		a.call('ok', { value: 1 }, function() {
			count++;
			throw new Error('Callback');
		}, 200);
		await pause(400);
		check('call: an exception in the callback', count === 1 && errors.join() === 'Callback', [count, errors]);
		errors.length = 0;

		// Publishing
		var datab = [];
		var serialized = 0;
		var value = { toJSON: () => { serialized++; return { value: 1 }; }};
		PUBLISH('pub', value);
		check('PUBLISH() without subscribers', serialized === 0, serialized);
		b.subscribe('pub', data => datab.push(data.value));
		await pause(150);
		PUBLISH('pub', value);
		await pause(50);
		check('PUBLISH() with a subscriber', serialized === 1 && datab.join() === '1', [serialized, datab]);

		NEWACTION('tmsaction', { input: 'value:Number', publish: true, action: function($, model) { $.publish({ value: model.value, secret: 1 }); $.success(); }});
		var c = await connect();
		var datac = [];
		c.subscribe('tmsaction', data => datac.push(JSON.stringify(data)));
		await pause(700);
		await promise(resolve => ACTION('tmsaction', { value: 8 }).callback(resolve));
		await pause(50);
		check('$.publish()', datac.join() === '{"value":8}', datac);

		// Meta data
		NEWPUBLISH('new', 'value:Number');
		var d = await connect();
		check('New clients receive actual meta data', d.meta.publish.some(n => n.id === 'new') && d.meta.name === CONF.name, d.meta);
		await pause(700);
		check('Connected clients receive changes', a.meta.publish.some(n => n.id === 'new'), a.meta);

		var meta = false;
		var hacker = TMSCLIENT(URL + '/$tms/', 'invalid');
		hacker.on('error', NOOP);
		hacker.on('meta', () => meta = true);
		await pause(50);
		NEWPUBLISH('new2', 'value:Number');
		await pause(700);
		hacker.destroy();
		check('Invalid token', !meta);

		// The server closes all clients
		var pending = call(a, 'hang', {}, 5000);
		var ts = Date.now();
		tms.socket.close(1000);
		res = await pending;
		check('call: lost connection', res.error === 'TMS is offline' && Date.now() - ts < 1900, res);

		await pause(4500);
		check('Counter of connections', tms.socket.online === Object.keys(tms.socket.connections).length && tms.socket.online === 4, tms.socket.online);
		datab = [];
		PUBLISH('pub', { value: 9 });
		await pause(50);
		check('PUBLISH() after reconnecting', datab.join() === '9', datab);

		var closed = 0;
		a.on('close', () => closed++);
		b.on('close', () => closed++);
		c.destroy();
		c.close();
		d.destroy();
		d.close();

		// WebSocket: autodestroy and errors in handlers
		var messages = [];
		var ws = WEBSOCKETCLIENT();
		ws.on('message', msg => messages.push(msg.id));
		await promise(function(resolve) {
			ws.on('open', resolve);
			ws.connect(URL.replace('http', 'ws') + '/autodestroy/');
		});
		errors.length = 0;
		for (var compressed of [false, true]) {
			var text = compressed ? 'x'.repeat(20000) : '';
			ws.send({ error: 1, text: text });
			ws.send({ id: 1, text: text });
			ws.send({ id: 2, text: text });
		}
		await pause(200);
		check('WebSocket: messages after an error in the handler', messages.join() === '1,2,1,2' && errors.join() === 'Test,Test', [messages, errors]);
		ws.close();

		await pause(6500);
		check('WebSocket: autodestroy', sockets[0].cleaned === true && !F.connections['/autodestroy/']);
		check('Other clients are still connected', closed === 0 && tms.socket && a.ready && b.ready, closed);
		a.close();
		b.close();
		next();

	})().catch(function(e) {
		check('Unexpected exception', false, e.stack);
	});
});

Test.run(() => process.exit(0));
