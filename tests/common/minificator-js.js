/* eslint-disable */
require('../../index');
require('../../test');

// Checks the JavaScript minificator: ends of statements, regular expressions, templates and joining of variables

const Fs = require('fs');
const Path = require('path');
const Vm = require('vm');

CONF.$imprint = false;

function equal(name, value, expected) {
	Test.print(name, value === expected ? null : 'Expected ' + JSON.stringify(expected) + ', but got ' + JSON.stringify(value));
}

function js(name, input, expected) {
	equal(name, U.minify_js(input), expected);
}

// Ends of statements
js('New line: calls', 'var a = 1\nfoo()\nbar()\n', 'var a=1\nfoo()\nbar()');
js('New line: let and const', 'let a = 1\nlet b = 2\nconst c = () => {\n\ta()\n}\nconst d = 3', 'let a=1\nlet b=2\nconst c=()=>{a()}\nconst d=3');
js('New line: class fields', 'class A {\n\tx = 1\n\t#y = 2\n}', 'class A{x=1\n#y=2}');
js('New line: return', 'function f() {\n\treturn\n\t(1)\n}', 'function f(){return\n(1)}');
js('New line: ++', 'a\n++b\nc--\nd', 'a\n++b\nc--\nd');
js('New line: continuing', 'a\n\t.b()\n\t.c(1,\n\t2)\n\t+ d;', 'a.b().c(1,2)+d;');
js('New line: comment', 'a() // x\nb() /* x\n*/ c()', 'a()\nb()\nc()');
js('New line: strings', '\'use strict\'\nvar a = \'x\'\nb()', '\'use strict\'\nvar a=\'x\'\nb()');

// Separators
js('Operators', 'a = b + +c - -d + ++e - --f + g++ + ++h;', 'a=b+ +c- -d+ ++e- --f+g++ + ++h;');
js('Numbers', 'a = 1 .toString() + 1.5.toFixed(1) + .5;', 'a=1 .toString()+1.5.toFixed(1)+.5;');
js('Words', 'if ( typeof a === "x" && b in c ) return  new  D( );', 'if(typeof a==="x"&&b in c)return new D();');

// Regular expressions
js('RegExp: after return', 'function f(s) {\n\treturn /[\'"]/.test(s);\n}\nvar x = 1;', 'function f(s){return/[\'"]/.test(s)}\nvar x=1;');
js('RegExp: class and flags', 'a = b.replace(/[/]"/g, "").split( /  \\/ "/ );  if (a) /x  y/.test(b);', 'a=b.replace(/[/]"/g,"").split(/  \\/ "/);if(a)/x  y/.test(b);');
js('RegExp: division', 'a = (b + c) / 2 / d; e = f[0] / g / 1;', 'a=(b+c)/2/d;e=f[0]/g/1;');

// Templates
js('Template', 'a = `x  ${ b ? `y  ${ c + 1 }` : \'}\' }  // z\n  `;  d = { a : 1 };', 'a=`x  ${b?`y  ${c+1}`:\'}\'}  // z\n  `;d={a:1};');
js('Strings', 'a = "it\'s  /* x */  // y"; b = \'\\\'  "\';', 'a="it\'s  /* x */  // y";b=\'\\\'  "\';');

// Joining of variables
js('Variables: joined', 'var a = 1;\nvar b = function() { var c; var d = 2; return d; };\nvar e;', 'var a=1,b=function(){var c,d=2;return d},e;');
js('Variables: another statement', 'var a = 1\nfoo();\nvar b = 2;\nbar();\nvar c;', 'var a=1\nfoo();var b=2;bar();var c;');
js('Variables: condition', 'if (x) var a = 1; var b = 2;', 'if(x)var a=1;var b=2;');
js('Semicolons', 'function f() { for (;;); }\nfunction g() { if (a) b; else; }\nfunction h() { while (a()); }', 'function f(){for(;;);}\nfunction g(){if(a)b;else;}\nfunction h(){while(a());}');

// The view engine markup
js('View engine markup', 'var a = @{json(model, \'x\')};\nvar b = \'@(It is)\';', 'var a=@{json(model,\'x\')},b=\'@(It is)\';');

// The result must be valid, a broken result is replaced with the original code
js('Fallback', 'class A {\n\tx\n\t[y] = 1\n}', 'class A {\n\tx\n\t[y] = 1\n}');
js('Empty', '', '');
js('Hashbang', '#!/usr/bin/env node\nvar a = 1;', '#!/usr/bin/env node\nvar a=1;');

// Sources of the framework
var root = Path.join(__dirname, '../../');
var broken = [];
for (let name of Fs.readdirSync(root)) {
	if (name.endsWith('.js')) {
		let body = Fs.readFileSync(Path.join(root, name), 'utf8');
		let output = U.minify_js(body);
		try {
			new Vm.Script(output);
			if (output === body)
				broken.push(name);
		} catch (e) {
			broken.push(name + ': ' + e.message);
		}
	}
}

equal('Sources of the framework', broken.join(', '), '');
process.exit(0);
