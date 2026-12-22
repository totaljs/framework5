/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const FlowStream = require('../../flowstream');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

var received = [];
var errors = [];

const create = name => FlowStream.create(name, (err, type) => errors.push(type + ': ' + err));
const register = (flow, name, make, extend) => new Promise(resolve => flow.register(name, function(instance) {
	instance.inputs = [{ id: '0', name: 'Input' }];
	instance.outputs = [{ id: '0', name: 'Output' }];
	Object.assign(instance, extend);
	instance.make = make;
}, null, resolve, true));

const forward = instance => instance.message = $ => $.send('0');
const sink = instance => instance.message = function($) {
	received.push({ id: $.id, previd: $.previd, vars: $.vars, cache: $.cache === instance.cache, data: $.data, to: $.toid });
	$.destroy();
};

const design = function(connection) {
	return {
		a: { component: 'forward', config: {}, connections: { '0': [Object.assign({ id: 'b', index: '0' }, connection)] }},
		b: { component: 'sink', config: { value: 1 }, connections: {}}
	};
};

Test.push('FlowStream fixes', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));

	(async function() {

		var flow = create('fixes');
		await register(flow, 'forward', forward, { outputs: [{ id: '0', name: 'Output', schema: 'id:Number' }] });
		await register(flow, 'sink', sink);
		await flow.use(design());

		// Properties of the message
		flow.trigger('a__0', { id: 1 });
		await pause(20);
		var msg = received[0];
		check('$.id and $.previd', msg.id && msg.previd && msg.id !== msg.previd, msg);
		check('$.vars', !!msg.vars, msg);

		received = [];
		flow.trigger('b__0', { id: 1 });
		await pause(20);
		check('$.cache is the cache of the instance', received[0].cache, received);
		check('instance.outputschemas', Object.keys(flow.meta.flow.a.outputschemas).join() === '0' && typeof(flow.meta.flow.a.outputschemas['0'].schema.transform) === 'function', Object.keys(flow.meta.flow.a.outputschemas));

		// Disabled connections
		for (var key of ['disabled', 'paused']) {
			received = [];
			await flow.use(design({ [key]: true }));
			var count = flow.meta.flow.a.send('0', { id: 1 });
			flow.trigger('a__0', { id: 1 });
			await pause(20);
			check('Connection: ' + key, !count && !received.length, [count, received]);
		}

		// Cleaning
		var schema = design();
		schema.a.connections['0'].push({ id: 'b', index: '9' });
		await flow.use(schema);
		check('Only the invalid connection is removed', JSON.stringify(flow.meta.flow.a.connections) === '{"0":[{"id":"b","index":"0"}]}', flow.meta.flow.a.connections);

		schema = design();
		schema.c = { component: 'sink', config: {}, connections: {}};
		await flow.use(schema);
		flow.meta.flow.b.cache.value = 1;
		await flow.use(design());
		check('Cache of the removed instance', flow.meta.cache && !flow.meta.cache.c && flow.meta.cache.b.value === 1, flow.meta.cache);
		await register(flow, 'sink', sink);
		check('Cache is kept after the update of the component', flow.meta.flow.b.cache.value === 1, flow.meta.flow.b.cache);

		// Changes of the design
		var configured = 0;
		var instance = flow.meta.flow.b;
		instance.configure = () => configured++;
		schema = design();
		schema.b.config.value = 2;
		schema.b.x = 100;
		schema.c = { component: 'sink', config: {}, connections: {}};
		var changes = await new Promise(resolve => flow.use(schema, (err, changes) => resolve(changes)));
		check('Update of the design', flow.meta.flow.b === instance && instance.x === 100 && instance.config.value === 2 && configured === 1 && changes.updated.join() === 'b' && changes.inserted.join() === 'c' && !changes.removed.length, changes);

		instance.configure = function() {
			throw new Error('Test');
		};
		var thrown = 0;
		flow.on('error', () => thrown++);
		schema = design();
		schema.b.config.value = 3;
		var async = false;
		changes = await new Promise(function(resolve) {
			flow.use(schema, (err, changes) => resolve(async && changes));
			async = true;
		});
		check('Exception in configure()', thrown === 1 && changes && changes.removed.join() === 'c' && !flow.loading, [thrown, changes, flow.loading]);

		// All outputs at once
		var outputs = create('outputs');
		await register(outputs, 'forward', forward, { outputs: [{ id: '0', name: 'A' }, { id: '1', name: 'B' }] });
		await register(outputs, 'sink', sink);
		await outputs.use({ a: { component: 'forward', config: {}, connections: { '0': [{ id: 'b', index: '0', disabled: true }, { id: 'b', index: '0' }], '1': [{ id: 'c', index: '0' }] }}, b: { component: 'sink', config: {}, connections: {}}, c: { component: 'sink', config: {}, connections: {}}});
		received = [];
		var data = { id: 1 };
		outputs.meta.flow.a.send(null, data);
		await pause(20);
		check('Each output obtains own data', received.length === 2 && received[0].data === data && received[1].data !== data && received[1].data.id === 1, received);

		// Loading
		var loading = create('loading');
		var component = '<script total>exports.id = "test"; exports.inputs = []; exports.make = function() {};</script>';
		loading.loading = 1;
		var promise = new Promise(resolve => loading.rewrite({ components: { test: component }, design: { t: { component: 'test', config: {}, connections: {}}} }, err => resolve({ err: err })));
		setTimeout(() => loading.loading = 0, 50);
		var response = await Promise.race([promise, pause(2000)]);
		check('rewrite() during loading', response && !response.err && !!loading.meta.flow.t, response);

		var err = await new Promise(resolve => loading.rewrite({ components: { test: component, bad: '' }, design: {}}, resolve));
		check('rewrite(): invalid component', err && err.toString().indexOf('bad') !== -1, err);

		err = await new Promise(resolve => loading.load({ components: { bad: '' }, design: {}}, resolve));
		check('load(): invalid component', err && err.toString().indexOf('bad') !== -1, err);

		err = await new Promise(resolve => loading.load({ components: { test: component }, design: {}}, resolve));
		check('load(): valid component', !err, err);

		next();

	})().catch(function(e) {
		check('Unexpected exception', false, e.stack);
	});
});

setTimeout(() => Test.run(() => process.exit(0)), 300);
