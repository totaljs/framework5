/* eslint-disable */

// JSON schemas: String.toJSONSchema() and exports.jsonschematransform()
// - a required object was not required
// - an array of enum returned an empty array
// - "maxItems" had an opposite condition, zero in "minimum" and "maximum" was ignored
// - an invalid item of an array returned an error with the name "undefined"
// - an array with types by positions ended with an exception
// - RESTBuilder.convert() ended with an exception

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Http = require('http');
const PORT = 8523;

// Returns { value, errors }, "prepare" can modify the schema
function exec(schema, value, prepare, partial) {
	if (typeof(schema) === 'string')
		schema = schema.toJSONSchema();
	prepare && prepare(schema);
	var res = schema.transform(value, partial);
	return { value: res.response, errors: res.error ? res.error.items.map(item => item.name + '@' + item.path + (item.index == null ? '' : ('#' + item.index))).join(',') : '' };
}

// [name, output, expected errors, expected value]
function check(name, output, errors, value) {
	var is = output.errors === errors && (value === undefined || JSON.stringify(output.value) === JSON.stringify(value));
	Test.print(name, is ? null : JSON.stringify(output));
}

Test.push('JSON schemas', function(next) {

	// Required objects
	var schema = '*name:String,*customer:{*name:String}';
	check('Required object: missing', exec(schema, { name: 'a' }), 'customer@customer');
	check('Required object: null', exec(schema, { name: 'a', customer: null }), 'customer@customer');
	check('Required object: text', exec(schema, { name: 'a', customer: 'bad' }), 'customer@customer');
	check('Required object: a nested error', exec(schema, { name: 'a', customer: {} }), 'name@customer.name');
	check('Required object: valid', exec(schema, { name: 'a', customer: { name: 'b' } }), '', { name: 'a', customer: { name: 'b' } });
	check('Required object: partial', exec(schema, { name: 'a' }, null, true), '', { name: 'a' });
	check('Required object without required fields', exec('*customer:{name:String}', {}), 'customer@customer');
	check('Required "Object" type', exec('*data:Object', {}), 'data@data');
	check('Required "Object" type: valid', exec('*data:Object', { data: { a: 1 } }), '', { data: { a: 1 } });
	check('Optional object', exec('*name:String,customer:{*name:String},data:Object', { name: 'a' }), '', { name: 'a' });

	// Enum
	check('Enum', exec('x:{a|b}', { x: 'a' }), '', { x: 'a' });
	check('Enum: invalid', exec('x:{a|b}', { x: 'c' }), 'x@x');
	check('Array of enum', exec('x:[{a|b}],y:[{c;d}]', { x: ['a', 'b'], y: ['d'] }), '', { x: ['a', 'b'], y: ['d'] });
	check('Array of enum: invalid', exec('x:[{a|b}]', { x: ['a', 'c'] }), 'x@x[1]');
	check('Array of objects', exec('x:[{*a:String,b:Number}],y:[{name}]', { x: [{ a: '1', b: 2 }], y: [{ name: 'c' }] }), '', { x: [{ a: '1', b: 2 }], y: [{ name: 'c' }] });

	// Limits
	var max = schema => schema.properties.x.maxItems = 2;
	check('maxItems: less', exec('x:[String]', { x: ['a'] }, max), '', { x: ['a'] });
	check('maxItems: equal', exec('x:[String]', { x: ['a', 'b'] }, max), '', { x: ['a', 'b'] });
	check('maxItems: more', exec('x:[String]', { x: ['a', 'b', 'c'] }, max), 'x@x');
	check('minimum: 0', exec('x:Number,y:Number', { x: -5, y: 0 }, schema => schema.properties.x.minimum = schema.properties.y.minimum = 0), 'x@x');
	check('maximum: 0', exec('x:Number,y:Number', { x: 5, y: 0 }, schema => schema.properties.x.maximum = schema.properties.y.maximum = 0), 'x@x');
	check('exclusiveMinimum: 0', exec('x:Number,y:Number', { x: 0, y: 1 }, schema => schema.properties.x.exclusiveMinimum = schema.properties.y.exclusiveMinimum = 0), 'x@x');

	// Errors of items
	check('Invalid item of an array', exec('emails:[Email]', { emails: ['a@b.sk', 'bad'] }), 'emails@emails[1]');
	check('Invalid items of nested objects', exec('*items:[*id:Number,*name:String]', { items: [{ id: 1, name: 'a' }, { id: 1 }, { name: 'b' }] }), 'name@items[1].name#1,id@items[2].id#2');

	// Types by positions
	var tuple = function(schema) {
		schema.properties.x.items = [{ type: 'string' }, { type: 'number' }, { type: 'object', $ref: '*a:String'.toJSONSchema() }];
	};
	check('Types by positions', exec('x:[String]', { x: ['a', 1, { a: 'b' }] }, tuple), '', { x: ['a', 1, { a: 'b' }] });
	check('Types by positions: invalid', exec('x:[String]', { x: ['a', 'b'] }, tuple), 'x@x[1]#1');
	check('Types by positions: an invalid object', exec('x:[String]', { x: ['a', 1, {}] }, tuple), 'a@x[2].a');
	check('Types by positions: more items', exec('x:[String]', { x: ['a', 1, { a: 'b' }, 4] }, tuple), 'x@x#3');

	// A property shared between schemas
	var a = '*sharedname:String'.toJSONSchema('jsonschematest');
	var b = '@jsonschematest,age:Number'.toJSONSchema();
	b.required = null;
	check('Shared property: required', exec(a, {}), 'sharedname@sharedname');
	check('Shared property: optional', exec(b, { age: 1 }), '', { sharedname: '', age: 1 });
	check('Shared property: required again', exec(a, {}), 'sharedname@sharedname');

	check('A non-breaking space', exec('x:String', { x: ' a\u00A0b ' }), '', { x: 'a b' });

	var message = '';
	try {
		schema.toJSONSchema().validate({ name: 'a', customer: {} });
	} catch (e) {
		message = e.message;
	}
	Test.print('validate() throws an error of the nested object', message ? null : 'Expected an exception');

	// RESTBuilder
	var server = Http.createServer(function(req, res) {
		res.setHeader('content-type', 'application/json');
		res.end(JSON.stringify({ name: ' a ', age: '30', other: 1 }));
	});

	server.listen(PORT, '127.0.0.1', function() {

		var done = function(err) {
			process.removeListener('uncaughtException', done);
			server.close();
			Test.print('RESTBuilder.convert()', err ? (err + '') : null);
			next();
		};

		process.on('uncaughtException', done);
		RESTBuilder.GET('http://127.0.0.1:' + PORT + '/').convert('name:String,age:Number').callback((err, response) => done(err || (JSON.stringify(response) === '{"name":"a","age":30}' ? null : JSON.stringify(response))));
	});
});

Test.run();
