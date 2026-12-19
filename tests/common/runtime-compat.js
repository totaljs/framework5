/* eslint-disable */

// The framework runs on Node.js and Bun
// Bun accepts only "UTC" (uppercase) in "process.env.TZ": with "utc" the dates stayed in the local time zone
// Each check runs in a child process with the same runtime ("process.execPath") and a local time zone in "TZ"

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Child = require('child_process');
const Path = require('path');

const INDEX = Path.join(__dirname, '../../index.js');

// Runs "code" after loading the framework and returns its JSON output
function run(code) {
	var res = Child.spawnSync(process.execPath, ['-e', 'require(' + JSON.stringify(INDEX) + ');' + code], { timeout: 10000, killSignal: 'SIGKILL', encoding: 'utf8', env: Object.assign({}, process.env, { TZ: 'Europe/Madrid' }) });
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

	next();
});

Test.run();
