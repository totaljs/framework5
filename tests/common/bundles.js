/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

// Bundles in real apps, each app has own directory

const Fs = require('fs');
const Http = require('http');
const Path = require('path');
const Spawn = require('child_process').spawn;
const ROOT = Path.join(__dirname, '../../');
const PORT = 8740;

const dir = Fs.realpathSync(Fs.mkdtempSync(Path.join(require('os').tmpdir(), 'total5-bundles-')));
const children = new Set();

process.on('exit', function() {
	for (let child of children)
		child.kill('SIGKILL');
	Fs.rmSync(dir, { recursive: true, force: true });
});

const equal = (name, a, b) => Test.print(name, JSON.stringify(a) === JSON.stringify(b) ? null : ('Expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const SCRIPT = `require(${JSON.stringify(ROOT)});
F.error = (err, name, uri) => console.log('LOG:' + (err.message || err) + ' ' + uri);
F.load('').then(function() {
	console.log('LOADED:' + F.isBundle + ':' + (CONF.one || '') + (CONF.two || '') + (CONF.app || ''));
	process.exit(0);
});`;

function create(name) {

	var app = { path: Path.join(dir, name) };

	app.write = function(name, body = 'x') {
		var filename = Path.join(app.path, name);
		Fs.mkdirSync(Path.dirname(filename), { recursive: true });
		Fs.writeFileSync(filename, body);
	};

	app.remove = name => Fs.rmSync(Path.join(app.path, name), { recursive: true });

	app.read = function(name, encoding = 'utf8') {
		try {
			return Fs.readFileSync(Path.join(app.path, '.src', name), encoding);
		} catch (e) {
			return e.code;
		}
	};

	app.exists = name => Fs.existsSync(Path.join(app.path, '.src', name));

	// Creates a bundle from the object with files
	app.bundle = async function(name, files) {
		var source = Path.join(dir, 'source');
		Fs.rmSync(source, { recursive: true, force: true });
		for (let key in files) {
			let filename = Path.join(source, key);
			Fs.mkdirSync(Path.dirname(filename), { recursive: true });
			Fs.writeFileSync(filename, files[key]);
		}
		Fs.mkdirSync(Path.join(app.path, 'bundles'), { recursive: true });
		await F.backup(Path.join(app.path, 'bundles', name + '.bundle'), source);
	};

	app.run = () => new Promise(function(resolve) {
		var child = Spawn(process.execPath, ['index.js'], { cwd: app.path });
		var output = '';
		var timeout = setTimeout(() => child.kill('SIGKILL'), 10000);
		children.add(child);
		child.stdout.on('data', chunk => output += chunk);
		child.stderr.on('data', chunk => output += chunk);
		child.on('close', function() {
			clearTimeout(timeout);
			children.delete(child);
			resolve(output.split('\n').filter(n => n.startsWith('LOG') || n.startsWith('LOADED')).join('|') || output);
		});
	});

	app.write('index.js', SCRIPT);
	return app;
}

const tests = [];

tests.push(async function() {

	var app = create('basic');

	await app.bundle('a', { 'controllers/a.js': '//a', 'public/a.css': 'a', 'databases/a.nosql': 'bundle', 'config': 'one : 1', 'resources/default.resource': 'r1 : 1', 'public/--ui.js': 'a', 'views/deep/old.html': 'x' });
	await app.bundle('b', { 'public/a.css': 'b', 'config': 'two : 2', 'resources/default.resource': 'r2 : 2', 'public/--ui.js': 'b' });
	await app.bundle('c_bk', { 'public/a.css': 'backup' });

	app.write('config', 'app : 3');
	app.write('controllers/app.js', '//app');
	app.write('controllers/nested/old.js', '//old');
	app.write('databases/app.nosql', 'project');
	app.write('public/--ui.js', 'app');
	app.write('public/readonly.txt', 'one');
	Fs.chmodSync(Path.join(app.path, 'public/readonly.txt'), 0o444);

	var logo = Buffer.from([137, 80, 78, 71, 0, 255, 254, 1]);
	app.write('public/--logo.png', logo);

	equal('Load', await app.run(), 'LOADED:true:123');
	equal('Config is merged', app.read('config'), 'one : 1\ntwo : 2\napp : 3');
	equal('Resource is merged', app.read('resources/default.resource'), 'r1 : 1\nr2 : 2');
	equal('File with -- is merged', app.read('public/ui.js'), 'a\nb\napp');
	equal('Binary file with -- is not changed', app.read('public/logo.png', null).equals(logo), true);
	equal('The last bundle has a priority', app.read('public/a.css'), 'b');
	equal('Databases are copied', [app.read('databases/a.nosql'), app.read('databases/app.nosql')], ['bundle', 'project']);
	equal('Without temporary files', [app.exists('.merge'), app.exists('bundles')], [false, false]);

	// The app changes files, then it's updated
	Fs.writeFileSync(Path.join(app.path, '.src/databases/a.nosql'), 'data 1');
	Fs.writeFileSync(Path.join(app.path, '.src/databases/app.nosql'), 'data 2');
	Fs.writeFileSync(Path.join(app.path, '.src/databases/new.nosql'), 'data 3');
	Fs.writeFileSync(Path.join(app.path, '.src/public/upload.txt'), 'upload');
	Fs.writeFileSync(Path.join(app.path, '.src/controllers/app.js'), '//???');
	app.remove('controllers/nested');
	app.remove('public/readonly.txt');
	app.write('public/readonly.txt', 'two');
	await app.bundle('a', { 'controllers/a.js': '//a2', 'databases/a.nosql': 'bundle 2', 'config': 'one : 5' });

	var stat = () => Fs.statSync(Path.join(app.path, '.src/public/readonly.txt')).ctimeMs;

	equal('Load again', await app.run(), 'LOADED:true:523');
	equal('Databases are not changed', ['a', 'app', 'new'].map(n => app.read('databases/' + n + '.nosql')), ['data 1', 'data 2', 'data 3']);
	equal('Files are updated', [app.read('controllers/a.js'), app.read('controllers/app.js'), app.read('public/readonly.txt')], ['//a2', '//app', 'two']);
	equal('Files are merged only once', [app.read('config'), app.read('public/ui.js')], ['one : 5\ntwo : 2\napp : 3', 'b\napp']);
	equal('Old files are removed', [app.exists('controllers/nested'), app.exists('views')], [false, false]);
	equal('Files created by the app are kept', app.read('public/upload.txt'), 'upload');

	var time = stat();
	await app.run();
	equal('Unchanged files are not copied', stat(), time);

	// Incomplete extracting
	Fs.unlinkSync(Path.join(app.path, '.src/bundle.json'));
	await app.run();
	equal('Files are not duplicated without bundle.json', [app.read('config'), app.read('public/ui.js'), app.read('databases/a.nosql')], ['one : 5\ntwo : 2\napp : 3', 'b\napp', 'data 1']);
});

tests.push(async function() {
	var app = create('ignore');
	await app.bundle('a', { 'a.js': '//' });
	for (let name of ['controllers/a.js', 'readme.todo', 'public/photos/x/1.jpg', 'public/tmp.txt', 'public/a.psd', 'views/a.psd', 'it\'s/a.txt', 'notes/.hidden', 'notes/a.txt', 'app.pid'])
		app.write(name, '//');
	app.write('.bundleignore', '# comment\n/readme.todo\r\n/public/photos/\n\n/public/*.psd\n/it\'s/\n.hidden\n');
	equal('.bundleignore: load', await app.run(), 'LOADED:true:');
	equal('.bundleignore', ['controllers/a.js', 'public/tmp.txt', 'views/a.psd', 'notes/a.txt', 'readme.todo', 'public/photos/x/1.jpg', 'public/a.psd', 'it\'s/a.txt', 'notes/.hidden', 'app.pid'].map(n => app.exists(n) ? 1 : 0).join(''), '1111000000');
});

tests.push(async function() {

	var app = create('errors');
	await app.bundle('a', { 'a.js': '//' });
	app.write('bundles/broken.bundle', 'broken');
	app.write('public/a.txt');
	app.write('public/b.txt');

	if (!F.isWindows && process.getuid() !== 0)
		Fs.chmodSync(Path.join(app.path, 'public/a.txt'), 0);

	var response = await app.run();
	Test.print('Errors do not stop the app', response.includes('LOADED:true') && response.includes('LOG:') && app.exists('a.js') && app.exists('public/b.txt') ? null : response);
});

tests.push(async function() {

	var app = create('url');
	var status = 200;
	var body;

	await app.bundle('remote', { 'a.js': '//1' });
	var valid = Fs.readFileSync(Path.join(app.path, 'bundles/remote.bundle'));
	app.remove('bundles/remote.bundle');
	app.write('bundles/remote.url', 'http://127.0.0.1:' + PORT + '/remote.bundle\n');

	var server = Http.createServer(function(req, res) {
		res.statusCode = status;
		res.end(body);
	});

	await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));

	body = valid;
	equal('URL: load', await app.run(), 'LOADED:true:');
	equal('URL: file', app.read('a.js'), '//1');

	status = 404;
	body = '<h1>Not found</h1>';
	Test.print('URL: error status', (await app.run()).includes('HTTP status 404') && app.read('a.js') === '//1' ? null : app.read('a.js'));

	status = 200;
	Test.print('URL: invalid bundle', (await app.run()).includes('Invalid bundle') && app.read('a.js') === '//1' ? null : app.read('a.js'));

	server.close();
	server.closeAllConnections();
	Test.print('URL: unavailable server', (await app.run()).includes('LOADED:true') && app.read('a.js') === '//1' ? null : app.read('a.js'));
	equal('URL: files', Fs.readdirSync(Path.join(app.path, 'bundles')).sort(), ['remote.bundle', 'remote.url']);
});

tests.push(async function() {

	// Bundles are extracted only by the first process
	var app = create('cluster');
	var filename = Path.join(app.path, 'forks.txt');
	await app.bundle('a', { 'controllers/a.js': `exports.install = () => require('fs').appendFileSync(${JSON.stringify(filename)}, F.id + ':' + F.isBundle + '\\n');` });
	app.write('index.js', `require(${JSON.stringify(ROOT)});F.TCluster.http({ port: ${PORT + 1}, count: 3, release: true });`);

	var output = '';
	var child = Spawn(process.execPath, ['index.js'], { cwd: app.path });
	children.add(child);
	child.stdout.on('data', chunk => output += chunk);
	child.stderr.on('data', chunk => output += chunk);

	var forks = [];

	for (let i = 0; i < 100 && forks.length < 3; i++) {
		await wait(100);
		if (Fs.existsSync(filename))
			forks = Fs.readFileSync(filename, 'utf8').trim().split('\n').sort();
	}

	equal('Cluster: all processes use the bundle', forks, ['1:true', '2:true', '3:true']);
	equal('Cluster: bundles are extracted once', output.split('- BUNDLING -').length - 1, 1);
	child.kill('SIGTERM');
	await wait(300);
});

async function run(next) {
	for (let test of tests)
		await test();
	next();
}

Test.push('Bundles', next => run(next).catch(e => Test.print('Unexpected error', e.stack)));

setTimeout(() => Test.run(() => process.exit(0)), 100);
