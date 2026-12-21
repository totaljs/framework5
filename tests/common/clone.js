/* eslint-disable */

// U.clone(obj, [skip], [nofunctions]): a deep copy of objects and arrays
// Dates, errors and functions are kept by reference, buffers in objects are copied

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Assert = require('assert');

function check(fn) {
	try {
		fn();
		return null;
	} catch (e) {
		return e.message.split('\n')[0];
	}
}

Test.push('U.clone()', function(next) {

	Test.print('Values', check(function() {
		var date = new Date();
		var err = new Error('error');
		var fn = function() {};
		for (let value of [null, undefined, 0, 1, '', 'text', true, false, date, err, fn])
			Assert.ok(U.clone(value) === value, typeof(value));
	}));

	Test.print('A deep copy of an object', check(function() {
		var date = new Date();
		var err = new Error('error');
		var fn = function() {};
		var obj = { number: 1, string: 'text', boolean: true, empty: null, missing: undefined, date: date, err: err, fn: fn, nested: { list: [1, 'a', null, { deep: [{ value: 1 }] }] } };
		var copy = U.clone(obj);
		Assert.deepStrictEqual(copy, obj);
		Assert.ok(copy !== obj && copy.nested !== obj.nested && copy.nested.list !== obj.nested.list && copy.nested.list[3] !== obj.nested.list[3] && copy.nested.list[3].deep[0] !== obj.nested.list[3].deep[0], 'the same reference');
		Assert.ok(copy.date === date && copy.err === err && copy.fn === fn, 'a date, an error and a function are kept');
		Assert.ok('missing' in copy && 'empty' in copy, 'missing keys');
		copy.nested.list[3].deep[0].value = 2;
		copy.nested.list.push(5);
		Assert.ok(obj.nested.list[3].deep[0].value === 1 && obj.nested.list.length === 4, 'the source was changed');
	}));

	Test.print('A deep copy of an array', check(function() {
		var date = new Date();
		var arr = [1, 'a', null, undefined, date, [1, [2, { a: null }]], { list: [] }];
		var copy = U.clone(arr);
		Assert.ok(copy instanceof Array && copy !== arr && copy.length === 7);
		Assert.deepStrictEqual(copy, arr);
		Assert.ok(copy[4] === date && copy[5] !== arr[5] && copy[5][1] !== arr[5][1] && copy[5][1][1] !== arr[5][1][1] && copy[6].list !== arr[6].list, 'references');
	}));

	Test.print('Buffers', check(function() {
		var obj = { buffer: Buffer.from('abc'), nested: { buffer: Buffer.from('xyz') }, empty: Buffer.alloc(0) };
		var copy = U.clone(obj);
		Assert.ok(copy.buffer instanceof Buffer && copy.buffer !== obj.buffer && copy.buffer.equals(obj.buffer), 'buffer');
		Assert.ok(copy.nested.buffer instanceof Buffer && copy.nested.buffer !== obj.nested.buffer && copy.nested.buffer.toString() === 'xyz', 'nested buffer');
		Assert.ok(copy.empty instanceof Buffer && copy.empty.length === 0, 'empty buffer');
		copy.buffer[0] = 0;
		Assert.ok(obj.buffer.toString() === 'abc', 'the source was changed');
	}));

	Test.print('Skipped keys', check(function() {
		var obj = { a: 1, b: { a: 2, c: 3 }, list: [{ a: 4, d: 5 }] };
		Assert.deepStrictEqual(U.clone(obj, { a: 1 }), { b: { c: 3 }, list: [{ d: 5 }] });
		Assert.deepStrictEqual(U.clone(obj, { b: 1, list: 1 }), { a: 1 });
	}));

	Test.print('Without functions', check(function() {
		var fn = function() {};
		var obj = { a: 1, fn: fn, nested: { fn: fn, b: 2 }, list: [fn, 1, { fn: fn }] };
		var copy = U.clone(obj, null, true);
		Assert.ok(!('fn' in copy) && !('fn' in copy.nested) && copy.nested.b === 2, 'object');
		Assert.ok(copy.list.length === 3 && !(0 in copy.list) && copy.list[1] === 1 && !('fn' in copy.list[2]), 'array');
		Assert.ok(U.clone(obj).fn === fn && U.clone(obj).list[0] === fn, 'functions are kept by default');
	}));

	Test.print('An instance of a class is copied as an object', check(function() {
		function Item() {
			this.a = 1;
			this.list = [{ b: 2 }];
		}
		Item.prototype.inherited = 5;
		var item = new Item();
		var copy = U.clone(item);
		Assert.ok(Object.getPrototypeOf(copy) === Object.prototype && copy.a === 1 && copy.inherited === 5 && copy.list !== item.list && copy.list[0].b === 2);
	}));

	next();
});

Test.run();
