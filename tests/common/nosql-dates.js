/* eslint-disable */

const Fs = require('fs');
const Path = require('path');

// The state of the directory before the framework is loaded
const DATABASES = Path.join(__dirname, 'databases');
const HASDATABASES = Fs.existsSync(DATABASES);
const FILENAME = Path.join(DATABASES, 'nosqldates.nosql');

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8503;

CONF.$imprint = false;

function cleanup() {
	try {
		if (HASDATABASES)
			Fs.rmSync(FILENAME, { force: true });
		else
			Fs.rmSync(DATABASES, { recursive: true, force: true });
	} catch (e) {}
}

process.on('exit', cleanup);

function query(builder) {
	return new Promise(resolve => builder.callback((err, response) => resolve(err ? null : response)));
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('NoSQL documents', function(next) {

		(async function() {

			Fs.rmSync(FILENAME, { force: true });

			var db = () => NOSQL('nosqldates');
			var dt = new Date('2026-12-03T10:00:00.000Z');
			var evil = 'x"2024-01-01T00:00:00Z';

			await query(db().insert({ id: 'a', name: 'A', isactive: false, dtcreated: dt, items: [dt, 'text', { dt: dt }], sub: { dt: dt, short: '2024-01-01T00:00:00Z', text: 'created 2024-01-01T00:00:00Z', notdate: 'endsWithZ' } }));
			await query(db().insert({ id: 'b', name: 'B', isactive: false, dtcreated: dt }));
			await query(db().insert({ id: 'c', name: 'C', isactive: false, dtcreated: dt }));

			var response = await query(db().find());
			var doc = response ? response.findItem('id', 'a') : null;
			var is = response && response.length === 3 && doc && doc.dtcreated instanceof Date && doc.dtcreated.getTime() === dt.getTime() && doc.items[0] instanceof Date && doc.items[1] === 'text' && doc.items[2].dt instanceof Date && doc.sub.dt instanceof Date && doc.sub.short instanceof Date;
			is = is && doc.sub.text === 'created 2024-01-01T00:00:00Z' && doc.sub.notdate === 'endsWithZ' && response.findItem('id', 'c').dtcreated instanceof Date;
			Test.print('Dates are converted to Date objects', is ? null : JSON.stringify(response));

			// A string with a quote before an ISO date, a key in the form of a date and "__proto__"
			await query(db().insert({ id: 'evil', name: evil, '2024-01-01T00:00:00.000Z': 1 }));
			await query(db().insert(JSON.parse('{"id":"proto","name":"__proto__","__proto__":{"admin":true}}')));

			response = await query(db().find());
			doc = response ? response.findItem('id', 'evil') : null;
			Test.print('A string with a quote before a date does not break the table', response && response.length === 5 && doc && doc.name === evil && doc['2024-01-01T00:00:00.000Z'] === 1 ? null : JSON.stringify(response));

			doc = response ? response.findItem('id', 'proto') : null;
			Test.print('Documents are not evaluated as a code', doc && doc.admin === undefined && ({}).admin === undefined ? null : JSON.stringify(doc));

			response = await query(db().read().where('id', 'b'));
			Test.print('read()', response && response.name === 'B' && response.dtcreated instanceof Date ? null : JSON.stringify(response));

			response = await query(db().modify({ name: 'B2', isactive: true }).where('id', 'b'));
			var changed = await query(db().read().where('id', 'b'));
			Test.print('modify()', response === 1 && changed && changed.name === 'B2' && changed.isactive === true && changed.dtcreated instanceof Date ? null : (response + ' ' + JSON.stringify(changed)));

			response = await query(db().remove().where('id', 'evil'));
			var count = await query(db().find());
			Test.print('remove()', response === 1 && count && count.length === 4 && !count.findItem('id', 'evil') ? null : (response + ' ' + JSON.stringify(count)));


			next();

		})();
	});

	Test.run();
});
