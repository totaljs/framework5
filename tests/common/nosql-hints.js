/* eslint-disable */

// NoSQL readings skip the lines that can't match "where(name, value)" without parsing them.
// Every query here is compared with an expected result computed apart: all lines parsed, dates converted
// like the NoSQL reader does and the same "==" comparison. A skipped line that could match fails the test.

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Path = require('path');
const Os = require('os');

// With an absolute path the table is the file itself
const FILENAME = Path.join(Os.tmpdir(), 'total5-nosql-hints-' + process.pid + '.nosql');
const TABLE = 'nosql/' + FILENAME;
const REG_DATE = /^\d{4}-\d{2}-\d{2}T[0-9.:]+Z$/;

CONF.$imprint = false;

function dates(obj) {
	for (var key in obj) {
		var val = obj[key];
		if (typeof(val) === 'string' && REG_DATE.test(val))
			obj[key] = new Date(val);
		else if (val && typeof(val) === 'object')
			dates(val);
	}
	return obj;
}

// All documents of the file as the reader sees them
function documents() {
	return Fs.readFileSync(FILENAME, 'utf8').split('\n').filter(line => line[0] === '{').map(line => dates(JSON.parse(line)));
}

function get(doc, name) {
	var val = doc;
	for (var key of name.split('.'))
		val = val == null ? undefined : val[key];
	return val;
}

// A condition is [name, value] or ['or', [[name, value], ...]]: the conditions of a case are joined with AND
function matches(doc, w) {
	return w[0] === 'or' ? w[1].some(o => get(doc, o[0]) == o[1]) : get(doc, w[0]) == w[1];
}

function expected(where) {
	return documents().filter(doc => where.every(w => matches(doc, w)));
}

function query(where, exec) {
	var builder = DATA[exec || 'find'](TABLE);
	for (var w of where) {
		if (w[0] === 'or')
			builder.or(b => w[1].forEach(o => b.where(o[0], o[1])));
		else
			builder.where(w[0], w[1]);
	}
	return builder.promise();
}

const ids = arr => arr.map(doc => doc.id).sort().join(',');

const DOCS = [
	{ id: 'a1', code: 'ABC', number: 5, tags: ['red'], flag: true, name: 'Café', group: 'g1', data: { code: 'N1' } },
	{ id: 'a2', code: 'XYZ', number: 6, tags: ['red', 'blue'], flag: false, name: 'say "hi"', group: 'g1', data: { code: 'N2' } },
	{ id: 'a3', code: 'ABC', number: 7, tags: [], flag: true, name: 'back\\slash', group: 'g2', note: 'ABC' },
	{ id: 'a4', code: 'a4', number: 0, tags: ['ABC'], flag: false, name: '', group: 'g2', dt: new Date('2026-12-19T10:00:00.000Z') },
	{ id: 'a5', code: 'user@example.com', number: 1000, tags: ['x'], flag: true, name: 'Žluťoučký', group: 'g3', email: 'user@example.com' },
	{ id: 'a6', code: '5', number: 5, tags: ['5'], flag: true, name: 'five', group: 'g3' },
	{ id: 'a7', code: 'id-with.dots:and+plus', number: -1, tags: ['true'], flag: true, name: 'true', group: 'g3' }
];

Test.push('NoSQL readings skip lines that cannot match', async function(next) {

	try { Fs.unlinkSync(FILENAME); } catch (e) {}

	for (var doc of DOCS)
		await DATA.insert(TABLE, doc).promise();

	// Updated and removed documents leave lines marked as removed in the file
	await DATA.modify(TABLE, { code: 'UPD' }).where('id', 'a2').promise();
	await DATA.remove(TABLE).where('id', 'a6').promise();
	await DATA.insert(TABLE, { id: 'a6', code: '5', number: 5, tags: ['5'], flag: true, name: 'five again', group: 'g3' }).promise();

	// A document written by another tool with an escaped letter ("\u0041BC" is "ABC")
	Fs.appendFileSync(FILENAME, '{"id":"a8","code":"\\u0041BC","number":8,"group":"g4"}\n');

	// The same field inside a nested object, before and after the field at the top level, or only inside
	await DATA.insert(TABLE, { id: 'a10', code: 'Q1', data: { code: 'ABC' }, group: 'g5' }).promise();
	await DATA.insert(TABLE, { id: 'a11', data: { code: 'ABC' }, code: 'ABC', group: 'g5' }).promise();
	await DATA.insert(TABLE, { id: 'a12', data: { code: 'ABC' }, group: 'g5' }).promise();
	await DATA.insert(TABLE, { id: 'a14', data: { code: 'ZZZ' }, code: 'ABC', group: 'g5' }).promise();
	await DATA.insert(TABLE, { id: 'a15', code: '123', number: 123, group: 'g5' }).promise();

	// A line written by another tool with spaces
	Fs.appendFileSync(FILENAME, '{"id": "a13", "code": "ABC", "group": "g5"}\n');

	// A document whose whole line is long enough to be split between two reads of the file
	await DATA.insert(TABLE, { id: 'a9', code: 'LONG', group: 'g4', text: 'x'.repeat(70000) }).promise();

	var cases = [
		[['id', 'a1']],
		[['id', 'nope']],
		[['code', 'ABC']],                    // also in "note" and "tags" of other documents
		[['code', 'ABC'], ['group', 'g2']],
		[['code', 'UPD']],                    // updated document
		[['code', 'XYZ']],                    // the old value only stays in a removed line
		[['id', 'a6']],                       // removed and inserted again
		[['data.code', 'N1']],                // nested
		[['number', '5']],                    // a text with a number: "==" matches 5
		[['number', '1e3']],                  // "==" matches 1000
		[['code', '5']],
		[['tags', 'red']],                    // ['red'] == 'red'
		[['tags', 'red,blue']],               // ['red', 'blue'] == 'red,blue'
		[['tags', 'ABC']],
		[['flag', 'true']],
		[['name', 'true']],
		[['name', 'Café']],                   // not a plain text: no skipping
		[['name', 'say "hi"']],
		[['name', 'back\\slash']],
		[['name', 'Žluťoučký']],
		[['name', '']],
		[['dt', '2026-12-19T10:00:00.000Z']], // a Date is never == its text
		[['email', 'user@example.com']],
		[['code', 'id-with.dots:and+plus']],
		[['code', 'LONG']],
		[['group', 'g4']],
		[['group', 'g5']],
		[['code', 'Q1']],
		[['code', 'ABC'], ['group', 'g5']],
		[['data.code', 'ABC']],
		[['code', 'ZZZ']],
		[['code', '123']],                    // a text that looks like a number
		[['number', '123']],
		[['or', [['id', 'a1'], ['id', 'a5']]]],             // OR never gives a text that every document must contain
		[['group', 'g1'], ['or', [['code', 'ABC'], ['code', 'UPD']]]],
		[['or', [['code', 'ABC'], ['number', '6']]], ['flag', 'true']]
	];

	var errors = [];

	for (var c of cases) {
		var exp = ids(expected(c));
		var res = ids(await query(c));
		res !== exp && errors.push('find ' + JSON.stringify(c) + ': ' + res + ' (expected ' + exp + ')');
		var count = await query(c, 'count');
		if (count && typeof(count) === 'object')
			count = count.count;
		count !== expected(c).length && errors.push('count ' + JSON.stringify(c) + ': ' + count);
	}
	Test.print('find() and count() give the same documents', errors.length ? errors.join('; ') : null);

	// The escaped letter is decoded by JSON, so "ABC" matches the document a8 too
	var res = await query([['code', 'ABC']]);
	Test.print('A line with an escaped letter is not skipped', res.some(doc => doc.id === 'a8') ? null : ids(res));

	// read() reads from the end: it returns the last matching document
	errors = [];
	for (var c of cases) {
		var all = expected(c);
		var exp = all.length ? all[all.length - 1].id : null;
		var doc = await query(c, 'read');
		var got = doc ? doc.id : null;
		got !== exp && errors.push('read ' + JSON.stringify(c) + ': ' + got + ' (expected ' + exp + ')');
	}
	Test.print('read() gives the same document', errors.length ? errors.join('; ') : null);

	// Queries made at the same time share one reading of the file
	errors = [];
	var promises = cases.map(c => query(c));
	promises.push(DATA.find(TABLE).where('number', '>', 5).promise()); // a query without a text: no line is skipped
	var results = await Promise.all(promises);
	cases.forEach(function(c, index) {
		var exp = ids(expected(c));
		var res = ids(results[index]);
		res !== exp && errors.push(JSON.stringify(c) + ': ' + res + ' (expected ' + exp + ')');
	});
	var greater = ids(documents().filter(doc => doc.number > 5));
	ids(results[results.length - 1]) !== greater && errors.push('number > 5: ' + ids(results[results.length - 1]));
	Test.print('Queries in one reading', errors.length ? errors.join('; ') : null);

	results = await Promise.all(cases.map(c => query(c)));
	errors = [];
	cases.forEach(function(c, index) {
		var exp = ids(expected(c));
		var res = ids(results[index]);
		res !== exp && errors.push(JSON.stringify(c) + ': ' + res + ' (expected ' + exp + ')');
	});
	Test.print('Queries with texts in one reading', errors.length ? errors.join('; ') : null);

	// list() counts only the matching documents, take() and first() still work
	var list = await DATA.list(TABLE).where('code', 'ABC').take(1).promise();
	Test.print('list() with take()', list.count === expected([['code', 'ABC']]).length && list.items.length === 1 ? null : list);

	var first = await DATA.find(TABLE).where('group', 'g3').first().promise();
	Test.print('first()', first && first.group === 'g3' ? null : first);

	var check = await DATA.check(TABLE).where('id', 'a5').promise();
	var check2 = await DATA.check(TABLE).where('id', 'nope').promise();
	Test.print('check()', check === true && check2 === false ? null : [check, check2]);

	// Dates of the matching documents are still converted
	var dated = await DATA.read(TABLE).where('id', 'a4').promise();
	Test.print('Dates are converted', dated && dated.dt instanceof Date && dated.dt.getTime() === DOCS[3].dt.getTime() ? null : dated);

	try { Fs.unlinkSync(FILENAME); } catch (e) {}
	next();
});

ON('ready', () => Test.run());
F.run({ release: true, watcher: false, port: 8531 });
