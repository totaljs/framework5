/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// The module "flow-flowstream.js": the main thread, a worker thread, a fork, the designer and TMS

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const PORT = 8539;

CONF.$imprint = false;
console.error = NOOP; // Flow prints errors of components

const directory = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5flowmodule'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const promise = (fn, timeout) => Promise.race([new Promise(fn), pause(timeout || 3000).then(() => 'timeout')]);
const component = (id, body) => `<script total>
exports.id = '${id}';
exports.name = '${id}';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.outputs = [{ id: 'output', name: 'Output' }];
exports.make = function(instance, config) {
	${body}
};
</script>`;

const components = {
	echo: component('echo', 'instance.message = $ => { instance.received = $.data; $.destroy(); }; instance.trigger = data => instance.triggered = data; instance.vary = type => instance.varied = type; instance.call = (data, next) => next({ varied: instance.varied, triggered: instance.triggered });'),
	hang: component('hang', 'instance.message = NOOP;'),
	fail: component('fail', 'instance.message = function() { throw new Error("Test"); };'),
	input: component('input', 'instance.message_input = $ => $.destroy();'),
	http: component('http', 'instance.httproute("GET /flowmodule/", (opt, next) => next({ type: "json", body: { value: 1 }}));')
};

const design = function() {
	var output = {};
	for (var key in components)
		output[key] = { component: key, config: {}, connections: {}};
	return output;
};

const load = (id, worker, schema) => new Promise((resolve, reject) => Flow.load({ id: id, name: id, worker: worker, directory: directory, asfiles: false, components: CLONE(components), design: schema || design(), variables: { a: 1 }, origin: 'http://localhost' }, (err, instance) => err ? reject(err) : resolve(instance)));

ROUTE('SOCKET /designer/', $ => Flow.module.socket('designer', $));

ROUTE('SOCKET /tms/', function($) {
	var schema = { type: 'object', properties: { value: { type: 'number' }}};
	$.on('open', client => client.send({ type: 'meta', name: 'TMS', publish: [{ id: 'pub', schema: schema }], subscribe: [], call: [{ id: 'slow', schema: schema }] }));
	$.on('message', (client, msg) => msg.type === 'subscribers' && $.send({ type: 'publish', id: 'pub', data: { value: 5 }}));
});

F.http({ load: 'none', port: PORT, ip: '127.0.0.1' });

Test.push('FlowStream module', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));

	(async function() {

		await pause(300);

		for (var mode of [false, 'worker', 'fork']) {

			var name = mode || 'main';
			var id = 'module' + name;
			var flow = await load(id, mode);
			var errors = [];
			var res;

			await pause(250);
			flow.onerror = (err, source, id, componentid) => errors.push([err + '', source, id, componentid].join('|'));

			res = await promise(resolve => flow.send('none', 1, resolve));
			check(name + ': send() to a missing instance', res === 404, res);

			res = await promise(resolve => flow.send('input/input', 1, err => resolve(err || 'ok')));
			check(name + ': send() to a specific input', res === 'ok', res);

			res = await promise(resolve => flow.exec({ id: 'echo', data: 1 }, (err, response) => resolve(err || response)));
			check(name + ': exec()', res && res.data === 1, res);

			res = await promise(resolve => flow.exec({ id: 'fail', data: 1 }, (err, response) => resolve(err)));
			check(name + ': exec() with an exception', res === 'Error: Test', res);

			res = await promise(resolve => flow.send('fail', 1, (err, response) => resolve(err)));
			check(name + ': send() with an exception', res === 'Error: Test', res);

			await pause(50);
			check(name + ': onerror', errors.length === 2 && errors[0].indexOf('instance_message|fail|fail') !== -1, errors);

			res = await promise(resolve => Flow.module.exec(id, { id: 'echo', data: 2, callback: (err, response) => resolve(err || response) }));
			check(name + ': module.exec()', res && res.data === 2, res);

			flow.variables({ a: 2 });
			mode && Flow.module.trigger(id, 'echo', 5);
			await pause(50);

			// The answer has a different form in the main thread and in the worker
			res = await promise(resolve => Flow.module.eval(id, { TYPE: 'call', id: 'echo', callbackid: 1, callback: (a, b) => resolve(b || a) }));
			check(name + ': module.eval() and vary()', res && res.data && res.data.varied === 'variables' && (!mode || res.data.triggered === 5), res);

			res = await promise(resolve => flow.eval({ TYPE: 'component_remove', id: 'input', callbackid: 1 }, (a, b) => resolve(b || a)));
			check(name + ': component_remove', res && res.TYPE === 'flow/component_remove' && !res.error, res);

			if (mode) {

				var log = console.log;
				console.log = NOOP;
				var pending = promise(resolve => flow.exec({ id: 'hang', data: 1 }, resolve));
				var http = promise(resolve => flow.httprequest({ route: 'hang' }, resolve));
				await http;
				flow.restart();
				res = await pending;
				check(name + ': exec() during a restart', res === 503, res);
				res = await promise(resolve => flow.exec({ id: 'echo', data: 1 }, resolve));
				check(name + ': exec() without a worker', res === 503, res);
				await pause(1800);
				res = await promise(resolve => Flow.instances[id].exec({ id: 'echo', data: 3 }, (err, response) => resolve(err || response)));
				console.log = log;
				check(name + ': exec() after a restart', res && res.data === 3, res);

			} else {

				var stats = [];
				Flow.on('stats', (id, data) => stats.push(id));
				Flow.on(id, data => stats.push('id'));
				for (var i = 0; i < 3; i++)
					flow.flow.onstats(flow.flow.stats);
				check(name + ': event stats', stats.join() === id + ',id', stats);

				var keys = Object.keys(flow.flow.httproutes).join();
				await promise(resolve => flow.flow.use({ echo: { component: 'echo', config: {}, connections: {}}}, resolve));
				check(name + ': HTTP routes', keys === 'GET /flowmodule/' && !Object.keys(flow.flow.httproutes).length, [keys, flow.flow.httproutes]);
			}

			Flow.remove(id);
		}

		// Designer
		var designer = await load('designer', false, { echo: { component: 'echo', config: {}, connections: {}}});
		var instance = designer.flow.meta.flow.echo;
		var messages = [];
		var client = WEBSOCKETCLIENT();
		client.on('message', msg => messages.push(msg));
		await promise(function(resolve) {
			client.on('open', resolve);
			client.connect('ws://127.0.0.1:' + PORT + '/designer/');
		});
		await pause(200);

		messages = [];
		instance.throw('Test');
		await pause(50);
		check('Designer: one message for one error', messages.length === 1 && messages[0].TYPE === 'flow/error' && messages[0].id === 'echo' && messages[0].error === 'Test', messages);

		messages = [];
		var events = 0;
		designer.flow.on('status', () => events++);
		for (var i = 0; i < 1000; i++)
			instance.status(i);
		await pause(250);
		check('Designer: status', messages.length === 2 && messages[0].data === 0 && messages[1].data === 999 && events === 1000, [messages, events]);

		var dashboard;
		designer.flow.on('dashboard', (instance, data) => dashboard = data);
		instance.dashboard({ value: 1 });
		check('Event dashboard', dashboard && dashboard.value === 1, dashboard);

		instance.activity('key', 'Activity', 50);
		await pause(50);
		messages = [];
		await promise(resolve => designer.eval({ TYPE: 'component_save', id: 'echo', data: components.echo + '\n', callbackid: 1 }, resolve));
		await pause(100);
		check('Designer: activities after the change of the component', messages.some(n => n.TYPE === 'flow/activities' && !n.data.echo), messages);
		client.close();

		// TMS
		var tms = await load('tms', false, {});
		var responses = [];
		tms.eval({ TYPE: 'source_save', data: { id: 'source', name: 'Source', url: 'http://127.0.0.1:' + PORT + '/tms/' }, callbackid: 1 }, msg => responses.push(msg.error || 'ok'));
		await pause(1000);
		check('TMS: one answer for saving', responses.join() === 'ok', responses);

		F.flowmoduletest = [];
		await promise(resolve => tms.eval({ TYPE: 'component_save', id: 'sink', data: component('sink', 'instance.message = $ => { F.flowmoduletest.push($.data); $.destroy(); };'), callbackid: 1 }, resolve));
		await promise(resolve => tms.flow.use({ call: { component: 'calsourceXslow', config: { timeout: 100 }, connections: { error: [{ id: 'sink', index: 'input' }] }}, sink: { component: 'sink', config: {}, connections: {}}}, resolve));
		tms.exec({ id: 'call', data: {}}, NOOP);
		await pause(300);
		check('TMS: timeout of the call', F.flowmoduletest.length === 1 && JSON.stringify(F.flowmoduletest[0]).indexOf('408') !== -1, F.flowmoduletest);

		// A new publisher must be found after the previous messages
		F.flowmoduletest = [];
		await promise(resolve => tms.flow.use({ sink: { component: 'sink', config: {}, connections: {}}, pub: { component: 'pubsourceXpub', config: {}, connections: { publish: [{ id: 'sink', index: 'input' }] }}}, resolve));
		await pause(400);
		check('TMS: publish', F.flowmoduletest.length === 1 && F.flowmoduletest[0].value === 5, F.flowmoduletest);

		// Saving
		var saved = 0;
		designer.onsave = () => saved++;
		instance = designer.flow.meta.flow.echo;
		var timer = setInterval(() => instance.save(false), 300);
		await pause(6000);
		clearInterval(timer);
		check('instance.save(): often changes', saved === 1, saved);

		for (var key in Flow.instances)
			Flow.remove(key);

		await pause(1200);
		Fs.rmSync(directory, { recursive: true, force: true });
		next();

	})().catch(function(e) {
		check('Unexpected exception', false, e.stack);
	});
});

Test.run(() => process.exit(0));
