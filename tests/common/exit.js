/* eslint-disable */
require('../../index');
require('../../test');

// Checks the end of the process with running requests, the log of errors, the pool of workers and F.extend()

const Fs = require('fs');
const Path = require('path');
const Os = require('os');
const Http = require('http');
const Child = require('child_process');

CONF.$imprint = false;

const PORT = 8755;
const FRAMEWORK = JSON.stringify(Path.join(__dirname, '../../index'));
const TMP = Fs.realpathSync(Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5-exit-')));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

process.on('exit', () => Fs.rmSync(TMP, { recursive: true, force: true }));

function equal(name, value, expected) {
	value = JSON.stringify(value);
	expected = JSON.stringify(expected);
	Test.print(name, value === expected ? null : 'Expected ' + expected + ', but got ' + value);
}

function alive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

async function until(fn, timeout = 10000) {
	var end = Date.now() + timeout;
	while (Date.now() < end) {
		if (await fn())
			return true;
		await wait(50);
	}
	return false;
}

function request(url, agent) {
	return new Promise(function(resolve) {
		var req = Http.get({ host: '127.0.0.1', port: PORT, path: url, agent: agent }, function(res) {
			var body = '';
			res.on('data', chunk => body += chunk);
			res.on('end', () => resolve(res.statusCode + ' ' + body));
			res.on('error', () => resolve('error'));
		});
		req.on('error', () => resolve('error'));
	});
}

async function start(name, body) {
	var directory = Path.join(TMP, name);
	Fs.mkdirSync(Path.join(directory, 'controllers'), { recursive: true });
	Fs.writeFileSync(Path.join(directory, 'controllers/default.js'), 'exports.install = function() { ROUTE("GET /", $ => $.text("OK")); ROUTE("GET /slow/{ms}/", $ => setTimeout(() => $.text("slow" + (MAIN.exited ? 1 : 0)), +$.params.ms)); PROXY("/proxy/", "http://127.0.0.1:' + (PORT + 1) + '"); ON("exit", () => MAIN.exited = 1); };');
	Fs.writeFileSync(Path.join(directory, 'index.js'), 'require(' + FRAMEWORK + ');\nCONF.$imprint = false;\n' + body);
	var child = Child.spawn(process.execPath, ['index.js'], { cwd: directory, stdio: 'ignore' });
	child.ended = new Promise(resolve => child.on('exit', () => resolve(Date.now())));
	await until(async () => (await request('/')) === '200 OK');
	return child;
}

async function run() {

	var target = Http.createServer((req, res) => setTimeout(() => res.end('proxy'), 700));
	await new Promise(resolve => target.listen(PORT + 1, '127.0.0.1', resolve));

	// Running requests
	var app = await start('release', 'global.DEBUG = false;\nF.http({ port: ' + PORT + ', config: { $exittimeout: 2 } });');
	var agent = new Http.Agent({ keepAlive: true });
	await request('/', agent);
	var arr = [request('/slow/700/'), request('/slow/700/', agent), request('/proxy/')];
	await wait(200);
	var beg = Date.now();
	app.kill('SIGTERM');
	app.kill('SIGINT');
	await wait(200);
	equal('New connections are refused', await request('/'), 'error');
	equal('Running requests are finished', await Promise.all(arr), ['200 slow0', '200 slow0', '200 proxy']);
	var time = (await app.ended) - beg;
	equal('The process ends after the last request', time < 1500 ? true : time, true);
	agent.destroy();

	// The limit
	app = await start('limit', 'global.DEBUG = false;\nF.http({ port: ' + PORT + ', config: { $exittimeout: 1 } });');
	arr = [request('/slow/8000/')];
	await wait(200);
	beg = Date.now();
	app.kill('SIGTERM');
	equal('A long request is interrupted', await arr[0], 'error');
	time = (await app.ended) - beg;
	equal('The process ends after the limit', time > 900 && time < 2500 ? true : time, true);

	// Without waiting
	app = await start('debug', 'F.http({ port: ' + PORT + ' });');
	arr = [request('/slow/4000/')];
	await wait(200);
	beg = Date.now();
	app.kill('SIGTERM');
	time = (await app.ended) - beg;
	equal('The debug mode does not wait', [await arr[0], time < 1000 ? true : time], ['error', true]);

	// Another signal
	app = await start('signal', 'global.DEBUG = false;\nF.http({ port: ' + PORT + ' });');
	arr = [request('/slow/8000/')];
	await wait(200);
	beg = Date.now();
	app.kill('SIGTERM');
	await wait(1300);
	app.kill('SIGTERM');
	time = (await app.ended) - beg;
	equal('The second signal ends the process', time < 2500 ? true : time, true);
	await arr[0];

	// Cluster
	app = await start('cluster', 'F.TCluster.http({ count: 1, release: true, port: ' + PORT + ' });\nprocess.on("SIGUSR2", () => F.TCluster.restart(0));');
	arr = [request('/slow/900/')];
	await wait(200);
	app.kill('SIGUSR2');
	equal('Cluster: restart() finishes running requests', await arr[0], '200 slow0');
	await wait(1000);
	equal('Cluster: a new process is started', await until(async () => (await request('/')) === '200 OK'), true);
	arr = [request('/slow/900/')];
	await wait(200);
	app.kill('SIGTERM');
	equal('Cluster: running requests are finished', await arr[0], '200 slow0');
	await app.ended;
	equal('Cluster: the port is released', await request('/'), 'error');

	// Release watcher
	app = await start('watcher', 'require(' + JSON.stringify(Path.join(__dirname, '../../release')) + ')({ port: ' + PORT + ', watcher: true, config: { $exittimeout: 7 } });');
	arr = [request('/slow/5800/')];
	await wait(200);
	app.kill('SIGTERM');
	equal('Release watcher: running requests are finished', await arr[0], '200 slow0');
	await app.ended;
	target.close();

	// Log of errors
	var log = console.log;
	var output = [];
	console.log = function() { output.push(Array.from(arguments).join(' ')); };
	F.error(new Error('message'), 'name', '/url/');
	F.error('text', 'name');
	F.error(new ErrorBuilder().push('builder'));
	console.log = log;
	equal('Error: message', (/^ERROR ======= [\d\-: ]+: name ---> Error: message \(\/url\/\)\n/).test(output[0]) || output[0], true);
	equal('Error: stack', [output[0].includes('exit.js:'), output[0].split('Error: message').length], [true, 2]);
	equal('Error: without the stack', [output[1].endsWith('name ---> text'), output[2].includes('builder')], [true, true]);

	// F.extend()
	equal('F.extend()', [F.extend('querybuilder', 'exittest', NOOP), F.extend('database', 'exittest', NOOP), F.extend('query-builder', 'exittest', NOOP), DB().exittest === NOOP], [true, true, true, true]);

	// The pool of workers
	var worker = Path.join(TMP, 'worker.js');
	var crash = Path.join(TMP, 'crash.js');
	var file = Path.join(TMP, 'crash.txt');
	Fs.writeFileSync(worker, 'setInterval(() => {}, 1000);');
	Fs.writeFileSync(crash, 'require("fs").appendFileSync(' + JSON.stringify(file) + ', "x"); process.exit(1);');
	var pool = NEWTHREADPOOL('~' + crash, 1, true);
	await wait(2500);
	pool.kill();
	var count = Fs.readFileSync(file, 'utf8').length;
	equal('Pool: a crashed worker is started with a delay', count > 2 && count < 6 ? true : count, true);
	await wait(1500);
	equal('Pool: kill() stops next starts', Fs.readFileSync(file, 'utf8').length, count);

	var script = Path.join(TMP, 'pool.js');
	Fs.writeFileSync(script, 'require(' + FRAMEWORK + ');\nvar pool = NEWTHREADPOOL(' + JSON.stringify('~' + worker) + ', 2, true);\nconsole.log("PIDS " + pool.workers.map(n => n.pid).join(" "));\nsetTimeout(F.exit, 500);');
	output = await new Promise(resolve => Child.execFile(process.execPath, [script], { cwd: TMP }, (err, stdout) => resolve(stdout)));
	var pids = (output.match(/PIDS (.*)/) || ['', ''])[1].split(' ').map(Number);
	await until(() => !pids.some(alive), 3000);
	equal('Pool: F.exit() ends forks', [pids.length, pids.filter(alive).length], [2, 0]);

	process.exit(0);
}

run().catch(e => Test.print('Unexpected error', e.stack));
