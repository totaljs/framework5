/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// Watcher of the release mode with real apps, each app has own directory and own port

const Fs = require('fs');
const Http = require('http');
const Path = require('path');
const Spawn = require('child_process').spawn;
const ROOT = Path.join(__dirname, '../../');

const dir = Fs.mkdtempSync(Path.join(require('os').tmpdir(), 'total5-release-'));
const watchers = [];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

process.on('exit', function() {
	for (let app of watchers) {
		!app.ended && app.watcher.kill('SIGKILL');
		for (let pid of app.pids())
			isrunning(pid) && process.kill(pid, 'SIGKILL');
	}
	Fs.rmSync(dir, { recursive: true, force: true });
});

const CONTROLLER = `require('fs').appendFileSync('pids.txt', process.pid + '\\n');
const block = ms => setTimeout(function() { var end = Date.now() + ms; while (Date.now() < end); }, 30);
exports.install = function() {
	ROUTE('GET /pid/', $ => $.plain(process.pid + ' ' + process.argv.slice(2).join(',')));
	ROUTE('GET /restart/', function($) { $.plain('ok'); F.restart(); F.restart(); });
	ROUTE('GET /restartbusy/', function($) { $.plain('ok'); F.restart(); block(1500); });
	ROUTE('GET /block/', function($) { $.plain('ok'); block(20000); });
};`;

function isrunning(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function create(name, port, filename = 'index.js', controller = CONTROLLER) {
	var path = Path.join(dir, name);
	Fs.mkdirSync(Path.join(path, 'controllers'), { recursive: true });
	Fs.writeFileSync(Path.join(path, 'controllers', 'default.js'), controller);
	var source = 'require(' + JSON.stringify(ROOT + 'release') + ')({ watcher: true, ip: \'127.0.0.1\', port: ' + port + ' });\n';
	Fs.writeFileSync(Path.join(path, filename), source);
	return { path: path, port: port, filename: filename, source: source, file: name => Path.join(path, name) };
}

function run(meta) {
	var app = Object.assign({ output: '' }, meta);
	app.watcher = Spawn(process.execPath, [app.filename, '--custom', app.port + ''], { cwd: app.path, stdio: ['ignore', 'pipe', 'pipe'] });
	app.watcher.stdout.on('data', chunk => app.output += chunk);
	app.watcher.stderr.on('data', chunk => app.output += chunk);
	app.watcher.on('exit', function(code) {
		app.ended = true;
		app.code = code;
	});
	app.pids = function() {
		try {
			return Fs.readFileSync(app.file('pids.txt'), 'utf8').trim().split('\n').map(Number);
		} catch {
			return [];
		}
	};
	watchers.push(app);
	return app;
}

const get = (app, url) => new Promise(function(resolve) {
	var req = Http.get({ host: '127.0.0.1', port: app.port, path: url, agent: false }, function(res) {
		var body = '';
		res.on('data', chunk => body += chunk);
		res.on('end', () => resolve(body));
	});
	req.setTimeout(500, () => req.destroy());
	req.on('error', () => resolve(''));
});

async function until(fn, timeout = 12000) {
	var end = Date.now() + timeout;
	while (Date.now() < end) {
		let value = await fn();
		if (value)
			return value;
		await wait(50);
	}
}

// Returns PID of the running app
const ready = (app, prev) => until(async function() {
	var pid = parseInt(await get(app, '/pid/'));
	return pid && pid !== prev ? pid : 0;
});

const ended = (app, pid) => until(() => app.ended && !isrunning(pid));
const print = (name, value, app) => Test.print(name, value ? null : ('Failed' + (app ? (': ' + app.output) : '')));

const tests = [];

tests.push(async function() {
	var app = run(create('restart', 8701));
	var pid = await ready(app);
	print('The app is running', pid && +Fs.readFileSync(app.file('index.pid'), 'utf8') === app.watcher.pid, app);
	await get(app, '/restart/');
	var pid2 = await ready(app, pid);
	print('F.restart()', pid2 && !isrunning(pid) && app.pids().length === 2, app);
	print('Arguments', (await get(app, '/pid/')).endsWith('--custom,--restart,8701'), app);
	await get(app, '/restartbusy/');
	var pid3 = await ready(app, pid2);
	print('F.restart() of a busy app', pid3 && !app.ended && app.pids().length === 3, app);
	app.watcher.kill('SIGTERM');
	print('SIGTERM stops the restarted app', await ended(app, pid3) && app.code === 0 && !Fs.existsSync(app.file('index.pid')), app);
});

tests.push(async function() {
	var app = run(create('pid', 8702));
	var pid = await ready(app);
	Fs.unlinkSync(app.file('index.pid'));
	print('The removed PID file stops the app', await ended(app, pid) && app.code === 0, app);
});

tests.push(async function() {
	var meta = create('second', 8703);
	var app = run(meta);
	var pid = await ready(app);
	var second = run(meta);
	await until(() => second.ended);
	print('Used port: exit code', second.code === 1, second);
	await wait(4500);
	print('The second start does not stop the first app', !app.ended && isrunning(pid) && +Fs.readFileSync(app.file('index.pid'), 'utf8') === app.watcher.pid, app);
	app.watcher.kill('SIGTERM');
	await ended(app, pid);
});

tests.push(async function() {
	var app = run(create('typescript', 8704, 'app.ts'));
	var pid = await ready(app);
	var is = pid && Fs.existsSync(app.file('app.pid'));
	app.watcher.kill('SIGTERM');
	await ended(app, pid);
	print('The source file .ts is not changed', is && Fs.readFileSync(app.file('app.ts'), 'utf8') === app.source, app);
});

tests.push(async function() {
	var app = run(create('crash', 8705, 'index.js', 'require(\'fs\').appendFileSync(\'pids.txt\', process.pid + \'\\n\');process.exit(5);'));
	await until(() => app.pids().length === 3);
	var delays = app.output.match(/\(code: 5\).*?in [\d.]+ s/g) || [];
	print('A growing delay after crashes', delays[0] && delays[0].endsWith(' 0.5 s') && delays[1].endsWith(' 1 s'), app);
	app.watcher.kill('SIGTERM');
	print('SIGTERM between crashes', await until(() => app.ended, 3000), app);
});

tests.push(async function() {
	var app = run(create('crashrunning', 8706));
	var pid = await ready(app);
	process.kill(pid, 'SIGKILL');
	var pid2 = await ready(app, pid);
	print('The app is started after a crash', pid2 && app.output.includes('SIGKILL'), app);
	app.watcher.kill('SIGINT');
	print('SIGINT', await ended(app, pid2) && app.code === 0, app);
});

tests.push(async function() {
	var app = run(create('blocked', 8707));
	var pid = await ready(app);
	await get(app, '/block/');
	await wait(100);
	app.watcher.kill('SIGTERM');
	print('A blocked app is killed', await ended(app, pid) && app.code === 0, app);
});

tests.push(async function() {
	var app = run(create('orphan', 8708));
	var pid = await ready(app);
	app.watcher.kill('SIGKILL');
	print('The app ends with the killed watcher', await until(() => !isrunning(pid), 5000), app);
});

process.platform !== 'win32' && Test.push('Release watcher', function(next) {
	// Apps are independent, so they are tested at once
	Promise.all(tests.map(fn => fn())).then(() => next());
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
