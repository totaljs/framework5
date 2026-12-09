/* eslint-disable */

// A helper for tests of FlowStream (it's used with the sources and with the bundle of the framework)
// It runs a simple FlowStream: "source" --> "sink", the "sink" writes the message to a file
// The framework must be loaded before calling of "run()"

const Fs = require('fs');
const Os = require('os');
const Path = require('path');

const MODES = [false, 'worker', 'fork'];

function schema(id, worker, dir, file) {

	var meta = { id: id, name: 'Test ' + id, worker: worker, directory: dir, asfiles: false, components: {}, design: {}, variables: { suffix: '!' } };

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

	meta.components.sink = `<script total>
exports.id = 'sink';
exports.name = 'Sink';
exports.inputs = [{ id: 'input', name: 'Input' }];
exports.config = { file: '' };
exports.make = function(instance, config) {
	instance.message = function($) {
		var output = {};
		output.value = $.data.value;
		output.variable = instance.main.variables.suffix;
		// Framework's prototypes and Tangular inside the FlowStream
		output.uid = 'abc'.encrypt_uid('key').decrypt_uid('key');
		output.tangular = Tangular.render('[{{ value }}]', { value: "{ id: 'a' }" });
		require('fs').appendFileSync(config.file, JSON.stringify(output) + '\\n');
		$.destroy();
	};
};
</script>`;

	meta.design.source = { id: 'source', component: 'source', connections: { output: [{ id: 'sink', index: 'input' }] } };
	meta.design.sink = { id: 'sink', component: 'sink', config: { file: file }, connections: {} };
	return meta;
}

// Runs the FlowStream in the mode and returns the message written by the "sink" or { error }
function runmode(dir, mode, callback) {

	var name = mode || 'thread';
	var file = Path.join(dir, name + '.txt');
	var instance = null;
	var done = false;
	var interval = null;

	var finish = function(response) {

		if (done)
			return;

		done = true;
		clearTimeout(timeout);
		clearInterval(interval);

		try {
			instance && instance.destroy();
		} catch (e) {
			response = { error: 'destroy: ' + e };
		}

		callback(response);
	};

	var timeout = setTimeout(() => finish({ error: 'timeout' }), 8000);

	Flow.load(schema('test' + name, mode, dir, file), function(err, response) {

		if (err) {
			finish({ error: err + '' });
			return;
		}

		instance = response;
		instance.onerror = err => finish({ error: err + '' });

		// A worker needs a moment for making of instances
		setTimeout(() => instance.trigger('source', { value: 42 }), 300);

		interval = setInterval(function() {
			Fs.readFile(file, 'utf8', function(err, response) {
				if (response && response.indexOf('\n') !== -1) {
					try {
						finish(JSON.parse(response.trim()));
					} catch (e) {
						finish({ error: e + '' });
					}
				}
			});
		}, 100);
	});
}

// callback(output), output: { thread: {}, worker: {}, fork: {} }
exports.run = function(callback) {

	var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5flowstream'));
	var output = {};

	MODES.wait(function(mode, next) {
		runmode(dir, mode, function(response) {
			output[mode || 'thread'] = response;
			next();
		});
	}, function() {
		// Workers are terminated a second after destroying
		setTimeout(function() {
			try {
				Fs.rmSync(dir, { recursive: true, force: true });
			} catch (e) {}
			callback(output);
		}, 1500);
	});
};

// Returns null or a description of the problem
exports.check = function(response) {
	if (!response)
		return 'No response';
	if (response.error)
		return response.error;
	return response.value === 42 && response.variable === '!' && response.uid === 'abc' && response.tangular === '[{ id: \'a\' }]' ? null : JSON.stringify(response);
};
