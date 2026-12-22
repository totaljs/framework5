/* eslint-disable */
require('../../index');
require('../../test');

// Debug mode: restarting of the application and watching of files
const Fs = require('node:fs');
const Os = require('node:os');
const Path = require('node:path');
const Child = require('node:child_process');

const ROOT = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5watcher-'));
const FRAMEWORK = Path.join(__dirname, '../../index.js');
const APPS = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function controller(text) {
	return 'exports.install = function() { ROUTE(\'GET /\', $ => $.plain(\'' + text + ' \' + process.pid)); };';
}

function check(name, value) {
	Test.print(name, value ? null : 'Unexpected result');
}

function create(name, port, options, files) {

	let app = { dir: Path.join(ROOT, name), port: port, log: '' };

	app.write = function(filename, body) {
		filename = Path.join(app.dir, filename);
		Fs.mkdirSync(Path.dirname(filename), { recursive: true });
		Fs.writeFileSync(filename, body);
	};

	app.start = function() {
		let child = Child.spawn(process.execPath, ['index.js'], { cwd: app.dir });
		child.stdout.on('data', chunk => app.log += chunk.toString('utf8'));
		child.stderr.on('data', chunk => app.log += chunk.toString('utf8'));
		child.on('exit', () => child.isdead = true);
		APPS.push(child);
		app.child = child;
		return child;
	};

	app.count = text => app.log.split(text).length - 1;

	app.get = async function() {
		try {
			let response = await fetch('http://127.0.0.1:' + port + '/', { signal: AbortSignal.timeout(1000) });
			return await response.text();
		} catch {
			return '';
		}
	};

	app.wait = async function(text, timeout = 12000) {
		let end = Date.now() + timeout;
		while (Date.now() < end) {
			let response = await app.get();
			if (response.startsWith(text + ' '))
				return response;
			await delay(50);
		}
		return '';
	};

	app.write('index.js', 'require(' + JSON.stringify(FRAMEWORK) + ');\nTotal.run(' + JSON.stringify(Object.assign({ port: port }, options)) + ');');
	app.write('config', 'name: Test');
	app.write('controllers/default.js', controller('v1'));

	for (let key in files)
		app.write(key, files[key]);

	app.start();
	return app;
}

async function files() {

	// The path to the project contains "public"
	let app = create('public/files', 8571, null, { 'public/default.js': '1', 'plugins/a/index.js': 'exports.name = \'A\';', 'plugins/a/public/a.js': '1' });
	await app.wait('v1');
	await delay(500);

	let time = Date.now();
	app.write('controllers/default.js', controller('v2'));
	let response = await app.wait('v2');
	console.log('Restarted in', Date.now() - time, 'ms');
	check('Files: the changed file restarts the application', response && app.count('--- UPD ---') === 1 && app.log.includes('> /controllers/default.js'));

	await delay(2500);
	app.write('public/default.js', '22');
	app.write('public/new.js', '22');
	app.write('plugins/a/public/a.js', '22');
	app.write('runtime.txt', '22');
	await delay(5000);
	check('Files: public files are not watched', app.count('UPD') === 1 && !app.count('ADD') && await app.get() === response);

	app.write('models/sub/new.js', '');
	await delay(7000);
	check('Files: new directory', app.count('--- ADD ---') === 1 && app.log.includes('> /models/sub/new.js'));
	Fs.unlinkSync(Path.join(app.dir, 'models/sub/new.js'));
	app.write('config', 'name: Test2');
	await delay(3000);
	check('Files: removed file and config', app.count('--- REM ---') === 1 && app.log.includes('> config\n'));

	check('PID file', +Fs.readFileSync(Path.join(app.dir, 'index.pid'), 'utf8') === app.child.pid);
	app.child.kill('SIGTERM');
	await delay(1000);
	check('PID file is removed', app.child.isdead && !Fs.existsSync(Path.join(app.dir, 'index.pid')) && !await app.get());
}

async function restarting() {

	let app = create('restarting', 8572, null, { 'definitions/a.js': 'ON(\'ready\', function() { if (!process.argv.includes(\'--restart\')) setTimeout(function() { F.restart(); F.restart(); process.send(\'total:restart\'); setTimeout(() => { throw new Error(\'BOOM\'); }, 10); }, 1000); });' });
	let pid = await app.wait('v1');
	let end = Date.now() + 10000;
	let current = pid;

	while (Date.now() < end && (!current || current === pid)) {
		await delay(100);
		current = await app.get();
	}

	await delay(1000);
	check('Restart: more restarts at once', current && current !== pid && !app.child.isdead && app.count('--- RES ---') === 1);
	check('Restart: the error is logged once', app.count('Error: BOOM') === 1);

	let dead = false;
	try {
		process.kill(+pid.split(' ')[1], 0);
	} catch {
		dead = true;
	}
	check('Restart: the old process is stopped', dead);
}

async function busy() {
	let app = create('busy', 8573, null, { 'definitions/a.js': 'ON(\'ready\', function() { !process.argv.includes(\'--restart\') && setTimeout(function() { let end = Date.now() + 30000; while (Date.now() < end); }, 1500); });' });
	await app.wait('v1');
	await delay(2000);
	app.write('controllers/default.js', controller('v2'));
	check('Restart: blocked process', await app.wait('v2', 15000) && !app.child.isdead && !app.count('already in use'));
}

async function startup(port, wait) {

	// The application changes own file in each start
	let app = create('startup' + port, port, null, { 'definitions/a.js': 'let end = Date.now() + 1000; while (Date.now() < end); F.Fs.writeFileSync(PATH.root(\'resources/generated.resource\'), \'time: \' + Date.now());', 'resources/generated.resource': '' });

	let end = Date.now() + 20000;
	while (Date.now() < end && !app.count('IGN'))
		await delay(50);

	await delay(3000);
	app.write('controllers/default.js', controller('v2'));

	while (Date.now() < end && !app.count('/controllers/default.js'))
		await delay(20);

	await delay(wait);
	app.write('controllers/default.js', controller('v3'));
	let response = await app.wait('v3');
	check('Startup: file changed during the start (' + wait + ' ms)', response);
	await delay(6000);

	response = await app.get();
	let count = app.count('generated.resource');
	await delay(3000);
	check('Startup: generated file does not restart the application endlessly (' + wait + ' ms)', response && await app.get() === response && app.count('generated.resource') === count);
}

async function bundles() {
	let app = create('bundles', 8575, null, { 'bundles.debug': '1', '.src/controllers/default.js': controller('v1'), '.src/config': 'name: Test', '.src/version': '1' });
	let response = await app.wait('v1');
	await delay(9000);
	check('Bundles: no endless restarts', response && await app.get() === response && !app.count('REM'));
}

async function livereload() {
	let app = create('livereload', 8576, { livereload: 8577 }, { 'views/index.html': '1' });
	await app.wait('v1');
	await delay(500);
	let messages = [];
	let clients = [1, 2].map(function() {
		let client = new WebSocket('ws://127.0.0.1:8577/');
		client.onmessage = e => messages.push(JSON.parse(e.data));
		return client;
	});
	await delay(1000);
	app.write('views/index.html', '22');
	await delay(8000);
	for (let client of clients)
		client.close();
	check('Live reload: all clients', messages.join() === '/views/index.html,/views/index.html' && !app.count('UPD'));
}

async function watchers() {
	let app = create('watchers', 8578);
	await app.wait('v1');
	let old = app.child;
	app.start();
	await delay(9000);
	check('Watchers: the newer replaces the older', old.isdead && !app.child.isdead && await app.get() && +Fs.readFileSync(Path.join(app.dir, 'index.pid'), 'utf8') === app.child.pid);
}

function clean() {
	for (let child of APPS)
		!child.isdead && child.kill('SIGTERM');
}

process.on('exit', clean);

Test.push('Debug: watcher', function(next) {
	Promise.all([files(), restarting(), busy(), startup(8574, 300), startup(8579, 700), startup(8580, 1100), startup(8581, 1500), bundles(), livereload(), watchers()]).then(async function() {
		clean();
		await delay(1000);
		Fs.rmSync(ROOT, { recursive: true, force: true });
		next();
	});
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
