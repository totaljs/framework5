/* eslint-disable */

// FlowStream: cloning of data between components
// - the data of a message is given to the first receiver without cloning, each next receiver obtains a copy
// - new data ("$.send(output, data)") is always cloned
// - "$.send(output, data, true)" always clones, "$.send(output, data, false)" never clones
// - "cloning: false" in the schema disables cloning

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Assert = require('assert');
const PORT = 8519;

CONF.$imprint = false;

// name: [mode of the sender, count of receivers on "output", count of receivers on "output2"]
const CASES = { single: ['send', 1, 0], fan: ['send', 2, 0], twice: ['twice', 1, 1], all: ['all', 1, 1], newdata: ['newdata', 1, 0], force: ['force', 1, 0], never: ['never', 2, 0], mixed: ['mixed', 1, 1], mixed2: ['mixed2', 1, 1] };

function schema(id, cloning) {

	var meta = { id: id, name: id, worker: false, asfiles: false, cloning: cloning, components: {}, design: {}, variables: {} };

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

	// Remembers the received data and sends the message according to the mode
	meta.components.sender = `<script total>
exports.id = 'sender';
exports.name = 'Sender';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.outputs = [{ id: 'output', name: 'Output' }, { id: 'output2', name: 'Output 2' }];
exports.config = { mode: '' };
exports.make = function(instance, config) {
	instance.message = function($) {
		var out = global.FLOWCLONING[instance.main.id];
		out[instance.id] = $.data;
		switch (config.mode) {
			case 'send':
				$.send('output');
				break;
			case 'twice':
				$.send('output');
				$.send('output2');
				break;
			case 'all':
				$.send();
				break;
			case 'newdata':
				out.newdata = { value: 2, nested: { list: [1, 2, 3] } };
				$.send('output', out.newdata);
				break;
			case 'force':
				$.send('output', undefined, true);
				break;
			case 'never':
				$.send('output', undefined, false);
				break;
			case 'mixed':
				$.send('output');
				instance.send('output2', $);
				break;
			case 'mixed2':
				instance.send('output', $);
				$.send('output2');
				break;
		}
	};
};
</script>`;

	meta.components.receiver = `<script total>
exports.id = 'receiver';
exports.name = 'Receiver';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.make = function(instance) {
	instance.message = function($) {
		var out = global.FLOWCLONING[instance.main.id];
		out[instance.id] = $.data;
		out.received++;
		$.destroy();
	};
};
</script>`;

	meta.design.source = { id: 'source', component: 'source', connections: { output: [] } };

	for (let key in CASES) {
		let item = CASES[key];
		let connections = { output: [], output2: [] };
		for (let i = 0; i < item[1]; i++) {
			meta.design[key + '_a' + i] = { id: key + '_a' + i, component: 'receiver', connections: {} };
			connections.output.push({ id: key + '_a' + i, index: 'input' });
		}
		for (let i = 0; i < item[2]; i++) {
			meta.design[key + '_b' + i] = { id: key + '_b' + i, component: 'receiver', connections: {} };
			connections.output2.push({ id: key + '_b' + i, index: 'input' });
		}
		meta.design[key] = { id: key, component: 'sender', config: { mode: item[0] }, connections: connections };
		meta.design.source.connections.output.push({ id: key, index: 'input' });
	}

	return meta;
}

// Runs the flow and returns the data which the instances received
function run(id, cloning) {
	return new Promise(function(resolve) {

		var out = global.FLOWCLONING[id] = { received: 0 };
		var expected = 0;

		for (let key in CASES)
			expected += CASES[key][1] + CASES[key][2];

		Flow.load(schema(id, cloning), function(err, instance) {

			if (err) {
				out.error = err + '';
				resolve(out);
				return;
			}

			var attempts = 0;

			setTimeout(() => instance.trigger('source', { value: 1, nested: { list: [1, 2, 3] } }), 300);

			var interval = setInterval(function() {
				if (out.received < expected && attempts++ < 50)
					return;
				clearInterval(interval);
				out.expected = expected;
				try {
					instance.destroy();
				} catch (e) {}
				// The last messages must be finished
				setTimeout(resolve, 100, out);
			}, 50);
		});
	});
}

function check(fn) {
	try {
		fn();
		return null;
	} catch (e) {
		return e.message.split('\n')[0];
	}
}

// The same content and a different reference (with nested objects)
function copy(a, b, name) {
	Assert.ok(a && b && a !== b, name + ': the same reference');
	Assert.ok(a.nested !== b.nested && a.nested.list !== b.nested.list, name + ': the same nested reference');
	Assert.deepStrictEqual(a, b, name + ': a different content');
}

global.FLOWCLONING = {};

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('FlowStream cloning', async function(next) {

		var out = await run('testcloning', true);

		Test.print('All messages were delivered', out.received === out.expected && !out.error ? null : 'received: ' + out.received + ', expected: ' + out.expected + ' ' + (out.error || ''));

		Test.print('One receiver obtains the data without cloning', check(function() {
			Assert.ok(out.single && out.single_a0 === out.single, 'a copy');
		}));

		Test.print('More receivers on one output: only the first without cloning', check(function() {
			Assert.ok(out.fan_a0 === out.fan, 'the first receiver obtained a copy');
			copy(out.fan_a1, out.fan, 'the second receiver');
		}));

		Test.print('The second $.send() of the same message clones data', check(function() {
			Assert.ok(out.twice_a0 === out.twice, 'the first receiver obtained a copy');
			copy(out.twice_b0, out.twice, 'the second receiver');
		}));

		Test.print('$.send() to all outputs: only the first without cloning', check(function() {
			var same = (out.all_a0 === out.all ? 1 : 0) + (out.all_b0 === out.all ? 1 : 0);
			Assert.ok(same === 1, 'receivers with the same reference: ' + same);
			copy(out.all_a0 === out.all ? out.all_b0 : out.all_a0, out.all, 'the second receiver');
		}));

		Test.print('New data is always cloned', check(function() {
			copy(out.newdata_a0, out.newdata, 'the receiver');
		}));

		Test.print('$.send(output, data, true) always clones', check(function() {
			copy(out.force_a0, out.force, 'the receiver');
		}));

		Test.print('$.send(output, data, false) never clones', check(function() {
			Assert.ok(out.never_a0 === out.never && out.never_a1 === out.never, 'a copy');
		}));

		Test.print('$.send() and instance.send(output, message) together', check(function() {
			Assert.ok(out.mixed_a0 === out.mixed, 'the first receiver obtained a copy');
			copy(out.mixed_b0, out.mixed, 'the second receiver');
			Assert.ok(out.mixed2_a0 === out.mixed2, 'the first receiver obtained a copy (2)');
			copy(out.mixed2_b0, out.mixed2, 'the second receiver (2)');
		}));

		Test.print('Senders are isolated from each other', check(function() {
			var keys = Object.keys(CASES);
			for (let i = 0; i < keys.length; i++) {
				for (let j = i + 1; j < keys.length; j++)
					Assert.ok(out[keys[i]] !== out[keys[j]], keys[i] + ' and ' + keys[j] + ' share data');
			}
		}));

		// Without cloning
		out = await run('testcloningoff', false);

		Test.print('Cloning disabled in the schema', check(function() {
			Assert.ok(out.received === out.expected, 'received: ' + out.received);
			Assert.ok(out.fan_a0 === out.fan && out.fan_a1 === out.fan && out.twice_b0 === out.twice && out.newdata_a0 === out.newdata, 'a copy');
			copy(out.force_a0, out.force, 'forced cloning');
		}));

		next();
	});

	Test.run();
});
