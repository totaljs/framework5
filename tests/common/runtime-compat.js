/* eslint-disable */

// The framework runs on Node.js and Bun
// Bun accepts only "UTC" (uppercase) in "process.env.TZ": with "utc" the dates stayed in the local time zone
// Each check runs in a child process with the same runtime ("process.execPath") and a local time zone in "TZ"

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Child = require('child_process');
const Path = require('path');

const INDEX = Path.join(__dirname, '../../index.js');

// Runs "code" after loading the framework ("before" runs first) and returns its JSON output
function run(code, before, cwd) {
	var res = Child.spawnSync(process.execPath, ['-e', (before || '') + 'require(' + JSON.stringify(INDEX) + ');' + code], { cwd: cwd, timeout: 10000, killSignal: 'SIGKILL', encoding: 'utf8', env: Object.assign({}, process.env, { TZ: 'Europe/Madrid' }) });
	try {
		return JSON.parse(res.stdout);
	} catch (e) {
		return res.stdout + res.stderr;
	}
}

const HOURS = 'new Date("2026-12-19T09:00:00Z").getHours()';

Test.push('Runtime compatibility', function(next) {

	var output = run('process.stdout.write(JSON.stringify({ tz: process.env.TZ, hours: ' + HOURS + ' }));process.exit(0);');
	Test.print('The default time zone is UTC', output.tz === 'UTC' && output.hours === 9 ? null : output);

	output = run('F.loadconfig("$timezone : utc");process.stdout.write(JSON.stringify({ tz: process.env.TZ, hours: ' + HOURS + ' }));process.exit(0);');
	Test.print('"$timezone : utc" in the config is UTC', output.tz === 'UTC' && output.hours === 9 ? null : output);

	output = run('F.loadconfig("$timezone : Europe/London");process.stdout.write(JSON.stringify({ tz: process.env.TZ, hours: ' + HOURS + ' }));process.exit(0);');
	Test.print('Another time zone in the config is kept', output.tz === 'Europe/London' && output.hours === 9 ? null : output);

	output = run('F.loadconfig("$timezone : America/New_York");process.stdout.write(JSON.stringify({ tz: process.env.TZ, hours: ' + HOURS + ' }));process.exit(0);');
	Test.print('A time zone with an offset', output.tz === 'America/New_York' && output.hours === 4 ? null : output);

	// "bun build --compile" has no files on the disk: the path of the framework must not need "require.resolve()"
	Test.print('The path of the framework', CONF.$total5 === Path.dirname(INDEX) ? null : CONF.$total5);

	// A binary of "bun build --compile" has its files next to the executable, wherever it's started from (a service starts in another directory)
	var directory = 'process.stdout.write(JSON.stringify({ directory: F.directory }));process.exit(0);';
	var same = (a, b) => Path.resolve(a).toLowerCase() === Path.resolve(b).toLowerCase();
	var bunfs = process.platform === 'win32' ? 'B:/~BUN/root/app.exe' : '/$bunfs/root/app';
	output = run(directory, 'process.argv[1] = ' + JSON.stringify(bunfs) + ';', Path.join(__dirname, '..'));
	Test.print('A binary of "bun build --compile" works in the directory of the executable', output.directory && same(output.directory, Path.dirname(process.execPath)) ? null : output);

	output = run(directory, '', Path.join(__dirname, '..'));
	Test.print('A script works in the current directory', output.directory && same(output.directory, Path.join(__dirname, '..')) ? null : output);

	next();
});

Test.run();
