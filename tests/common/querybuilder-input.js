/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');

// Returns options of the builder, no database is needed
var last;
F.TQueryBuilder.create('qbinput', function(opt, callback) {
	last = opt;
	callback(null, [{ id: 1 }]);
});

const SCHEMA = 'id:Number,name,dtcreated:Date';
const TABLE = 'qbinput/tbl';

var dir = Fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'total5-qbinput-'));

Test.push('QueryBuilder input', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail)));

	(async function() {

		try {

			var run = async function(query, json) {
				var builder = DATA.find(TABLE);
				if (json)
					builder.autoqueryjson({ query: query }, 'data', SCHEMA, 'id_asc', 50);
				else
					builder.autoquery(query, SCHEMA, 'id_asc', 50);
				await builder.promise();
				return last;
			};

			// Limit and page: [query, take, skip]
			var pages = [
				[{}, 50, 0],
				[{ limit: '20', page: '3' }, 20, 40],
				[{ limit: '1000', page: '2' }, 50, 50],
				[{ limit: '-1' }, 50, 0],
				[{ limit: '0' }, 50, 0],
				[{ limit: 'abc', page: 'abc' }, 50, 0],
				[{ limit: '1.5', page: '2.9' }, 1, 1],
				[{ limit: '0.5' }, 50, 0],
				[{ limit: 'Infinity', page: 'Infinity' }, 50, 0],
				[{ page: '-5' }, 50, 0]
			];

			for (let json of [false, true]) {
				let errors = [];
				for (let item of pages) {
					let opt = await run(item[0], json);
					if (opt.take !== item[1] || opt.skip !== item[2])
						errors.push([item[0], opt.take, opt.skip]);
				}
				check((json ? 'autoqueryjson()' : 'autoquery()') + ' accepts only a valid limit and page', !errors.length, errors);
			}

			await DATA.find(TABLE).paginate(2, 10).promise();
			check('paginate() without a max. limit', last.take === 10 && last.skip === 10, [last.take, last.skip]);

			// Names inherited from Object.prototype
			for (let json of [false, true]) {
				let label = json ? 'autoqueryjson()' : 'autoquery()';
				let opt = await run({ sort: 'constructor_desc', fields: 'constructor,toString,__proto__' }, json);
				check(label + ' ignores unknown names in sort and fields', opt.sort.length === 1 && opt.sort[0].endsWith('_asc') && opt.fields.length === 3 && opt.fields.every(n => typeof(n) === 'string' && (/id|name|dtcreated/).test(n)), [opt.sort, opt.fields]);
				opt = await run({ sort: ['name_desc'], fields: ['name'] }, json);
				check(label + ' ignores sort and fields in a wrong type', opt.sort.length === 1 && opt.fields.length === 3, [opt.sort, opt.fields]);
				opt = await run({ sort: 'name_desc,id_asc', fields: 'name' }, json);
				check(label + ' uses valid sort and fields', opt.sort.length === 2 && opt.sort[0].endsWith('_desc') && opt.fields.length === 1, [opt.sort, opt.fields]);
			}

			// Dates without a year
			var year = NOW.getFullYear();
			var dates = { '5.12': [12, 5], '25.3': [3, 25], '1.1': [1, 1], '05.06': [6, 5], '12-5': [12, 5] };
			var errors = [];
			for (let key in dates) {
				let filter = (await run({ dtcreated: key })).filter[0];
				let a = filter && filter.a;
				if (!a || filter.type !== 'between' || a.format('yyyy-M-d') !== year + '-' + dates[key][0] + '-' + dates[key][1])
					errors.push([key, a]);
			}
			check('Dates "day.month" and "month-day"', !errors.length, errors);

			// Checksum
			await DATA.find(TABLE).where('id', 1).in('name', ['a']).promise();
			var a = last.checksum;
			await DATA.find(TABLE).where('id', 2).in('name', ['b', 'c']).promise();
			var b = last.checksum;
			await DATA.find(TABLE).where('id', '>', 2).promise();
			check('Checksum describes the filter without values', a === HASH('where=id in=name').toString(36) && a === b && a !== last.checksum, [a, b, last.checksum]);
			await DATA.find(TABLE).promise();
			check('Checksum is empty without a filter', last.checksum === '', last.checksum);

			// Responses
			await DATA.find(TABLE).set('output').promise();
			check('DATA does not keep the last response', DATA.response == null && DATA.error == null, DATA.response);

			var response = await new Promise(function(resolve, reject) {
				var db = DB();
				db.find(TABLE).set('a');
				db.read(TABLE).set('b');
				db.callback((err, response) => err ? reject(err) : resolve(response));
			});
			check('DB() collects responses', response.a.length === 1 && response.b.id === 1, response);

			var error = await new Promise(function(resolve) {
				var db = DB();
				db.find(TABLE).error('exists', true);
				db.find(TABLE).set('b');
				db.callback(err => resolve(err));
			});
			check('DB() stops on the first error', error === 'exists', error);

			// A real database
			var table = 'nosql/' + dir + '/items';
			for (var i = 0; i < 120; i++)
				await DATA.insert(table, { id: i, name: 'Item ' + i }).promise();
			response = await DATA.list(table).autoquery({ limit: '-1' }, SCHEMA, 'id_asc', 50).promise();
			check('A negative limit does not return the entire table', response.items.length === 50 && response.count === 120 && response.pages === 3, [response.items.length, response.count, response.pages]);

		} catch (e) {
			Test.print('Unexpected error', e + '');
		}

		try {
			Fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
		} catch (e) {}

		next();
	})();
});

Test.run();
