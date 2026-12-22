/* eslint-disable */

// FileStorage: safety of files
// - reading of a file during its saving removed the file
// - a failed save must return an error, keep the previous file and leave no temporary file
// - an ID with a path separator pointed out of the storage
// - too large "custom" data created an unreadable file, a corrupted header ended the process
// - descriptors were closed twice (the second closing could close a different file)
// - "clear()" of a missing directory left the storage paused

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const Stream = require('stream');

const PORT = 8521;
const ROOT = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5filestorage'));
const DIRECTORY = Path.join(ROOT, 'storage');

Fs.mkdirSync(DIRECTORY);
process.on('exit', () => Fs.rmSync(ROOT, { recursive: true, force: true }));

CONF.$imprint = false;

const storage = FILESTORAGE('safetytest');
storage.storage(DIRECTORY);

ROUTE('GET /file/', $ => $.filefs('safetytest', $.query.id));
ROUTE('GET /valid/', $ => $.filefs('safetytest', $.query.id)); // a different path, 404 is cached for the path without the query
F.run({ port: PORT, release: true, watcher: false });

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Returns { err, res }, "err" is "timeout" when the callback isn't called
function result(promise) {
	return Promise.race([promise.then(res => ({ res: res }), err => ({ err: (err && err.message) || (err + '') })), wait(3000).then(() => ({ err: 'timeout' }))]);
}

function files(dir) {
	var output = [];
	for (let item of Fs.readdirSync(dir, { withFileTypes: true })) {
		if (item.isDirectory())
			output.push.apply(output, files(Path.join(dir, item.name)));
		else
			output.push(item.name);
	}
	return output;
}

const temporary = () => files(DIRECTORY).filter(name => name.endsWith('.tmp'));

ON('ready', function() {

	Test.push('FileStorage safety', async function(next) {

		try {

			// Saving and reading
			var stream = new Stream.PassThrough();
			var saving = result(storage.save('slow', 'slow.txt', stream));
			stream.write('part1');
			await wait(200);
			var reading = await result(storage.read('slow', null, true));
			stream.end('part2');
			var saved = await saving;
			var content = await result(storage.readbuffer('slow'));
			Test.print('Reading during saving keeps the file', reading.err && !saved.err && content.res && content.res.toString() === 'part1part2' ? null : JSON.stringify([reading, saved, content]));

			await storage.save('a', 'a.txt', Buffer.from('original'));
			stream = new Stream.PassThrough();
			saving = result(storage.save('a', 'a.txt', stream));
			stream.write('new');
			await wait(200);
			content = await result(storage.readbuffer('a'));
			stream.end(' content');
			await saving;
			var content2 = await result(storage.readbuffer('a'));
			Test.print('The previous file is available until the new one is complete', content.res && content.res.toString() === 'original' && content2.res && content2.res.toString() === 'new content' ? null : JSON.stringify([content, content2]));

			// Failed saving
			var res = await result(storage.save('a', 'a.txt', Path.join(ROOT, 'missing.txt')));
			Test.print('A missing source file returns an error', res.err && res.err.indexOf('ENOENT') !== -1 ? null : JSON.stringify(res));

			stream = new Stream.PassThrough();
			saving = result(storage.save('a', 'a.txt', stream));
			stream.write('part');
			await wait(100);
			stream.destroy(new Error('broken'));
			res = await saving;
			Test.print('A broken stream returns an error', res.err === 'broken' ? null : JSON.stringify(res));

			res = await result(storage.save('a', 'a.txt', Buffer.from('large'), { text: 'x'.repeat(2500) }));
			Test.print('Too large meta data returns an error', res.err && res.err.indexOf('Too large') !== -1 ? null : JSON.stringify(res));

			res = await result(storage.save('custom', 'c.txt', Buffer.from('custom'), { text: 'ľščť'.repeat(200) }));
			content = await result(storage.read('custom', null, true));
			Test.print('Meta data with diacritics', !res.err && content.res && content.res.custom.text === 'ľščť'.repeat(200) ? null : JSON.stringify([res, content]).substring(0, 200));

			content = await result(storage.readbuffer('a'));
			Test.print('A failed saving keeps the previous file', content.res && content.res.toString() === 'new content' && !temporary().length ? null : JSON.stringify([content, temporary()]));

			// Corrupted header
			await storage.save('bad', 'bad.txt', Buffer.from('1'));
			Fs.writeFileSync(storage.readfilename('bad'), 'x'.repeat(2010));
			var errors = [];
			for (let promise of [storage.read('bad', null, true), storage.readbuffer('bad'), storage.rename('bad', 'new.txt'), storage.copy('bad', Path.join(ROOT, 'bad.txt')), storage.clone('bad', 'bad2')])
				errors.push((await result(promise)).err);
			Test.print('A corrupted header returns an error', errors.every(err => err === 'Invalid file') ? null : JSON.stringify(errors));

			// Invalid ID
			Fs.writeFileSync(Path.join(ROOT, 'secret.file'), JSON.stringify({ name: 'secret.txt', ext: 'txt', type: 'text/plain', size: 6, date: new Date() }).padEnd(2000) + 'SECRET');
			errors = [];
			for (let id of ['../../secret', '..\\..\\secret', 'a/b', '']) {
				for (let fn of [() => storage.read(id, null, true), () => storage.readbuffer(id), () => storage.readmeta(id), () => storage.save(id, 'a.txt', Buffer.from('1')), () => storage.clone(id, 'x'), () => storage.clone('a', id || '/'), () => storage.move(id, 'x'), () => storage.move('a', id), () => storage.rename(id, 'x.txt'), () => storage.copy(id, Path.join(ROOT, 'x.txt')), () => storage.remove(id)])
					errors.push((await result(fn())).err);
			}
			Test.print('An invalid ID is refused', errors.every(err => err === 'Invalid file ID') && Fs.existsSync(Path.join(ROOT, 'secret.file')) ? null : JSON.stringify(errors));

			await wait(1000);
			res = await fetch('http://127.0.0.1:' + PORT + '/file/?id=../../secret');
			var res2 = await fetch('http://127.0.0.1:' + PORT + '/valid/?id=a');
			var body = await res2.text();
			Test.print('$.filefs() with an invalid ID', res.status === 404 && res2.status === 200 && body === 'new content' ? null : res.status + ' ' + res2.status + ' ' + body);

			// Copy, clone, rename
			await storage.copy('a', Path.join(ROOT, 'copy.txt'));
			await storage.clone('a', 'cloned');
			await storage.rename('cloned', 'renamed.txt');
			content = await result(storage.read('cloned', null, true));
			Test.print('Copy, clone and rename', Fs.readFileSync(Path.join(ROOT, 'copy.txt'), 'utf8') === 'new content' && content.res && content.res.name === 'renamed.txt' ? null : JSON.stringify(content));

			res = await result(storage.copy('a', Path.join(ROOT, 'missing', 'copy.txt')));
			Test.print('Copy to a missing directory returns an error', res.err && res.err.indexOf('ENOENT') !== -1 ? null : JSON.stringify(res));

			// Buffers and streams have the same result
			var png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAYAAAC56t6BAAAAC0lEQVR4nGNgwAUAABUAAZnT0ZsAAAAASUVORK5CYII=', 'base64');
			res = await storage.save('png1', 'a.png', png, { a: 1 });
			res2 = await storage.save('png2', 'a.png', Stream.Readable.from([png]), { a: 1 });
			content = await storage.readbuffer('png1');
			content2 = await storage.readbuffer('png2');
			delete res.id; delete res2.id; delete res.date; delete res2.date;
			Test.print('Saving of a buffer and a stream', JSON.stringify(res) === JSON.stringify(res2) && res.width === 2 && res.height === 3 && content.equals(png) && content2.equals(png) ? null : JSON.stringify([res, res2]));

			await storage.save('empty', 'empty.txt', Buffer.alloc(0));
			content = await storage.readbuffer('empty');
			Test.print('An empty file', content.length === 0 ? null : content.length + '');

			await new Promise(resolve => storage.save('expired', 'a.txt', Buffer.from('1'), null, resolve, '-1 day'));
			res = await result(storage.readbuffer('expired'));
			Test.print('An expired file', res.err === 'File is expired' ? null : JSON.stringify(res));

			// Backup
			var large = require('crypto').randomBytes(4 * 1024 * 1024);
			await storage.save('large', 'large.bin', large);
			var chunks = [];
			var waiting = 0;
			var target = new Stream.Writable({ write: function(chunk, encoding, callback) {
				waiting = Math.max(waiting, target.writableLength);
				chunks.push(chunk);
				setTimeout(callback, 1);
			}});
			res = await storage.backup(target);
			Test.print('Backup waits for a slow target', res.size === Buffer.concat(chunks).length && waiting < 1024 * 1024 ? null : res.size + ' ' + waiting);

			res = await result(storage.backup(Path.join(ROOT, 'missing', 'backup.bk')));
			Test.print('Backup to a missing directory returns an error', res.err && res.err.indexOf('ENOENT') !== -1 ? null : JSON.stringify(res));

			Fs.writeFileSync(Path.join(ROOT, 'backup.bk'), Buffer.concat(chunks));
			await storage.restore(Path.join(ROOT, 'backup.bk'));
			content = await result(storage.readbuffer('large'));
			content2 = await result(storage.readbuffer('a'));
			Test.print('Restore of the backup', content.res && content.res.equals(large) && content2.res && content2.res.toString() === 'new content' ? null : (content.err + ' ' + content2.err));

			// Descriptors
			var close = Fs.close;
			var invalid = 0;
			Fs.close = function(fd, callback) {
				return close.call(Fs, fd, function(err) {
					err && invalid++;
					callback && callback(err);
				});
			};

			for (let i = 0; i < 20; i++) {
				await storage.readbuffer('a');
				await storage.copy('a', Path.join(ROOT, 'copy.txt'));
				let meta = await storage.read('a');
				await new Promise(resolve => meta.stream.on('close', resolve).resume());
			}

			await wait(200);
			Fs.close = close;
			Test.print('Descriptors are closed only once', invalid === 0 ? null : 'Invalid closing: ' + invalid);

			// Clear
			storage.storage(Path.join(ROOT, 'missing'));
			res = await result(storage.clear());
			content = await result(storage.save('a', 'a.txt', Buffer.from('1')));
			Test.print('Clearing of a missing directory doesn\'t pause the storage', res.err && !storage.pause && !content.err ? null : JSON.stringify([res, storage.pause, content]));

		} catch (e) {
			Test.print('FileStorage safety', e + '');
		}

		next();
	});

	Test.run();
});
