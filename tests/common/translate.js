/* eslint-disable */

// F.translate() with "@(" that is never closed ended in an endless loop (the whole process was blocked)
// Each check runs in a child process killed after 5 seconds, so a loop fails the test instead of blocking it

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Child = require('child_process');
const Path = require('path');

const INDEX = Path.join(__dirname, '../../index.js');

// Translates "value" in a child process and returns its output or "TIMEOUT"
function translate(language, value) {
	var code = 'require(' + JSON.stringify(INDEX) + ');F.loadresource("es", "T" + "Hello".hash(true).toString(36) + " : Hola");process.stdout.write(JSON.stringify(F.translate(' + JSON.stringify(language) + ', ' + JSON.stringify(value) + ')));process.exit(0);';
	var res = Child.spawnSync(process.execPath, ['-e', code], { timeout: 5000, killSignal: 'SIGKILL', encoding: 'utf8' });
	if (res.signal)
		return 'TIMEOUT';
	try {
		return JSON.parse(res.stdout);
	} catch (e) {
		return res.stdout + res.stderr;
	}
}

Test.push('Translations', function(next) {

	var output = translate('es', '@(Hello) and @(Hello)!');
	Test.print('A translated text', output === 'Hola and Hola!' ? null : output);

	output = translate('es', '@(Hello) and @(Hello');
	Test.print('"@(" without ")" is kept as it is', output === 'Hola and @(Hello' ? null : output);

	output = translate('', 'only @(an unclosed text');
	Test.print('"@(" without ")" without translations', output === 'only @(an unclosed text' ? null : output);

	output = translate('es', '@(f(x)) and @(a @(Hello))');
	Test.print('Nested brackets', output === 'f(x) and a Hola' ? null : output);

	next();
});

Test.run();
