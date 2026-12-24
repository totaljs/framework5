// Release module
// The MIT License
// Copyright 2012-2026 (c) Peter Širka <petersirka@gmail.com>

'use strict';

require('./index');

// No entry script (e.g. `node -e`, `node -p` or REPL), the watcher has nothing to fork, so the app runs in the current process
const NOSCRIPT = !process.argv[1] || process.execArgv.some(arg => (/^(-e|--eval|-p|--print|-pe|-ep)$/).test(arg) || arg.startsWith('--eval=') || arg.startsWith('--print='));

const STOP_TIMEOUT = 5000; // the app is killed if it doesn't end in this time
const CRASH_DELAY = 500; // a delay after the first crash, it's doubled after each next crash
const CRASH_MAXDELAY = 30000;
const CRASH_RESET = 60000; // the app is stable after this time

// The app started by this watcher
const ISCHILD = process.env.TOTAL_WATCHER === '1' && process.connected === true;
delete process.env.TOTAL_WATCHER;

// Variables
var WATCHER = process.connected === true || NOSCRIPT;
var options = {};

module.exports = function(opt) {

	options = opt || {};

	// options.ip = '127.0.0.1';
	// options.port = parseInt(process.argv[2]);
	// options.unixsocket = require('node:path').join(require('node:os').tmpdir(), 'app_name');
	// options.config = { name: 'Total.js' };
	// options.https = { key: Fs.readFileSync('keys/agent2-key.pem'), cert: Fs.readFileSync('keys/agent2-cert.pem')};
	// options.sleep = 3000;
	// options.inspector = 9229;
	// options.debugger = 40894;
	// options.watch = ['adminer'];
	// options.livereload = true;
	// options.watcher = false;
	// options.cluster = 'auto' || or NUMBER
	// options.limit = 10;
	// options.timeout = 5000;
	// options.edit = 'wss://.....com/?id=myprojectname'

	if (!WATCHER)
		WATCHER = process.argv.indexOf('--watcher') === -1 && !options.watcher;

};

function makestamp(type) {
	return '--- ' + type + ' --- [ ' + new Date().format('yyyy-MM-dd HH:mm:ss') + ' ] ';
}

// Keeps the app running: it restarts the app after F.restart() or after a crash
function runwatching() {

	const FILENAME = (process.mainModule && process.mainModule.filename) || process.argv[1];
	const NAME = F.TUtils.getName(FILENAME);
	const PID = F.Path.join(process.cwd(), NAME.replace(/\.(js|ts|mjs|cjs|mts|cts)$/, '') + '.pid');

	var app = null;
	var starts = 0;
	var isfirstready = true;
	var isowner = false;
	var isrestarting = false;
	var isending = false;
	var exitcode = 0;
	var starttime = 0;
	var crashes = 0;
	var timeout = null;
	var stoptimeout = null;

	function start() {

		timeout = null;

		var arr = process.argv.slice(2);
		var port = arr.pop();

		if (starts++)
			arr.push('--restart');

		port && arr.push(port);
		starttime = Date.now();

		const child = app = F.Child.fork(FILENAME, arr, { env: Object.assign({}, process.env, { TOTAL_WATCHER: '1' }) });

		child.on('message', function(msg) {

			// The app finishes running requests
			if (msg && msg.TYPE === 'total:stopping') {
				if (stoptimeout) {
					clearTimeout(stoptimeout);
					stoptimeout = setTimeout(() => child.kill('SIGKILL'), msg.timeout + STOP_TIMEOUT);
				}
				return;
			}

			switch (msg) {
				case 'total:eaddrinuse':
					// Another process uses the port, it doesn't make sense to continue
					if (starts === 1)
						end(1);
					break;
				case 'total:restart':
					restart();
					break;
				case 'total:ready':
					if (isfirstready) {
						isfirstready = false;
						child.send('total:debug', NOOP);
					}
					break;
			}
		});

		child.on('error', err => console.log(makestamp('ERR') + err));
		child.on('exit', function(code, signal) {

			app = null;
			clearTimeout(stoptimeout);

			if (isending) {
				finish();
				return;
			}

			if (isrestarting) {
				isrestarting = false;
				crashes = 0;
				start();
				return;
			}

			// Unexpected exit
			if (Date.now() - starttime > CRASH_RESET)
				crashes = 0;

			var delay = Math.min(CRASH_DELAY * Math.pow(2, crashes++), CRASH_MAXDELAY);
			console.log(makestamp('ERR') + 'the app ended unexpectedly (' + (signal || ('code: ' + code)) + '), it will be started in ' + (delay / 1000) + ' s');
			timeout = setTimeout(start, delay);
		});

		F.emit('watcher', app);
	}

	// The port is free when the process really ends
	function stop() {
		const child = app;
		stoptimeout = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT);
		child.kill('SIGTERM');
	}

	function restart() {

		if (isending || isrestarting)
			return;

		console.log(makestamp('RES'));

		if (app) {
			isrestarting = true;
			stop();
		} else if (timeout) {
			// The app waits for the start after a crash
			clearTimeout(timeout);
			crashes = 0;
			start();
		}
	}

	function end(code) {

		if (isending)
			return;

		isending = true;
		exitcode = code || 0;
		clearTimeout(timeout);

		if (!app)
			finish();
		else if (!isrestarting)
			stop();
	}

	function finish() {
		removepid();
		process.exit(exitcode);
	}

	function readpid() {
		try {
			return +F.Fs.readFileSync(PID, 'utf8') || 0;
		} catch (e) {
			return e.code === 'ENOENT' ? -1 : 0;
		}
	}

	function removepid() {
		if (isowner && readpid() === process.pid) {
			try {
				F.Fs.unlinkSync(PID);
			} catch {}
		}
	}

	function isrunning(pid) {
		try {
			process.kill(pid, 0);
			return true;
		} catch (e) {
			return e.code === 'EPERM';
		}
	}

	// The framework ends the process immediately, but the watcher must wait for the end of the app
	F.isexited = true;
	F.restart = restart;

	process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';
	process.title = 'total: release';
	process.on('SIGTERM', () => end());
	process.on('SIGINT', () => end());
	process.on('SIGHUP', () => end());
	process.on('exit', function() {
		removepid();
		app && app.kill('SIGTERM');
	});

	console.log('-------- RELEASE PID: ' + process.pid + ' (v' + F.version_header + ')');

	// The file of another running watcher can't be overwritten, otherwise it would end too
	var pid = readpid();
	if (pid > 0 && pid !== process.pid && isrunning(pid))
		console.log(makestamp('PID') + 'the file "' + F.TUtils.getName(PID) + '" belongs to another running process: ' + pid);
	else {
		F.Fs.writeFileSync(PID, process.pid + '');
		isowner = true;
	}

	// Removing of the file stops the app
	setInterval(function() {
		if (isowner) {
			let pid = readpid();
			if (pid === -1)
				end();
			else if (pid > 0 && pid !== process.pid)
				isowner = false;
		}
	}, 4000);

	start();
}

function init() {

	if (options.cluster) {
		options.release = true;
		options.count = options.cluster;
		F.TCluster.http(options);
		return;
	}

	if (WATCHER) {

		delete options.watcher;

		if (options.servicemode) {
			var types = options.servicemode === true || options.servicemode === 1 ? '' : options.servicemode.split(',').trim();
			global.DEBUG = false;
			F.load(types);
			if (!process.connected)
				F.console();
		} else {
			global.DEBUG = false;
			F.http(options);
		}
		return;
	}

	if (!process.connected && options.edit) {
		require('./remote').edit(options.edit);
		setTimeout(runwatching, 1000);
	} else
		setImmediate(runwatching);
}

// The app can't stay without its watcher
ISCHILD && process.once('disconnect', () => F.exit());

setTimeout(init, 50);
