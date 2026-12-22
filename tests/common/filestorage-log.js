/* eslint-disable */

// FileStorage: the log of files, counters and 404
// - 404 was cached for the URL without the query and regardless of "check"
// - "count()" and "clean()" ended with an exception
// - the log contained more records of the replaced file and the old ID of the moved file
// - "rebuild()" joined records between batches

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Os = require('os');
const Path = require('path');

const PORT = 8522;
const ROOT = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5filestorage'));

process.on('exit', () => Fs.rmSync(ROOT, { recursive: true, force: true }));

CONF.$imprint = false;

const storage = FILESTORAGE('logtest');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const save = (id, value, expire) => new Promise((resolve, reject) => storage.save(id, id + '.txt', Buffer.from(value), null, (err, res) => err ? reject(err) : resolve(res), expire));

var allowed = false;

ROUTE('GET /query/', $ => $.filefs('logtest', $.query.id));
ROUTE('GET /check/', $ => $.filefs('logtest', 'a', null, () => allowed));
ROUTE('GET /later/', $ => $.filefs('logtest', 'later'));

F.run({ port: PORT, release: true, watcher: false });

// Each test has own directory
function use(name) {
	var dir = Path.join(ROOT, name);
	Fs.mkdirSync(dir);
	storage.storage(dir);
	storage.total = storage.size = 0;
}

// Waits for pending changes and returns records of the log, an unreadable line throws an exception
async function records() {
	for (let i = 0; i < 100 && (storage.logbusy || storage.logpending.size); i++)
		await wait(20);
	await wait(50);
	return Fs.readFileSync(storage.logger, 'utf8').split('\n').filter(line => line && line[0] !== '-').map(line => JSON.parse(line));
}

const ids = items => items.map(item => item.id).sort().join(',');

async function status(path) {
	var res = await fetch('http://127.0.0.1:' + PORT + path);
	await res.text();
	return res.status;
}

ON('ready', function() {

	Test.push('FileStorage log', async function(next) {

		var step = '';

		try {

			await wait(1000);

			step = '404';
			use('http');
			await save('a', '1');

			var output = [await status('/query/?id=missing'), await status('/query/?id=a')];
			Test.print('404 of one ID doesn\'t block other IDs', output.join() === '404,200' ? null : output.join());

			output = [await status('/check/')];
			allowed = true;
			output.push(await status('/check/'));
			allowed = false;
			output.push(await status('/check/'));
			Test.print('404 from "check" isn\'t cached', output.join() === '404,200,404' ? null : output.join());

			output = [await status('/later/')];
			await save('later', '1');
			output.push(await status('/later/'));
			Test.print('A file saved after 404 is available', output.join() === '404,200' ? null : output.join());

			step = 'overwrite';
			use('overwrite');
			await save('a', '1');
			await save('b', '1');
			await save('a', '22');
			await Promise.all([save('a', '333'), save('a', '333'), save('a', '333')]);
			var log = await records();
			Test.print('A replaced file has one record', ids(log) === 'a,b' && log.find(item => item.id === 'a').size === 3 ? null : JSON.stringify(log));

			step = 'count';
			storage.total = storage.size = 0;
			var res = await storage.count();
			Test.print('count()', res.count === 2 && res.size === 4 && storage.total === 2 && storage.size === 4 ? null : JSON.stringify(res));

			step = 'counters';
			await save('a', '1');
			await storage.clone('a', 'c');
			await storage.remove('b');
			Test.print('Counters of replaced, cloned and removed files', storage.total === 2 && storage.size === 2 ? null : storage.total + ' ' + storage.size);

			step = 'move';
			await storage.move('a', 'moved');
			log = await records();
			Test.print('A moved file has the new ID in the log', ids(log) === 'c,moved' ? null : JSON.stringify(log));

			await storage.move('moved', 'c');
			log = await records();
			Test.print('A file moved to an existing ID', ids(log) === 'c' && storage.total === 1 ? null : storage.total + ' ' + JSON.stringify(log));

			step = 'rename';
			await storage.rename('c', 'renamed.txt');
			log = await records();
			var browse = await new Promise(resolve => storage.browse((err, items) => resolve(items)));
			Test.print('A renamed file in the log', log.length === 1 && log[0].name === 'renamed.txt' && browse.length === 1 && browse[0].id === 'c' ? null : JSON.stringify([log, browse]));

			step = 'remove';
			use('remove');
			res = null;
			await storage.remove('missing').catch(err => res = err);
			for (let i = 0; i < 700; i++)
				await save('f' + i, '1');
			await save('123', '1');
			await Promise.all(new Array(650).fill(0).map((_, i) => storage.remove('f' + i)));
			await storage.remove('123');
			log = await records();
			Test.print('Removing of many files', res && log.length === 50 && storage.total === 50 && log.every(item => +item.id.substring(1) >= 650) ? null : log.length + ' ' + storage.total);

			step = 'clean';
			use('clean');
			res = await storage.clean();
			Test.print('clean() of an empty storage', res === 0 ? null : JSON.stringify(res));

			await save('live', '1');
			await save('expired1', '1', '-1 day');
			await save('expired2', '1', '-1 day');
			await save('future', '1', '1 day');
			await save('replaced', '1');
			await records();
			// An old log can contain an expired record of the replaced file
			Fs.appendFileSync(storage.logger, JSON.stringify({ id: 'replaced', name: 'replaced.txt', size: 1, expire: new Date(Date.now() - 100000) }) + '\n');
			res = await storage.clean();
			log = await records();
			var exists = ['live', 'expired1', 'expired2', 'future', 'replaced'].map(id => Fs.existsSync(storage.readfilename(id)) ? 1 : 0).join('');
			Test.print('clean() removes only expired files', res === 2 && exists === '10011' && ids(log) === 'future,live,replaced' && storage.total === 3 ? null : JSON.stringify([res, exists, storage.total, log]));

			step = 'rebuild';
			use('rebuild');
			for (let i = 0; i < 1100; i++)
				await save('f' + i, '1');
			await records();
			Fs.writeFileSync(storage.logger, '');
			var rebuilding = storage.rebuild();
			await save('f0', '22');
			await save('new', '1');
			await storage.remove('f1');
			await rebuilding;
			log = await records();
			Test.print('rebuild() with changes of files at the same time', log.length === 1100 && new Set(log.map(item => item.id)).size === 1100 && log.find(item => item.id === 'f0').size === 2 && !log.find(item => item.id === 'f1') && log.every(item => item.index === undefined) ? null : log.length + '');

			use('empty');
			await storage.rebuild();
			res = await storage.count();
			Test.print('rebuild() of an empty storage', res.count === 0 && res.size === 0 ? null : JSON.stringify(res));

			step = 'clear';
			await save('a', '1');
			await records();
			await storage.clear();
			await save('b', '1');
			log = await records();
			Test.print('clear()', ids(log) === 'b' && storage.total === 1 ? null : storage.total + ' ' + JSON.stringify(log));

		} catch (e) {
			Test.print('FileStorage log: ' + step, e.stack || (e + ''));
		}

		next();
	});

	Test.run();
});
