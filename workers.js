// Total.js Workers
// The MIT License
// Copyright 2023-2026 (c) Peter Širka <petersirka@gmail.com>

const HEADER = { cwd: '' };
const CRASH_DELAY = 500; // a delay after the second crash in a row, it's doubled after each next crash
const CRASH_MAXDELAY = 30000;
const CRASH_RESET = 10000; // the worker is stable after this time

function process_thread() {

	if (F.worker)
		return F.worker;

	F.dir(process.cwd());

	const Port = F.Worker.parentPort;

	F.worker = {};
	F.worker.data = Port && F.Worker.workerData != null ? F.Worker.workerData : {};
	F.worker.message = NOOP;
	F.worker.isfork = !Port;
	F.worker.is = process.argv.indexOf('--worker') !== -1;
	F.worker.setTimeout = function(timeout) {
		F.worker.$timeout && clearTimeout(F.worker.$timeout);
		F.worker.$timeout = setTimeout(() => F.worker.exit(1), timeout);
	};

	F.worker.postMessage = F.worker.send = function() {
		if (Port)
			Port.postMessage.apply(Port, arguments);
		else if (process.send)
			process.send.apply(process, arguments);
	};

	F.worker.exit = F.worker.kill = F.worker.close = function(code) {
		process.exit(code || 0);
	};

	const onmessage = function() {
		F.worker.message && F.worker.message.apply(this, arguments);
	};

	if (Port)
		Port.on('message', onmessage);
	else
		process.on('message', onmessage);

	return F.worker;
}

exports.createthread = function(name, data) {
	if (!name)
		return process_thread();
	const filename = name[0] === '~' ? name.substring(1) : F.path.root('workers/' + name + '.js');
	const worker = new F.Worker.Worker(filename, { workerData: data, cwd: HEADER, argv: ['--worker'] });
	worker.kill = worker.exit = () => worker.terminate();
	return worker;
};

exports.createfork = function(name) {

	if (!name)
		return process_thread();

	const filename = name[0] === '~' ? name.substring(1) : F.path.root('workers/' + name + '.js');
	const fork = new F.Child.fork(filename, ['--worker'], { cwd: HEADER.cwd });
	fork.postMessage = fork.send;
	fork.terminate = () => fork.kill('SIGKILL');
	return fork;
};

exports.createpool = function(name, count, isfork) {

	const pool = {};
	pool.workers = [];
	pool.pending = [];
	pool.count = count;
	pool.next = function() {
		for (let worker of pool.workers) {
			if (worker.$released) {
				const fn = pool.pending.shift();
				if (fn) {
					worker.removeAllListeners('message');
					worker.$released = false;
					fn.call(worker, worker, worker.release);
				} else
					break;
			}
		}
	};

	// Internal: it's executed from "F.exit()" too
	pool.kill = function(signal) {
		pool.killed = true;
		for (let timeout of timeouts)
			clearTimeout(timeout);
		timeouts.clear();
		for (let worker of pool.workers)
			worker.kill(signal);
	};

	const timeouts = new Set();

	F.workers[name] = pool;

	var create = function(crashes) {
		const worker = isfork ? exports.createfork(name) : exports.createthread(name);
		worker.$pool = pool;
		worker.$released = true;
		worker.$crashes = crashes;
		worker.$started = Date.now();
		worker.release = release(worker);
		pool.workers.push(worker);
	};

	var release = function(worker) {
		worker.on('exit', function() {
			const index = pool.workers.indexOf(worker);
			index !== -1 && pool.workers.splice(index, 1);

			if (pool.killed)
				return;

			// The first replacement is immediate, a worker which ends again and again is started with a delay
			const crashes = Date.now() - worker.$started > CRASH_RESET ? 0 : worker.$crashes;

			if (!crashes) {
				create(1);
				pool.next();
				return;
			}

			const timeout = setTimeout(function() {
				timeouts.delete(timeout);
				create(crashes + 1);
				pool.next();
			}, Math.min(CRASH_DELAY * Math.pow(2, crashes - 1), CRASH_MAXDELAY));

			timeouts.add(timeout);
		});

		return function() {
			worker.$released = true;
			worker.$pool.next();
		};

	};

	for (let i = 0; i < count; i++)
		create(0);

	pool.exec = function(fn) {
		if (fn) {
			pool.pending.push(fn);
			pool.next();
		} else {
			return new Promise(function(resolve) {
				pool.pending.push(resolve);
				pool.next();
			});
		}
	};

	return pool;
};