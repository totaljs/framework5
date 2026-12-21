/* eslint-disable */

// FlowStream messages: events and statistics
// - $.emit(name, a, b, c, d, e, f, g): the argument "e" was replaced with an internal object of the listener
// - instance.send(output, message): the events "next", "something" and "message" of the forwarded message were never emitted
// - instance.send(output, message) and flow.trigger(path, message): "stats.duration" was NaN and the new message was without "ts"

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8518;

CONF.$imprint = false;

function schema() {

	var meta = { id: 'testevents', name: 'Test events', worker: false, asfiles: false, components: {}, design: {}, variables: {} };

	meta.components.source = `<script total>
exports.id = 'source';
exports.name = 'Source';
exports.outputs = [{ id: 'output', name: 'Output' }];
exports.make = function(instance) {
	instance.trigger = function(data) {
		instance.send('output', data);
	};
};
</script>`;

	// Registers events and sends the message with "$.send()"
	meta.components.first = `<script total>
exports.id = 'first';
exports.name = 'First';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.outputs = [{ id: 'output', name: 'Output' }];
exports.make = function(instance) {
	instance.message = function($) {
		var out = global.FLOWEVENTS;
		$.on('next', () => out.next++);
		$.on('something', () => out.something++);
		$.on('message', () => out.message++);
		$.on('custom', function(a, b, c, d, e, f, g) {
			out.custom = [a, b, c, d, e, f, g];
		});
		$.emit('custom', 1, 2, 3, 4, 5, 6, 7);
		out.sent = { next: out.next, something: out.something, message: out.message };
		$.send('output');
	};
};
</script>`;

	// Forwards the message through the instance
	meta.components.forward = `<script total>
exports.id = 'forward';
exports.name = 'Forward';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.outputs = [{ id: 'output', name: 'Output' }];
exports.make = function(instance) {
	instance.message = function($) {
		var out = global.FLOWEVENTS;
		$.on('custom2', function(a, b, c, d, e, f, g) {
			out.custom2 = [a, b, c, d, e, f, g];
		});
		setTimeout(function() {
			out.before = { next: out.next, something: out.something, message: out.message };
			instance.send('output', $);
			out.after = { next: out.next, something: out.something, message: out.message };
			out.duration = instance.stats.duration;
		}, 30);
	};
};
</script>`;

	meta.components.sink = `<script total>
exports.id = 'sink';
exports.name = 'Sink';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.make = function(instance) {
	instance.message = function($) {
		var out = global.FLOWEVENTS;
		out.sinkts = $.ts;
		// Listeners of previous messages: "emit2()"
		$.emit2('custom2', 1, 2, 3, 4, 5, 6, 7);
		setTimeout(function() {
			$.destroy();
			out.sinkduration = instance.stats.duration;
			out.done = true;
		}, 20);
	};
};
</script>`;

	meta.design.source = { id: 'source', component: 'source', connections: { output: [{ id: 'first', index: 'input' }] } };
	meta.design.first = { id: 'first', component: 'first', connections: { output: [{ id: 'forward', index: 'input' }] } };
	meta.design.forward = { id: 'forward', component: 'forward', connections: { output: [{ id: 'sink', index: 'input' }] } };
	meta.design.sink = { id: 'sink', component: 'sink', connections: {} };
	return meta;
}

global.FLOWEVENTS = { next: 0, something: 0, message: 0 };

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('FlowStream events', function(next) {

		Flow.load(schema(), function(err, instance) {

			if (err) {
				Test.print('FlowStream events', err + '');
				next();
				return;
			}

			var out = global.FLOWEVENTS;
			var attempts = 0;
			var args = [1, 2, 3, 4, 5, 6, 7];

			setTimeout(() => instance.trigger('source', { value: 1 }), 300);

			var interval = setInterval(function() {

				if (!out.done && attempts++ < 50)
					return;

				clearInterval(interval);

				var info = JSON.stringify(out);
				var before = out.before || {};
				var after = out.after || {};

				Test.print('The flow delivered the message', out.done ? null : info);
				Test.print('$.emit() keeps all arguments', JSON.stringify(out.custom) === JSON.stringify(args) ? null : info);
				Test.print('$.emit2() keeps all arguments', JSON.stringify(out.custom2) === JSON.stringify(args) ? null : info);
				Test.print('instance.send(output, message) emits "next", "something" and "message"', after.next === before.next + 1 && after.something === before.something + 1 && after.message === before.message + 1 ? null : info);
				Test.print('Duration of the forwarding instance', typeof(out.duration) === 'number' && out.duration >= 20 && out.duration < 2000 ? null : info);
				Test.print('A forwarded message has the time of creation', typeof(out.sinkts) === 'number' && out.sinkts > 0 ? null : info);
				Test.print('Duration of the last instance', typeof(out.sinkduration) === 'number' && out.sinkduration >= 10 && out.sinkduration < 2000 ? null : info);

				try {
					instance.destroy();
				} catch (e) {}

				next();

			}, 100);
		});
	});

	Test.run();
});
