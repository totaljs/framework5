/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8498;
const Fs = require('fs');
const Path = require('path');
const Os = require('os');
const Child = require('child_process');

const INDEX = Path.join(__dirname, '../../index');
const DIR = Path.join(Os.tmpdir(), 'total5-config-local-' + process.pid);

// The app loads the configuration and sends chosen values to the parent process
const SCRIPT = `
require(${JSON.stringify(INDEX)});
ON('ready', function() {
	process.send({ a: CONF.test_a, b: CONF.test_b, c: CONF.test_c });
	setTimeout(() => process.exit(0), 100);
});
F.run({ port: ${PORT + 1}, release: true, watcher: false });
`;

function run(name, config, local, callback) {

	var cwd = Path.join(DIR, name);
	var response = null;

	Fs.mkdirSync(cwd, { recursive: true });
	Fs.writeFileSync(Path.join(cwd, 'app.js'), SCRIPT);
	config && Fs.writeFileSync(Path.join(cwd, 'config'), config);
	local && Fs.writeFileSync(Path.join(cwd, 'config-local'), local);

	var child = Child.fork(Path.join(cwd, 'app.js'), [], { cwd: cwd, silent: true });
	var timer = setTimeout(() => child.kill('SIGKILL'), 8000);

	// The framework sends its own messages too (e.g. "total:stop")
	child.on('message', function(msg) {
		if (msg && typeof(msg) === 'object')
			response = msg;
	});
	child.on('exit', function() {
		clearTimeout(timer);
		callback(response);
	});
}

CONF.$imprint = false;

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('The "/config-local" file', function(next) {

		var arr = [];
		var config = 'test_a : A\ntest_b : B';

		arr.push(function(resume) {
			run('both', config, 'test_b : local\ntest_c (Number) : 3', function(response) {
				Test.print('"/config-local" overwrites and extends "/config"', response && response.a === 'A' && response.b === 'local' && response.c === 3 ? null : 'Loaded: ' + JSON.stringify(response));
				resume();
			});
		});

		arr.push(function(resume) {
			run('config', config, null, function(response) {
				Test.print('The app works without "/config-local"', response && response.a === 'A' && response.b === 'B' && response.c === undefined ? null : 'Loaded: ' + JSON.stringify(response));
				resume();
			});
		});

		arr.push(function(resume) {
			run('local', null, 'test_b : local', function(response) {
				Test.print('"/config-local" is loaded without "/config"', response && response.a === undefined && response.b === 'local' ? null : 'Loaded: ' + JSON.stringify(response));
				resume();
			});
		});

		arr.async(function() {
			try {
				Fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
			} catch (e) {}
			next();
		});
	});

	Test.run();
});
