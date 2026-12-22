/* eslint-disable */

// NoSQL: updating, removing and counting
// - documents that can't match "where(name, value)" or "in(name, values)" are skipped without parsing
// - "update()" waited 100 ms for the last writing
// - "update()" added a space to texts with '":true'
// - a document was joined with the last one when the file didn't end with a new line
// Random operations are compared with documents in memory

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Os = require('os');
const Path = require('path');

const ROOT = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5nosql'));
process.on('exit', () => Fs.rmSync(ROOT, { recursive: true, force: true }));

CONF.$imprint = false;

const exec = builder => new Promise((resolve, reject) => builder.callback((err, response) => err ? reject(err) : resolve(response)));
const TEXTS = ['abc', 'ľščťž', '{"a":true}', '"id":"5"', 'a\\', 'a\\":true', 'line\nnew', '\u0001x', '-', '', 'x'.repeat(300)];

// The same sequence in each run
var seed = 12345;
function random(max) {
	seed = (seed * 1103515245 + 12345) % 2147483648;
	return seed % max;
}

const text = () => TEXTS[random(TEXTS.length)];
const sorted = items => JSON.stringify(items.map(item => JSON.stringify(item, Object.keys(item).sort())).sort());

// Reads documents directly from the file, an invalid line throws an exception
function read(filename) {
	return Fs.readFileSync(filename, 'utf8').split('\n').filter(line => line && line[0] !== '-').map(line => JSON.parse(line));
}

Test.push('NoSQL writes', async function(next) {

	try {

		var filename = Path.join(ROOT, 'random.nosql');
		var model = [];
		var error = null;
		var index = 0;

		var create = () => ({ id: 'id' + (index++), group: 'g' + random(10), text: text(), num: random(1000), is: random(2) === 1, tags: ['a', 'g' + random(10)], date: new Date(1700000000000 + random(1000000)).toISOString() });

		for (let i = 0; i < 1500; i++)
			model.push(create());

		await Promise.all(model.map(item => exec(NOSQL(filename).insert(item))));

		for (let i = 0; i < 1500 && !error; i++) {

			let id = 'id' + random(index);
			let group = 'g' + random(10);
			let change = {};
			let expected = 0;
			let response;

			switch (random(5)) {
				case 0:
					change.text = text();
				case 1:
					change.num = random(1000);
					change.is = random(2) === 1;
					break;
				case 2:
					change.is = random(2) === 1;
					break;
				default:
					change.text = text();
					break;
			}

			let apply = function(fn, change) {
				let count = 0;
				for (let item of model) {
					if (fn(item)) {
						Object.assign(item, change);
						count++;
					}
				}
				return count;
			};

			let remove = function(fn) {
				let count = model.length;
				model = model.filter(item => !fn(item));
				return count - model.length;
			};

			let ids = [id, 'id' + random(index), 'missing'];

			switch (random(10)) {
				case 0:
				case 1:
				case 2:
					expected = apply(item => item.id === id, change);
					response = await exec(NOSQL(filename).update(change).id(id));
					break;
				case 3:
					expected = apply(item => ids.includes(item.id), change);
					response = await exec(NOSQL(filename).update(change).in('id', ids));
					break;
				case 4:
					expected = apply(item => item.group === group && item.num > 900, change);
					response = await exec(NOSQL(filename).update(change).where('group', group).where('num', '>', 900));
					break;
				case 5:
					expected = remove(item => item.id === id);
					response = await exec(NOSQL(filename).remove().id(id));
					break;
				case 6:
					expected = remove(item => item.group === group && item.num < 20);
					response = await exec(NOSQL(filename).remove().where('group', group).where('num', '<', 20));
					break;
				case 7:
					let doc = create();
					model.push(doc);
					expected = 1;
					response = await exec(NOSQL(filename).insert(doc));
					break;
				case 8:
					// Several changes in one reading, the second one uses a result of the first one
					let a = exec(NOSQL(filename).update({ group: 'changed' }).id(id));
					let b = exec(NOSQL(filename).update({ num: 5 }).where('group', 'changed'));
					expected = apply(item => item.id === id, { group: 'changed' }) + ',' + apply(item => item.group === 'changed', { num: 5 });
					response = (await a) + ',' + (await b);
					break;
				case 9:
					expected = model.length;
					response = (await exec(DATA.count('nosql/' + filename))).count;
					break;
			}

			if (response !== expected)
				error = i + '. operation, response: ' + response + ', expected: ' + expected;
			else if (i % 25 === 0 && sorted(read(filename)) !== sorted(model))
				error = i + '. operation, documents are not equal';
		}

		Test.print('Random operations', error || (sorted(read(filename)) === sorted(model) ? null : 'documents are not equal'));

		await exec(NOSQL(filename).clean());
		var count = await exec(DATA.count('nosql/' + filename));
		var counts = await Promise.all([exec(DATA.count('nosql/' + filename)), exec(DATA.count('nosql/' + filename).where('group', 'g1')), exec(DATA.count('nosql/' + filename).where('num', '>', 500))]);
		Test.print('Documents after clean()', sorted(read(filename)) === sorted(model) && count.count === model.length ? null : count.count + ' ' + model.length);
		Test.print('count() with other queries at the same time', counts[0].count === model.length && counts[1].count === model.filter(item => item.group === 'g1').length && counts[2].count === model.filter(item => item.num > 500).length ? null : JSON.stringify(counts));

		// All documents
		var response = await exec(NOSQL(filename).update({ text: 'a longer text than before ' + 'x'.repeat(400) }));
		for (let item of model)
			item.text = 'a longer text than before ' + 'x'.repeat(400);
		Test.print('Update of all documents', response === model.length && sorted(read(filename)) === sorted(model) ? null : response + '');

		response = await exec(NOSQL(filename).remove());
		count = await exec(DATA.count('nosql/' + filename));
		Test.print('Remove of all documents', response === model.length && count.count === 0 && read(filename).length === 0 ? null : response + ' ' + count.count);

		// Texts
		filename = Path.join(ROOT, 'text.nosql');
		var doc = { id: '1', num: 1, text: '{"a":true}', is: true };
		await exec(NOSQL(filename).insert(doc));
		for (let i = 2; i < 5; i++)
			await exec(NOSQL(filename).update({ num: i, is: i % 2 === 0 }).id('1'));
		response = await exec(NOSQL(filename).read().id('1'));
		Test.print('Texts are not changed', response.text === doc.text && response.num === 4 && response.is === true ? null : JSON.stringify(response));

		// A missing new line
		var content = '{"id":"1","n":1}\n{"id":"2","n":1}';
		var newline = async function(name, fn, expected) {
			var filename = Path.join(ROOT, name + '.nosql');
			Fs.writeFileSync(filename, content);
			await fn(filename);
			var items = await exec(NOSQL(filename).find());
			Test.print('A missing new line: ' + name, sorted(items) === sorted(expected) && sorted(read(filename)) === sorted(expected) ? null : Fs.readFileSync(filename, 'utf8'));
		};

		await newline('update', filename => exec(NOSQL(filename).update({ n: 12345 }).id('1')), [{ id: '1', n: 12345 }, { id: '2', n: 1 }]);
		await newline('update of the last', filename => exec(NOSQL(filename).update({ n: 12345 }).id('2')), [{ id: '1', n: 1 }, { id: '2', n: 12345 }]);
		await newline('insert', filename => exec(NOSQL(filename).insert({ id: '3', n: 1 })), [{ id: '1', n: 1 }, { id: '2', n: 1 }, { id: '3', n: 1 }]);
		await newline('remove', filename => exec(NOSQL(filename).remove().id('2')), [{ id: '1', n: 1 }]);

		// Missing and empty files
		filename = Path.join(ROOT, 'missing.nosql');
		var responses = [await exec(NOSQL(filename).update({ n: 1 }).id('1')), await exec(NOSQL(filename).remove().id('1')), (await exec(DATA.count('nosql/' + filename))).count];
		Fs.writeFileSync(filename, '');
		responses.push(await exec(NOSQL(filename).update({ n: 1 }).id('1')), await exec(NOSQL(filename).remove().id('1')), (await exec(DATA.count('nosql/' + filename))).count);
		Test.print('Missing and empty files', responses.every(item => !item) ? null : JSON.stringify(responses));

		// Waiting
		filename = Path.join(ROOT, 'waiting.nosql');
		await exec(NOSQL(filename).insert({ id: '1', n: 1 }));
		var ts = Date.now();
		for (let i = 0; i < 20; i++)
			await exec(NOSQL(filename).update({ n: i }).id('1'));
		var duration = Date.now() - ts;
		Test.print('Updates don\'t wait', duration < 1000 ? null : duration + ' ms');

	} catch (e) {
		Test.print('NoSQL writes', e.stack || (e + ''));
	}

	next();
});

Test.run();
