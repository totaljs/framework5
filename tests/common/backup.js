/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Path = require('path');
const Zlib = require('zlib');
const Stream = require('stream');
const ROOT = Fs.mkdtempSync(Path.join(require('os').tmpdir(), 'total5-backup-'));

process.on('exit', () => Fs.rmSync(ROOT, { recursive: true, force: true }));

const equal = (name, a, b) => Test.print(name, JSON.stringify(a) === JSON.stringify(b) ? null : ('Expected ' + JSON.stringify(b) + ', got ' + JSON.stringify(a)));
const path = (...args) => Path.join(ROOT, ...args);
const line = (name, body) => name.padEnd(100) + ': ' + (body == null ? '#' : Zlib.gzipSync(body).toString('base64')) + '\n';
const random = size => require('crypto').randomBytes(size);
const uncaught = [];
const logs = [];

process.removeAllListeners('uncaughtException');
process.on('uncaughtException', err => uncaught.push(err + ''));

// Logged errors are a part of tests
F.error = (err, name, uri) => logs.push(uri);

function write(name, body = 'x') {
	var filename = path(name);
	Fs.mkdirSync(Path.dirname(filename), { recursive: true });
	Fs.writeFileSync(filename, body);
}

// Returns a list of all files and directories
function list(dir, name = '') {
	var output = [];
	if (Fs.existsSync(dir)) {
		for (var item of Fs.readdirSync(dir).sort()) {
			var filename = Path.join(dir, item);
			if (Fs.statSync(filename).isDirectory())
				output.push(name + item + '/', ...list(filename, name + item + '/'));
			else
				output.push(name + item);
		}
	}
	return output;
}

async function result(promise) {
	try {
		return { res: await promise };
	} catch (e) {
		return { err: e.message };
	}
}

const names = filename => Fs.readFileSync(filename, 'utf8').split('\n').filter(Boolean).map(n => n.substring(0, 100).trim()).sort();

async function run(next) {

	var res, body;

	// Basic
	var big = random(3 * 1024 * 1024);
	write('src/a.txt', 'Total.js ľščťž');
	write('src/empty.txt', '');
	write('src/a:b: c.txt', 'colon');
	write('src/ďiakritika/' + 'long'.repeat(30) + '.txt', 'long');
	write('src/dir/sub/big.bin', big);
	Fs.mkdirSync(path('src/nothing'));

	res = await F.backup(path('a.bk'), path('src'));
	equal('Backup: response', [res.filename, res.files, res.size, res.skipped], [path('a.bk'), 5, Fs.statSync(path('a.bk')).size, []]);
	equal('Backup: without a temporary file', Fs.readdirSync(ROOT).filter(n => n.endsWith('.tmp')), []);

	res = await F.restore(path('a.bk'), path('out'));
	equal('Restore: response', [res.files, res.size, res.path], [5, big.length + Buffer.byteLength('Total.js ľščťž') + 9, path('out')]);
	equal('Restore: files', list(path('out')), list(path('src')));
	equal('Restore: content', list(path('src')).filter(n => !n.endsWith('/') && !Fs.readFileSync(path('src', n)).equals(Fs.readFileSync(path('out', n)))), []);

	// Everything must be written before the callback
	write('zero/a.bin', Buffer.alloc(80 * 1024 * 1024, 'abc'));
	await F.backup(path('zero.bk'), path('zero'));
	await F.restore(path('zero.bk'), path('zero2'));
	equal('Restore: the file is complete in the callback', Fs.statSync(path('zero2/a.bin')).size, 80 * 1024 * 1024);

	// Names
	write('names/peter.github.io/index.html');
	write('names/.github/ci.yml');
	write('names/.git/config');
	write('names/dir/.gitignore');
	write('names/dir/.DS_Store');
	await F.backup(path('names.bk'), path('names'));
	equal('Backup: ignored names', names(path('names.bk')), ['/.github/', '/.github/ci.yml', '/dir/', '/peter.github.io/', '/peter.github.io/index.html']);

	// Filter
	var calls = [];
	write('filter/a.txt');
	write('filter/b.txt');
	write('filter/node_modules/m/c.txt');
	await F.backup(path('filter.bk'), path('filter'), null, function(name, isdir) {
		calls.push(name + (isdir ? '#' : ''));
		return name !== '/node_modules/' && name !== '/b.txt';
	});
	equal('Backup: filter', names(path('filter.bk')), ['/a.txt']);
	equal('Backup: rejected directories are not read', calls.sort(), ['/#', '/a.txt', '/b.txt', '/node_modules/#']);

	// Backup in the same directory
	write('own/a.txt');
	await F.backup(path('own/x.bk'), path('own'));
	await F.backup(path('own/x.bk'), path('own'));
	equal('Backup: without itself', names(path('own/x.bk')), ['/a.txt']);

	// Relative path and array
	var cwd = process.cwd();
	process.chdir(ROOT);
	await F.backup('relative.bk', './own/', null, n => n !== '/x.bk');
	process.chdir(cwd);
	equal('Backup: relative path', names(path('relative.bk')), ['/a.txt']);

	var root = F.path.root;
	F.path.root = () => ROOT + '/';
	var files = ['own/', 'names/dir', 'src/a.txt', '/src/a.txt', 'src/missing.txt'];
	res = await F.backup(path('array.bk'), files);
	F.path.root = root;
	equal('Backup: array', names(path('array.bk')), ['/own/a.txt', '/own/x.bk', '/src/a.txt']);
	equal('Backup: array is not changed', files.length + files[0], '5own/');
	equal('Backup: skipped files', [res.skipped, logs], [['/src/missing.txt'], ['/src/missing.txt']]);

	// Links
	if (!F.isWindows) {
		write('links/a/a.txt');
		Fs.symlinkSync(path('links'), path('links/a/loop'));
		Fs.symlinkSync(path('own'), path('links/b'));
		await F.backup(path('links.bk'), path('links'));
		equal('Backup: links', names(path('links.bk')), ['/a/', '/a/a.txt', '/b/', '/b/a.txt', '/b/x.bk']);

		// The target is accessible via the link too, so it grows during the reading
		write('grow/big.bin', big);
		Fs.mkdirSync(path('grow2'));
		Fs.symlinkSync(path('grow'), path('grow2/link'));
		res = await F.backup(path('grow/x.bk'), path('grow2'));
		Test.print('Backup: growing file', res.size < big.length * 4 ? null : res.size + '');
	}

	// Errors in backup
	res = await result(F.backup(path('missing/a.bk'), path('src')));
	Test.print('Backup: missing target', res.err && res.err.includes('ENOENT') ? null : JSON.stringify(res));

	body = Fs.readFileSync(path('a.bk'));
	res = await result(F.backup(path('a.bk'), path('missing')));
	Test.print('Backup: missing source', res.err && res.err.includes('ENOENT') ? null : JSON.stringify(res));
	equal('Backup: the previous backup is kept', [Fs.readFileSync(path('a.bk')).equals(body), Fs.readdirSync(ROOT).filter(n => n.endsWith('.tmp'))], [true, []]);

	if (!F.isWindows && process.getuid() !== 0) {
		write('denied/a.txt');
		write('denied/b.txt');
		write('denied/c.bin', big);
		Fs.chmodSync(path('denied/a.txt'), 0);
		Fs.chmodSync(path('denied/c.bin'), 0);
		res = await F.backup(path('denied.bk'), path('denied'));
		equal('Backup: unreadable files', [res.files, res.skipped, names(path('denied.bk'))], [1, ['/a.txt', '/c.bin'], ['/b.txt']]);
	}

	// Streams
	var waiting = 0;
	var chunks = [];
	var target = new Stream.Writable({ write: function(chunk, encoding, callback) {
		waiting = Math.max(waiting, target.writableLength);
		chunks.push(chunk);
		setTimeout(callback, 1);
	}});
	await F.backup(target, path('src'));
	chunks = Buffer.concat(chunks);
	Test.print('Backup: waits for a slow target', waiting < 1024 * 1024 ? null : waiting + '');
	equal('Backup: to the stream', chunks.equals(Fs.readFileSync(path('a.bk'))), true);

	target = new Stream.Writable({ write: (chunk, encoding, callback) => callback(new Error('Problem')) });
	equal('Backup: broken target', await result(F.backup(target, path('src'))), { err: 'Problem' });

	target = new Stream.Writable({ write: () => target.destroy() });
	equal('Backup: closed target', await result(F.backup(target, path('src'))), { err: 'Target is closed' });

	// Restore with a filter
	calls = [];
	await F.restore(path('names.bk'), path('filter2'), null, function(name, isdir) {
		calls.push(name + (isdir ? '#' : ''));
		return name === '/dir/' ? false : name === '/.github/ci.yml' ? 'renamed/ci.yml' : name.endsWith('.html') ? false : null;
	});
	equal('Restore: filter', list(path('filter2')), ['.github/', 'peter.github.io/', 'renamed/', 'renamed/ci.yml']);
	equal('Restore: arguments of the filter', calls.sort(), ['/.github/#', '/.github/ci.yml', '/dir/#', '/peter.github.io/#', '/peter.github.io/index.html']);

	await F.restore(path('a.bk'), path('filter3'), null, name => name === '/a.txt');
	equal('Restore: skipped big file', list(path('filter3')), ['a.txt']);

	// Every position between two chunks
	var data = Buffer.from(line('/d/') + line('/d/a:b.txt', 'hello') + line('/e/') + line('/c.txt', 'x'));
	var invalid = [];
	var process2 = async function(i) {
		var out = path('chunks', i + '');
		var res = await result(F.restore(Stream.Readable.from([data.subarray(0, i), data.subarray(i)], { objectMode: false }), out));
		if (res.err || list(out).join(' ') !== 'c.txt d/ d/a:b.txt e/' || Fs.readFileSync(Path.join(out, 'd/a:b.txt'), 'utf8') !== 'hello')
			invalid.push(i);
	};
	for (var i = 1; i < data.length; i += 20)
		await Promise.all(Array.from({ length: Math.min(20, data.length - i) }, (n, j) => process2(i + j)));
	equal('Restore: split data', invalid, []);

	// Small chunks of a big file
	await F.restore(Stream.Readable.from((function*() {
		for (var i = 0; i < chunks.length; i += 7777)
			yield chunks.subarray(i, i + 7777);
	})(), { objectMode: false }), path('small'));
	equal('Restore: small chunks', Fs.readFileSync(path('small/dir/sub/big.bin')).equals(big), true);

	// Invalid backups
	Fs.writeFileSync(path('slip.bk'), line('/../evil.txt', 'x') + line('/../evil/') + line('/../slip-evil/a.txt', 'x') + line('/ok.txt', 'x'));
	res = await result(F.restore(path('slip.bk'), path('slip')));
	equal('Restore: paths outside of the target', [res.err, list(path('slip')), ['evil.txt', 'evil', 'slip-evil'].filter(n => Fs.existsSync(path(n)))], ['Restore failed for 3 item(s): /../evil.txt (Invalid path)', ['ok.txt'], []]);

	Fs.writeFileSync(path('corrupted.bk'), line('/a.txt', 'x').replace('H4sI', 'QUJD') + line('/b.txt', 'x'));
	await new Promise(function(resolve) {
		F.restore(path('corrupted.bk'), path('corrupted'), function(err, response) {
			Test.print('Restore: corrupted file', err && err.message.startsWith('Restore failed for 1 item(s): /a.txt') ? null : err + '');
			equal('Restore: other files are restored', [response.files, response.skipped, list(path('corrupted'))], [1, ['/a.txt'], ['b.txt']]);
			resolve();
		});
	});

	body = Fs.readFileSync(path('a.bk'));
	Fs.writeFileSync(path('truncated.bk'), body.subarray(0, body.length - 100000));
	res = await result(F.restore(path('truncated.bk'), path('truncated')));
	Test.print('Restore: truncated big file', res.err && res.err.includes('/dir/sub/big.bin') ? null : JSON.stringify(res));
	equal('Restore: an incomplete file is removed', list(path('truncated')).includes('dir/sub/big.bin'), false);

	res = await result(F.restore(Stream.Readable.from([data.subarray(0, 300)], { objectMode: false }), path('truncated2')));
	Test.print('Restore: truncated small file', res.err ? null : JSON.stringify(res));

	Fs.writeFileSync(path('invalid.bk'), random(200000));
	res = await result(F.restore(path('invalid.bk'), path('invalid')));
	Test.print('Restore: invalid file', res.err ? null : JSON.stringify(res));

	Fs.writeFileSync(path('zero-size.bk'), '');
	res = await F.restore(path('zero-size.bk'), path('empty'));
	equal('Restore: empty backup', res.files, 0);

	res = await result(F.restore(path('nofile.bk'), path('empty')));
	Test.print('Restore: missing backup', res.err && res.err.includes('ENOENT') ? null : JSON.stringify(res));

	Fs.mkdirSync(path('conflict/a.txt'), { recursive: true });
	Fs.writeFileSync(path('conflict.bk'), line('/a.txt', 'x') + line('/b.txt', 'x'));
	res = await result(F.restore(path('conflict.bk'), path('conflict')));
	Test.print('Restore: a directory instead of a file', res.err && list(path('conflict')).join() === 'a.txt/,b.txt' ? null : JSON.stringify(res));

	// FileStorage
	var storage = FILESTORAGE('backuptest');
	storage.directory = path('storage');
	write('storage/0001/a.file');
	res = await result(storage.restore(path('nofile.bk')));
	Test.print('FileStorage: a missing backup does not remove files', res.err && list(path('storage')).length === 2 ? null : JSON.stringify(res));

	equal('Uncaught errors', uncaught, []);
	next();
}

Test.push('Backup and restore', next => run(next).catch(e => Test.print('Unexpected error', e.stack)));

setTimeout(() => Test.run(() => process.exit(0)), 100);
