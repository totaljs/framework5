// Test: PYPELINE(), it needs "python3"

require('../../index');
require('../../test');

const Fs = require('fs');
const Child = require('child_process');

const equal = (name, value, expected) => Test.print(name, JSON.stringify(value) === JSON.stringify(expected) ? null : ('Expected ' + JSON.stringify(expected) + ', but got ' + JSON.stringify(value)));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// A path to the socket is limited to approx. 100 characters
const directory = Fs.mkdtempSync('/tmp/total5-py-');

const CLIENT = `import socket, sys, struct, json, os, time
s = socket.socket(socket.AF_UNIX)
s.connect(sys.argv[1])
def read(n):
	b = bytearray()
	while len(b) < n:
		c = s.recv(min(1 << 20, n - len(b)))
		if not c:
			sys.exit(0)
		b += c
	return bytes(b)
def get():
	return read(struct.unpack('>I', read(4))[0])
def put(b):
	s.sendall(struct.pack('>I', len(b)) + b)
`;

const SCRIPTS = {
	client: CLIENT,
	echo: 'from client import *\nwhile True: put(get())',
	parts: `from client import *
get()
data = b''.join(struct.pack('>I', len(m)) + m for m in [b'{"id":1}', b'', '{"id":"č"}'.encode(), b'{"id":3}'])
for i in range(0, len(data)):
	s.sendall(data[i:i + 1])
	time.sleep(0.001)
get()`,
	die: 'from client import *\nwhile True:\n\td = get()\n\tif d == b"die": os._exit(1)\n\tput(d)',
	crash: 'import sys\nopen("crash.txt", "a").write("x")\nsys.exit(3)',
	finish: 'open("finish.txt", "a").write("x")',
	pid: 'import os, time\nopen("pid.txt", "a").write(str(os.getpid()) + "\\n")\ntime.sleep(30)'
};

const read = name => {
	try {
		return Fs.readFileSync(directory + '/pypelines/' + name, 'utf8');
	} catch {
		return '';
	}
};

const alive = pid => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

const on = (obj, name, timeout = 8000) => new Promise(function(resolve, reject) {
	let timer = setTimeout(() => reject(new Error('Timeout: ' + name)), timeout);
	obj.once(name, function(value) {
		clearTimeout(timer);
		resolve(value);
	});
});

const collect = async function(obj, count, timeout = 8000) {
	let end = Date.now() + timeout;
	while (obj.length < count && Date.now() < end)
		await wait(10);
	await wait(50);
	return obj;
};

const sockets = () => Fs.readdirSync(directory + '/tmp').filter(n => n.endsWith('.socket')).length;

async function messages() {

	var arr = [];
	var py = PYPELINE('echo');
	py.on('data', msg => arr.push(msg));
	equal('Send returns the instance', py.send({ name: 'č' }) === py, true);
	await on(py, 'open');
	py.send([1]).send(null).send(undefined).send(5).send(true);
	equal('JSON messages', await collect(arr, 6), [{ name: 'č' }, [1], null, null, 5, true]);

	// Exception in the handler
	var errors = [];
	var error = F.error;
	F.error = err => errors.push(err.message);
	arr.length = 0;
	py.once('data', () => { throw new Error('handler'); });
	py.send(1).send(2).send(3);
	await collect(arr, 3);
	equal('Exception in the handler', [arr.slice(-2), errors], [[2, 3], ['handler']]);
	F.error = error;

	// Two instances with the same script
	var a = [];
	var b = [];
	var second = PYPELINE('echo', { type: 'text' });
	py.off('data');
	py.on('data', msg => a.push(msg));
	second.on('data', msg => b.push(msg));
	py.send({ a: 1 });
	second.send('č');
	await Promise.all([collect(a, 1), collect(b, 1)]);
	equal('Two instances of the same script', [a, b, sockets()], [[{ a: 1 }], ['č'], 2]);

	second.close();
	equal('Close', [F.pypelines.length, sockets(), second.sockets.length], [1, 1, 0]);

	// Restart
	a.length = 0;
	var pid = py.process.pid;
	py.restart();
	py.send(1).send(2);
	equal('Restart: messages are delivered to the new process', [await collect(a, 2), py.process.pid !== pid, alive(pid), py.sockets.length, F.pypelines.length], [[1, 2], true, false, 1, 1]);
	py.close();

	// Big and divided messages
	var buffer = Buffer.alloc(30 * 1024 * 1024, 'abc');
	py = PYPELINE('echo', { type: 'buffer' });
	py.send(buffer);
	equal('Big message', (await on(py, 'data')).equals(buffer), true);
	py.close();

	arr = [];
	py = PYPELINE('parts');
	py.on('data', msg => arr.push(msg));
	py.send(1);
	equal('Divided messages', await collect(arr, 4), [{ id: 1 }, null, { id: 'č' }, { id: 3 }]);
	py.close();

	py = PYPELINE(CLIENT + 'while True: put(get())');
	py.send({ inline: true });
	equal('Inline code', await on(py, 'data'), { inline: true });
	py.close();
}

async function processes() {

	// Crash
	var arr = [];
	var py = PYPELINE('die');
	py.on('data', msg => arr.push(msg));
	await on(py, 'open');
	py.send('die');
	await on(py, 'restart');
	py.send(1);
	equal('Restart after a crash', await collect(arr, 1), [1]);
	py.close();

	// Repeated crash and an ordinary end of the script
	py = PYPELINE('crash');
	var finish = PYPELINE('finish');
	await wait(3300);
	py.close();
	finish.close();
	var count = [read('crash.txt').length, read('finish.txt').length];
	equal('Repeated crash is delayed', count[0] >= 2 && count[0] <= 3, true);
	equal('Ended script is started again', count[1] > count[0] && count[1] <= 7, true);
	await wait(1200);
	equal('Closed pypelines are not restarted', [read('crash.txt').length, read('finish.txt').length, F.pypelines.length, sockets()], [count[0], count[1], 0, 0]);

	// Without restart
	py = PYPELINE('finish', { autorestart: false });
	await on(py, 'close');
	equal('Event close', [F.pypelines.length, sockets()], [0, 0]);

	// Without socket
	py = PYPELINE('finish', { autorestart: false, socket: false });
	await on(py, 'close');
	py = PYPELINE('finish', { autorestart: false, socket: false });
	py.on('error', err => arr.push(err.message));
	arr.length = 0;
	py.send(1);
	await on(py, 'close');
	equal('Without socket', arr, ['Sending is not allowed without the socket']);

	// Close before the start
	py = PYPELINE('pid');
	py.close();
	await wait(300);
	equal('Close before the start', [!py.process, read('pid.txt')], [true, '']);

	// Errors
	equal('Missing file', (await on(PYPELINE('missing'), 'error')).code, 'ENOENT');

	var error = F.error;
	var logged = await new Promise(function(resolve) {
		F.error = (err, name) => resolve([err.code, name]);
		PYPELINE('missing');
	});
	equal('Missing file without the handler', logged, ['ENOENT', 'Pypeline: missing']);
	F.error = error;

	var path = process.env.PATH;
	process.env.PATH = '/missing';
	py = PYPELINE('echo');
	var err = await on(py, 'error');
	process.env.PATH = path;
	py.send('later');
	py.type = 'text';
	equal('Missing python3', [!!err, await on(py, 'data')], [true, 'later']);
	py.close();
}

async function exit() {
	var filename = directory + '/exit.js';
	Fs.writeFileSync(filename, `require(${JSON.stringify(require.resolve('../../index'))});F.dir(${JSON.stringify(directory)});PYPELINE('pid');setTimeout(F.exit, 1500);`);
	await new Promise(resolve => Child.execFile(process.execPath, [filename], { cwd: directory }, resolve));
	await wait(200);
	var pid = read('pid.txt').trim().split('\n');
	equal('F.exit() stops Python', [pid.length, pid[0] > 0, alive(+pid[0]), sockets()], [1, true, false, 0]);
}

(async function() {

	if (Child.spawnSync('python3', ['--version']).status !== 0) {
		Test.print('Skipped, python3 is not installed', null);
		process.exit(0);
	}

	Fs.mkdirSync(directory + '/pypelines');
	Fs.mkdirSync(directory + '/tmp');

	for (let key in SCRIPTS)
		Fs.writeFileSync(directory + '/pypelines/' + key + '.py', SCRIPTS[key]);

	process.on('exit', () => Fs.rmSync(directory, { recursive: true, force: true }));
	F.dir(directory);

	await messages();
	await processes();
	await exit();
	process.exit(0);

})().catch(e => Test.print('Unexpected error', e.stack));
