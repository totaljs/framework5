/* eslint-disable */

// A FlowStream in a fork must end with its main process
// The fork ended only by the "ping" timeout, which is started by the first "ping" (sent every 5 seconds),
// so a fork of a main process which ended earlier stayed alive without a parent

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Child = require('child_process');
const Os = require('os');
const Path = require('path');
const Fs = require('fs');

const INDEX = Path.join(__dirname, '../../index.js');
const PORT = 8520;

function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch (e) {
		return false;
	}
}

// Runs a main process with a FlowStream in a fork, kills the main process and returns the state of the fork
function run(signal, callback) {

	var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5floworphan'));
	var code = `require(${JSON.stringify(INDEX)});
CONF.$imprint = false;
var meta = { id: 'testorphan', name: 'Test orphan', worker: 'fork', asfiles: false, components: {}, design: {}, variables: {}, directory: ${JSON.stringify(dir)} };
meta.components.sink = "<script total>\\nexports.id = 'sink';\\nexports.name = 'Sink';\\nexports.inputs = [{ id: 'input', name: 'Input' }];\\nexports.make = function(instance) {\\n\\tinstance.message = function($) {\\n\\t\\t$.destroy();\\n\\t};\\n};\\n</script>";
meta.design.sink = { id: 'sink', component: 'sink', connections: {} };
ON('ready', function() {
	Flow.load(meta, function(err, instance) {
		// The fork answers, so it is initialized
		instance.exec({ id: 'sink', data: {} }, () => console.log('FORK=' + instance.flow.pid));
	});
});
F.run({ port: ${PORT}, release: true, watcher: false });`;

	var main = Child.spawn(process.execPath, ['-e', code], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
	var output = '';
	var done = false;

	var finish = function(response) {
		if (done)
			return;
		done = true;
		clearTimeout(timeout);
		try {
			main.kill('SIGKILL');
		} catch (e) {}
		response.pid && alive(response.pid) && process.kill(response.pid, 'SIGKILL');
		setTimeout(function() {
			try {
				Fs.rmSync(dir, { recursive: true, force: true });
			} catch (e) {}
			callback(response);
		}, 200);
	};

	var timeout = setTimeout(() => finish({ error: 'timeout: ' + output.substring(0, 300) }), 15000);

	main.stderr.on('data', chunk => output += chunk);
	main.stdout.on('data', function(chunk) {

		output += chunk;

		var match = output.match(/FORK=(\d+)/);
		if (!match || done)
			return;

		var pid = +match[1];
		var before = alive(pid);

		main.kill(signal);

		// The main process lived shorter than the interval of "ping"
		setTimeout(() => finish({ pid: pid, before: before, after: alive(pid) }), 3000);
	});
}

Test.push('FlowStream in a fork', function(next) {
	run('SIGKILL', function(response) {
		Test.print('The fork ends with the killed main process', response.before === true && response.after === false ? null : JSON.stringify(response));
		run('SIGTERM', function(response) {
			Test.print('The fork ends with the terminated main process', response.before === true && response.after === false ? null : JSON.stringify(response));
			next();
		});
	});
});

Test.run();
