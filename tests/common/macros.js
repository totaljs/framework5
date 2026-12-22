/* eslint-disable */
require('../../index');
require('../../test');

// NEWMACRO(): expressions, conditions, helpers, errors and safety
const HELPERS = {
	sum: (a, b) => a + b,
	one: () => 1,
	join: (...args) => args.join('|'),
	notify: function() { return this.name; },
	load: async val => val * 10
};

function create() {
	return { a: 1, b: 2, f: 3, x: 4, age: 20, name: 'Peter', flag: true, modified: 10, diff: 2, wifi: 5, specification: 6, elsewhere: 7, order: 8, trueish: 9, _x: 10, 'žltý': 11, items: [{ name: 'A' }, { name: 'B' }], user: { name: 'X', no: 5 } };
}

function run(macro, model) {
	try {
		return NEWMACRO(macro)(model || create(), HELPERS);
	} catch (e) {
		return e.message;
	}
}

function check(macro, expected) {
	let value = JSON.stringify(run(macro));
	expected = JSON.stringify(expected);
	Test.print(macro.replace(/\n/g, ' ↵ ').substring(0, 70), value === expected ? null : ('Expected: ' + expected + ', found: ' + value));
}

function equal(name, value, expected) {
	Test.print(name, value === expected ? null : ('Expected: ' + expected + ', found: ' + value));
}

Test.push('Macros: expressions', function(next) {

	check('RETURN a + b', 3);
	check('RETURN 1 + a', 2);
	check('RETURN a+b*age', 41);
	check('RETURN (a + b) * 2 - -1', 7);
	check('RETURN -a', -1);
	check('RETURN 1.5 + a % 2', 2.5);
	check('RETURN User.NAME + " = " + a', 'X = 1');
	check('RETURN user.no', 5);
	check('RETURN items[0].name + items[a].name + items.length', 'AB2');
	check('RETURN [a, "x", []]', [1, 'x', []]);
	check('RETURN { "Key": a, name: { ok: YES } }', { Key: 1, name: { ok: true } });
	check('RETURN age > 10 ? "yes, old" : "young"', 'yes, old');

	for (let key of ['wifi', 'specification', 'elsewhere', 'order', 'trueish', '_x', 'žltý', 'f', 'x'])
		check('RETURN ' + key, create()[key]);

	check('RETURN join("1", "1,5", "TRUE", "NO", "text")', '1|1.5|true|false|text');
	check('RETURN join(",", ".", "1.2.3", "a;b", "//", "")', ',|.|1.2.3|a;b|//|');
	check('RETURN join(\'say "hi"\', "it\'s", "a\\"b", "a\\nb")', 'say "hi"|it\'s|a"b|a\nb');
	check('RETURN join(TRUE, no, OK, null)', 'true|false|true|');

	check('#x=5\nRETURN #x', 5);
	check('#a = 1; #b = 2; #a += 2\nRETURN #a+#b', 5);
	check('// a; "\nRETURN a // b; c\r\n', 1);
	check('RETURN join(\n\ta, // first\n\tb\n)', '1|2');
	check('', undefined);

	let model = create();
	NEWMACRO('zzz = 5\nuser.name = "Y"\na++')(model, HELPERS);
	equal('assigning', [model.zzz, model.user.name, model.a, typeof(zzz)].join(), '5,Y,2,undefined');

	next();
});

Test.push('Macros: conditions and helpers', function(next) {

	check('IF modified > 5\nRETURN notify()\nELSE IF diff > 1\nRETURN elsewhere\nELSE\nRETURN "none"\nFI', 'Peter');
	check('IF a > 5\nRETURN 1\nELSE IF diff = 2 AND name = "Peter"\nRETURN elsewhere\nELSE\nRETURN 3\nFI', 7);
	check('IF a > 5\nRETURN 1\nELSE\nRETURN 3\nFI', 3);
	check('IF(age => 20)\nIF (a = 2) OR (b = 2)\nRETURN 1\nFI\nFI', 1);
	check('if age <> 20\nreturn 1\nfi\nreturn 2', 2);
	check('IF age > 10 RETURN 5 FI', 5);
	check('IF age > 100; RETURN 1; ELSE; RETURN 2; FI', 2);
	check('IF !flag || a == 1 && b != 1 RETURN 1 FI', 1);
	check('IF flag = YES\nRETURN 1\nFI', 1);

	check('RETURN SUM(sum(a, b), one())', 4);
	check('RETURN sum (a, b)', 3);

	NEWMACRO('#x = load(a)\nIF #x > 1\nRETURN sum(load(a), load(b)) * 2\nFI', false, true)(create(), HELPERS).then(function(value) {
		equal('async helpers', value, 60);
		next();
	});
});

Test.push('Macros: errors', function(next) {
	check('a = 1\nIF a > 0\nRETURN 1', 'Macro (line 2): Missing "FI"');
	check('a = 1\nFI', 'Macro (line 2): Unexpected "fi"');
	check('\nRETURN a +', 'Macro (line 2): Expression is not complete');
	check('RETURN a b', 'Macro (line 1): Unexpected "b"');
	check('RETURN sum(a, b', 'Macro (line 1): Missing ")"');
	check('RETURN "a', 'Macro (line 1): Text is not closed');
	check('/*\n\n*/ RETURN a.b()', 'Macro (line 3): Method "b()" is not supported, use a helper');
	next();
});

Test.push('Macros: safety', function(next) {

	equal('global variables', run('RETURN f'), 3);
	equal('text in the code', run('RETURN \'"+(typeof(process))+"\''), '"+(typeof(process))+"');

	let errors = [];

	for (let macro of ['name["constructor"]["constructor"]("return 1")()', 'RETURN name["\\x63onstructor"]', 'RETURN name["con" + "structor"]', '#c = "constructor"\nRETURN name[#c]', 'RETURN constructor', 'RETURN constructor("return 1")', 'RETURN __proto__', 'RETURN {}.__proto__', 'RETURN { "__proto__": a }', '#c = "__proto__"\nuser[#c].hack = 1', 'user[["__proto__"]].hack = 1', 'RETURN `${a}`', 'RETURN one()()', 'RETURN (one)(1)', 'RETURN #x()', 'RETURN \\u0067lobal', 'RETURN /a/', 'RETURN () => 1', '} process.exit() {']) {
		let value = run(macro);
		if (typeof(value) !== 'string' || !value.startsWith('Macro'))
			errors.push(macro + ' -> ' + value);
	}

	if ({}.hack)
		errors.push('Modified prototype');

	equal('forbidden code', errors.join(' | '), '');

	// Random combinations can generate only known names
	let parts = ['a', 'IF', 'ELSE', 'FI', 'RETURN', 'constructor', 'process', '"', '\'', '\\', '"x"', '\'"\'', '(', ')', '[', ']', '{', '}', '.', ',', ':', '?', '=', '+', '>', '#', '#b', '1', '@1@', '$', '`', '/', '//', '/*', '*/', '\n', ';', ' ', ' ', 'sum(', '\u2028', 'AND', 'true'];
	let valid = 0;
	let seed = 1;

	for (let i = 0; i < 100000; i++) {

		let macro = '';
		let code;

		for (let j = 0; j < 7; j++) {
			seed = (seed * 48271) % 2147483647;
			macro += parts[seed % parts.length];
		}

		try {
			code = NEWMACRO(macro, true);
		} catch (e) {
			if (!e.message.startsWith('Macro'))
				errors.push(JSON.stringify(macro) + ' -> ' + e.message);
			continue;
		}

		valid++;
		code = code.replace(/^var key=.*\n/, '').replace(/"(?:[^"\\]|\\.)*"/g, '0').replace(/(model|tmp|helpers)\.[a-z0-9_]+/g, '0').replace(/\.call\(model/g, '(0').replace(/\.[a-z][a-z0-9_]*/g, '');

		for (let name of (code.match(/[a-z_$`\\@#][a-z0-9_$]*/gi) || [])) {
			if (!['if', 'else', 'return', 'true', 'key', 'helpers'].includes(name))
				errors.push(JSON.stringify(macro) + ' -> ' + name);
		}
	}

	equal('random inputs', errors.slice(0, 3).join(' | '), '');
	equal('random inputs: some of them are valid', valid > 500, true);

	next();
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
