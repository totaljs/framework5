// Debug module (Watcher)
// The MIT License
// Copyright 2012-2026 (c) Peter Širka <petersirka@gmail.com>

'use strict';

require('./index');

// No entry script (e.g. `node -e`, `node -p` or REPL), the watcher has nothing to fork, so the app runs in the current process
const NOSCRIPT = !process.argv[1] || process.execArgv.some(arg => (/^(-e|--eval|-p|--print|-pe|-ep)$/).test(arg) || arg.startsWith('--eval=') || arg.startsWith('--print='));

var Meta = {
	isWatcher: process.connected !== true && !NOSCRIPT,
	callback: null, // watcher callback
	delay: null
};

var first = process.argv.indexOf('--restart') === -1;
var options = null;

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
	// options.cluster = 'auto' || or NUMBER
	// options.limit = 10;
	// options.timeout = 5000;
	// options.edit = 'wss://.....com/?id=myprojectname'
	// options.editmcp = 'wss://.....com/?id=myprojectname'

};

module.exports.watcher = function(callback) {
	Meta.delay && clearTimeout(Meta.delay);
	Meta.delay = null;
	Meta.callback = callback;
	runwatching();
};

function killapp(pid, signal) {
	try {
		process.kill(pid, signal || 'SIGINT');
	} catch {}
}

function runapp() {
	!options && (options = {});
	global.DEBUG = options.release !== true;
	if (options.servicemode) {
		var types = options.servicemode === true || options.servicemode === 1 ? '' : options.servicemode.split(',').trim();
		F.load(types);
	} else
		F.http(options);
}

function runwatching() {

	if (!options)
		options = {};

	var directory = process.cwd();

	const root = directory;
	const FILENAME = F.TUtils.getName(process.argv[1] || 'index.js');
	const VERSION = F.version_header;
	const REG_FILES = /(config|config-local|version|bundles\.debug|\.js|\.ts|\.py|\.resource)+$/i;
	const REG_PUBLIC = /\/public(\/|$)/i;
	const REG_INDEX = new RegExp(FILENAME.replace(/\.js$/, '') + '_.*?\\.js$');
	const REG_EXTENSION = /\.(js|ts|py|resource|package|bundle|build|url|html)$/i;
	const REG_CONFIG = /\/config(-local)?$/;
	const REG_RELOAD = /\.(js|ts|py|css|html|htm|jpg|png|gif|ico|svg|webp|resource)$/i;
	const isRELOAD = !!options.livereload;
	const SPEED = isRELOAD ? 1000 : 1500;
	const SPEED_IDLE = 30000;
	const ARGV = F.TUtils.clone(process.argv);
	const PIDNAME = FILENAME.replace(/\.(js|ts|mjs|cjs|mts|cts)$/, '') + '.pid';
	const PID = F.Path.join(root, PIDNAME);

	if (isRELOAD && typeof(options.livereload) === 'string')
		options.livereload = options.livereload.replace(/^(https|http):\/\//g, '');

	function app() {

		if (!Meta.callback) {
			global.OBSOLETE = NOOP;
			process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';
		}

		var skipbundle = false;
		F.directory = directory;

		try {
			if (F.Fs.readFileSync(F.path.join(directory, 'bundles.debug'))) {
				skipbundle = true;
				F.directory = directory = F.path.join(directory, '.src');
			}
		} catch {}

		const directories = ['controllers', 'definitions', 'extensions', 'modules', 'models', 'schemas', 'actions', 'resources', 'source', 'workers', 'middleware', 'bundles', 'transforms', 'startup', 'plugins'].map(name => F.Path.join(directory, name));
		const SRC = F.Path.join(directory, '.src');
		const prefix = '--------> ';

		if (options.watch) {
			for (let item of options.watch) {
				if (item[0] === '/')
					item = item.substring(1);
				if (item[item.length - 1] === '/')
					item = item.substring(0, item.length - 1);
				directories.push(F.Path.join(directory, item));
			}
		}

		var WS = null;
		var app = null;
		var isbundle = false;
		var ignore = {};

		// Files
		var files = null;    // { filename: mtime }
		var pending = {};    // { filename: state }, changed files that wait for the next check
		var changes = [];
		var counter = 0;
		var speed = isRELOAD ? 1000 : 4000;
		var timer = null;
		var isscanning = false;
		var isagain = false;

		// Events from the file system
		var watchers = {};
		var eventtime = 0;
		var isreliable = false;

		// Application
		var isstopping = false;
		var stoptimeout = null;
		var isfirstready = true;
		var begintime = 0;
		var starttime = 0;
		var readytime = 0;
		var startupchanges = {};
		var startupcounter = {};
		var lastchange = '';

		ignore['/' + PIDNAME] = 1;
		ignore['/debug.pid'] = 1;
		ignore['/debug.js'] = 1;
		ignore['/bundle.json'] = 1;
		ignore['/package.json'] = 1;
		ignore['/readme.md'] = 1;

		if (isRELOAD && !Meta.callback) {
			if (typeof(options.livereload) === 'string') {
				WEBSOCKETCLIENT(function(client) {
					client.options.type = 'text';
					client.on('open', () => WS = client);
					client.on('close', () => WS = null);
					client.connect('wss://livereload.totaljs.com/?hostname=' + encodeURIComponent(options.livereload));
				});
			} else {
				var tmppath = F.Path.join(F.Os.tmpdir(), 'total5livereload');
				F.Fs.mkdir(tmppath, function() {
					F.console = NOOP;
					F.route('SOCKET / @text', function($) {
						$.autodestroy(() => WS = null);
						WS = $;
					});
					var port = typeof(options.livereload) === 'number' ? options.livereload : 35729;
					F.directory = tmppath;
					F.http({ port: port });
					console.log('> Live reload: ws://127.0.0.1:' + port);
				});
			}
		}

		if (!skipbundle) {
			try {
				F.Fs.statSync(F.path.root('bundles'));
				isbundle = true;
			} catch {}
		}

		if (isbundle || isRELOAD)
			directories.push(F.Path.join(directory, 'views'));

		function onFilter(path, isdir) {

			var p = normalize(path.substring(directory.length));

			// Public files are never watched
			if (REG_PUBLIC.test(p))
				return false;

			if (isdir)
				return true;

			if (isbundle)
				return !ignore[p];

			if (isRELOAD)
				return REG_RELOAD.test(p);

			return REG_CONFIG.test(p) || REG_EXTENSION.test(p);
		}

		// JavaScript files in the root are not watched
		function onFilterRoot(name) {
			return name !== FILENAME && !REG_INDEX.test(name) && REG_FILES.test(name) && !name.endsWith('.js');
		}

		function livereload(filename) {
			isRELOAD && setTimeout2('livereload', (filename) => WS && WS.send(filename || 'unknown'), 500, null, filename);
		}

		function isview(name) {
			return (isbundle || isRELOAD) && name.startsWith('/views/');
		}

		function makestamp(type) {
			return '--- ' + type + ' --- [ ' + new Date().format('yyyy-MM-dd HH:mm:ss') + ' ] ';
		}

		function schedule(delay) {
			timer && clearTimeout(timer);
			timer = setTimeout(scan, delay);
		}

		// Events only speed up the check of files, they aren't available on all disks (e.g. network)
		function onevent(path, isroot, type, name) {

			if (name) {

				let filename = F.Path.join(path, name + '');

				// The directory could be created again
				if (type === 'rename' && watchers[filename])
					unwatch(filename);

				if (isroot) {
					if (!onFilterRoot(name + '') && !directories.includes(filename))
						return;
				} else if (!onFilter(filename, (name + '').indexOf('.') === -1))
					return;
			}

			eventtime = Date.now();

			if (isscanning)
				isagain = true;
			else
				schedule(100);
		}

		function unwatch(path) {
			let watcher = watchers[path];
			delete watchers[path];
			try {
				watcher.close();
			} catch {}
		}

		function watch(dirs) {

			let current = new Set();

			for (let path of [directory].concat(directories, dirs)) {

				if (path.endsWith(F.Path.sep))
					path = path.substring(0, path.length - 1);

				current.add(path);

				if (watchers[path])
					continue;

				try {
					let watcher = F.Fs.watch(path, (type, name) => onevent(path, path === directory, type, name));
					watcher.on('error', () => watchers[path] === watcher && unwatch(path));
					watchers[path] = watcher;
				} catch {
					// The directory doesn't exist or the limit of the system is exceeded
				}
			}

			for (let path in watchers)
				!current.has(path) && unwatch(path);
		}

		function scan() {
			timer = null;
			isscanning = true;
			counter++;
			F.TUtils.ls2(directories, function(arr, dirs) {
				F.Fs.readdir(directory, function(err, names) {
					(names || []).filter(onFilterRoot).wait(function(name, next) {
						let filename = F.Path.join(directory, name);
						F.Fs.stat(filename, function(err, stats) {
							if (!err && !stats.isDirectory())
								arr.push({ filename: filename, stats: stats });
							next();
						});
					}, () => compare(arr, dirs));
				});
			}, onFilter);
		}

		// The change must be the same in two checks because the file can only be copied slowly via the network
		function iscomplete(filename, state) {
			if (pending[filename] === state) {
				delete pending[filename];
				return true;
			}
			pending[filename] = state;
			return false;
		}

		function compare(arr, dirs) {

			let current = {};
			let reload = '';
			let force = false;
			let changed = false;

			for (let item of arr)
				current[item.filename] = item.stats;

			if (files) {

				let onchange = function(type, filename, stats) {

					changed = true;

					if (stats)
						files[filename] = stats.mtime.getTime();
					else
						delete files[filename];

					let name = normalize(filename.substring(directory.length));

					// Bundle from URL address
					if (stats && filename.endsWith('.bundle') && current[filename.replace(/\.bundle$/, '.url')]) {
						reload = name;
						return;
					}

					if (type === 'UPD' && options.threads && name.indexOf('/threads/') !== -1)
						return;

					// Files in the root
					let log = prefix + (name.lastIndexOf('/') === 0 ? name.substring(1) : name);

					if (isview(name)) {

						if (type === 'REM') {
							if (isbundle) {
								F.Fs.unlink(F.Path.join(SRC, name), NOOP);
								console.log(makestamp(type) + log);
							}
							reload = name;
							return;
						}

						if (type === 'UPD' && (!isbundle || name.lastIndexOf('--') === -1)) {
							isbundle && F.Fs.copyFile(filename, F.Path.join(SRC, name), err => err && console.log(err));
							reload = name;
							return;
						}
					}

					// Files created by the application in each start would restart the application endlessly
					if (isstartup(stats ? stats.mtime.getTime() : Date.now())) {
						startupchanges[filename] = 1;
						startupcounter[filename] = (startupcounter[filename] || 0) + 1;
						if (startupcounter[filename] > 3) {
							console.log(makestamp('IGN') + log);
							return;
						}
					} else
						delete startupcounter[filename];

					changes.push(makestamp(type) + log);
					lastchange = name;
					force = true;
				};

				for (let filename in current) {
					let stats = current[filename];
					let ticks = stats.mtime.getTime();
					if (files[filename] === ticks)
						delete pending[filename];
					else if (iscomplete(filename, ticks + ':' + stats.size))
						onchange(files[filename] === undefined ? 'ADD' : 'UPD', filename, stats);
				}

				for (let filename in files) {
					if (!current[filename] && iscomplete(filename, 'REM'))
						onchange('REM', filename);
				}

				for (let filename in pending) {
					if (!current[filename] && files[filename] === undefined)
						delete pending[filename];
				}

			} else {
				files = {};
				for (let filename in current)
					files[filename] = current[filename].mtime.getTime();
			}

			watch(dirs);
			isscanning = false;

			let isevent = Date.now() - eventtime < 10000;

			if (changed) {
				counter = 0;
				isreliable = isevent;
			}

			if (force) {
				speed = SPEED;
				restart();
				for (let change of changes)
					console.log(change);
				changes.length = 0;
			} else if (reload)
				livereload(reload);

			if (isagain) {
				isagain = false;
				schedule(100);
				return;
			}

			for (let filename in pending) {
				schedule(isevent ? 300 : SPEED);
				return;
			}

			// Long-term unchanged projects are checked occasionally due to performance
			if (counter >= 750)
				speed = SPEED_IDLE;
			else if (counter >= 150)
				speed = isRELOAD ? 3000 : 6000;

			schedule(isreliable ? SPEED_IDLE : speed);
		}

		// "begintime" is a start of the first process in a row if they were stopped during their starts
		function isstartup(time) {
			return !!app && time >= begintime && (readytime ? time < readytime + 2000 : time < starttime + 15000);
		}

		function restart() {

			if (Meta.callback) {
				if (first)
					first = false;
				else
					Meta.callback(changes);
				return;
			}

			if (!app) {
				start();
				return;
			}

			// A new process is started when the old one ends, otherwise the port can be still in use
			if (!isstopping) {
				let current = app;
				isstopping = true;
				stoptimeout = setTimeout(() => killapp(current.pid, 'SIGKILL'), 5000);
				killapp(current.pid);
			}
		}

		function start() {

			var arr = ARGV.slice(2);
			var port = arr.pop();

			if (process.execArgv.indexOf('--debug') !== -1 || options.debugger) {
				let key = '--debug=' + (options.debugger || 40894);
				process.execArgv.indexOf(key) === -1 && process.execArgv.push(key);
			}

			if (process.execArgv.indexOf('--inspect') !== -1 || options.inspector) {
				let key = '--inspect=' + (options.inspector || 9229);
				process.execArgv.indexOf(key) === -1 && process.execArgv.push(key);
			}

			if (first)
				first = false;
			else
				arr.push('--restart');

			port && arr.push(port);

			let now = Date.now();

			if (readytime ? now >= readytime + 2000 : now >= starttime + 15000) {
				begintime = now;
				for (let key in startupcounter) {
					if (!startupchanges[key])
						delete startupcounter[key];
				}
			}

			startupchanges = {};
			starttime = now;
			readytime = 0;

			const child = app = F.Child.fork(F.Path.join(root, FILENAME), arr);

			child.on('message', function(msg) {

				if (child !== app)
					return;

				switch (msg) {
					case 'total:eaddrinuse':
						process.exit(1);
						break;
					case 'total:restart':
						if (!isstopping) {
							console.log(makestamp('RES'));
							restart();
						}
						break;
					case 'total:ready':
						readytime = Date.now();
						if (isfirstready) {
							isfirstready = false;
							child.send('total:debug');
						} else
							livereload(lastchange);
						break;
				}
			});

			child.on('exit', function() {

				if (child !== app)
					return;

				app = null;

				// checks unexpected exit
				if (!isstopping) {
					process.exit(1);
					return;
				}

				isstopping = false;
				clearTimeout(stoptimeout);
				start();
			});

			F.emit('$watcher', app);
		}

		process.on('SIGTERM', end);
		process.on('SIGINT', end);
		process.on('exit', end);

		function end() {

			if (process.isending)
				return;

			process.isending = true;

			// The file can belong to a newer watcher
			if (readpid() === process.pid) {
				try {
					F.Fs.unlinkSync(PID);
				} catch {}
			}

			if (app) {
				killapp(app.pid);
				app = null;
			}

			process.exit(0);
		}

		if (process.pid > 0) {
			!Meta.callback && console.log(prefix.substring(8) + 'Total.js watcher PID: ' + process.pid + ' (v' + VERSION + ')');
			F.Fs.writeFileSync(PID, process.pid + '');

			// Ends if the file is removed or if it belongs to a newer watcher
			setInterval(() => readpid() !== process.pid && end(), 4000);
		}

		restart();
		scan();
		F.restart = restart;
	}

	function readpid() {
		try {
			return +F.Fs.readFileSync(PID, 'utf8');
		} catch {
			return 0;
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

	// Waits for the end of the previous watcher (it checks the file every 4 seconds)
	function wait(pid, count) {
		if (!isrunning(pid))
			setTimeout(app, 500);
		else if (count)
			setTimeout(wait, 200, pid, count - 1);
		else
			app();
	}

	var pid = readpid();
	if (pid && pid !== process.pid && isrunning(pid)) {
		F.Fs.unlinkSync(PID);
		wait(pid, 25);
	} else
		app();
}

function normalize(path) {
	return F.isWindows ? path.replace(/\\/g, '/') : path;
}

function init() {

	if (options.cluster) {
		options.count = options.cluster;
		F.TCluster.http(options);
		return;
	}

	process.title = 'total: debug';

	if (Meta.isWatcher) {
		if (options.edit) {
			require('./remote').edit(options.edit);
			setTimeout(runwatching, 1000);
		} else if (options.editmcp) {
			require('./remote').mcp(options.editmcp);
			setTimeout(runwatching, 1000);
		} else
			setImmediate(runwatching);
	} else
		setImmediate(runapp);
}

Meta.delay = setTimeout(init, 100);