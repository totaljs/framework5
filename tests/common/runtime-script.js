/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8487;
const Fs = require('fs');

CONF.$imprint = false;

// The default filename
var filename = PATH.root('runtime.js');
var filename2 = PATH.root('runtime2.js');

// The script is evaluated by the 5-second service of the framework
Fs.writeFileSync(filename, 'global.RUNTIMESCRIPT = (global.RUNTIMESCRIPT || 0) + 1;\nglobal.RUNTIMESCRIPTOS = typeof(require(\'node:os\').platform);');

// Captures the output of the console
var logs = [];
var consolelog = console.log;
console.log = function(...args) {
	logs.push(args.join(' '));
	consolelog.apply(console, args);
};

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Runtime script', function(next) {

		var arr = [];
		var errors = [];
		var onerror = DEF.onError;

		// The first check of the service
		arr.push(resume => setTimeout(resume, 5600));

		arr.push(function(resume) {
			Test.print('The default filename is runtime.js', CONF.$script === 'runtime.js' ? null : 'Unexpected value: ' + CONF.$script);
			Test.print('The script is evaluated once', global.RUNTIMESCRIPT === 1 && global.RUNTIMESCRIPTOS === 'function' ? null : 'Unexpected value: ' + global.RUNTIMESCRIPT + ', ' + global.RUNTIMESCRIPTOS);
			Test.print('The file of the script is removed', Fs.existsSync(filename) ? 'The file exists' : null);

			var runs = logs.filter(line => (/^--- RUN --- \[ \d{4}-\d\d-\d\d \d\d:\d\d:\d\d \] --------> \/runtime\.js$/).test(line));
			Test.print('The run of the script is printed to the console', runs.length === 1 ? null : 'Printed: ' + runs.length + 'x');

			// A script with an error: the app must survive, the file is removed
			DEF.onError = err => errors.push(err);
			Fs.writeFileSync(filename, 'global.RUNTIMESCRIPT = 100;\nthrow new Error(\'Runtime script\');');

			// Another file is not evaluated
			Fs.writeFileSync(filename2, 'global.RUNTIMESCRIPT2 = 1;');
			setTimeout(resume, 5000);
		});

		arr.push(function(resume) {
			DEF.onError = onerror;
			Test.print('An error of the script is handled', global.RUNTIMESCRIPT === 100 && errors.length === 1 && !Fs.existsSync(filename) ? null : 'Unexpected state: ' + global.RUNTIMESCRIPT + ', errors: ' + errors.length);
			Test.print('Another file is not evaluated', global.RUNTIMESCRIPT2 === undefined && Fs.existsSync(filename2) ? null : 'Unexpected state');

			// An empty file waits for its content
			logs.length = 0;
			Fs.writeFileSync(filename, '');
			setTimeout(resume, 6500);
		});

		arr.push(function(resume) {
			var runs = logs.filter(line => line.startsWith('--- RUN ---'));
			Test.print('An empty file is kept and not evaluated', Fs.existsSync(filename) && !runs.length ? null : 'Unexpected state, exists: ' + Fs.existsSync(filename) + ', runs: ' + runs.length);
			Fs.writeFileSync(filename, 'global.RUNTIMESCRIPT = 200;');
			setTimeout(resume, 6500);
		});

		arr.push(function(resume) {
			Test.print('The file is evaluated after its content is written', global.RUNTIMESCRIPT === 200 && !Fs.existsSync(filename) ? null : 'Unexpected state: ' + global.RUNTIMESCRIPT);
			resume();
		});

		arr.async(function() {
			console.log = consolelog;
			Fs.rmSync(filename, { force: true });
			Fs.rmSync(filename2, { force: true });
			next();
		});
	});

	Test.run();
});
