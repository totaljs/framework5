/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const DIR = Path.join(Os.tmpdir(), 'total5-data-fixes-' + process.pid);

process.on('exit', () => Fs.rmSync(DIR, { recursive: true, force: true }));

function compare(name, value, expected) {
	value = JSON.stringify(value);
	expected = JSON.stringify(expected);
	Test.print(name, value === expected ? null : ('Expected ' + expected + ', got ' + value));
}

Test.push('String.parseEncoded()', function(next) {
	compare('An encoded key', 'user%5Bname%5D=Peter&b=2'.parseEncoded(), { 'user[name]': 'Peter', b: '2' });
	compare('A key with other characters is skipped', 'a%3Cb=1&c=3'.parseEncoded(), { c: '3' });
	compare('A long key is skipped', ('a'.repeat(CONF.$httpmaxkey + 1) + '=1&c=3').parseEncoded(), { c: '3' });
	compare('"=" in a value', 'token=YWJj==&b=2'.parseEncoded(), { token: 'YWJj==', b: '2' });
	compare('An encoded value', 'a=1%202+3&b=%26'.parseEncoded(), { a: '1 2 3', b: '&' });
	next();
});

Test.push('JSON schema', function(next) {

	const valid = function(meta, value) {
		const error = new F.ErrorBuilder();
		F.TJSONSchema.transform({ type: 'object', properties: { a: meta } }, error, { a: value });
		return !error.items.length;
	};

	const num = (key, value) => valid({ type: 'number', [key]: 0 }, value);
	const arr = value => valid({ type: 'array', items: { type: 'number' }, maxItems: 2 }, value);

	compare('maximum: 0', [num('maximum', 1), num('maximum', -1)], [false, true]);
	compare('minimum: 0', [num('minimum', -1), num('minimum', 1)], [false, true]);
	compare('exclusiveMaximum: 0', [num('exclusiveMaximum', 0), num('exclusiveMaximum', -1)], [false, true]);
	compare('exclusiveMinimum: 0', [num('exclusiveMinimum', 0), num('exclusiveMinimum', 1)], [false, true]);
	compare('maxItems', [arr([1]), arr([1, 2]), arr([1, 2, 3])], [true, true, false]);
	next();
});

Test.push('Views and Markdown', function(next) {
	const root = CONF.$root;
	CONF.$root = '/app/';
	const html = '<a href="/b/">1</a><img src="/c.png"><a href="d/">2</a><a href="https://www.totaljs.com/">3</a>'.ROOT();
	CONF.$root = root;
	compare('Links with $root', html, '<a href="/app/b/">1</a><img src="/app/c.png"><a href="d/">2</a><a href="https://www.totaljs.com/">3</a>');
	compare('Markdown: a text ends with the first line of a table', typeof('text\n| a | b |'.markdown()), 'string');
	next();
});

Test.push('Databases', async function(next) {

	Fs.mkdirSync(DIR, { recursive: true });

	const filename = Path.join(DIR, 'database.nosql');
	await NOSQL(filename).insert({ id: 1, name: 'A' }).promise();

	const response = [];
	for (let i = 0; i < 3; i++)
		response.push(await NOSQL(filename).read().fields('id,name as title').promise());
	compare('NOSQL: renamed fields', response, [{ id: 1, title: 'A' }, { id: 1, title: 'A' }, { id: 1, title: 'A' }]);

	const fs = FILESTORAGE('datafixes');
	fs.storage(Path.join(DIR, 'files'));
	for (let i = 0; i < 510; i++)
		await fs.save('file' + i, i + '.txt', Buffer.from('12345'));
	await fs.rebuild();
	compare('FILESTORAGE: rebuild() with more than 500 files', (await fs.browse().promise()).length, 510);
	next();
});

Test.run();
