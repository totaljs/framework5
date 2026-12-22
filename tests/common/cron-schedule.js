/* eslint-disable */
require('../../index');
require('../../test');

// CRON(): expressions and executing according to the clock
const Cron = require('../../cron');
const MINUTE = 60000;

function equal(name, value, expected) {
	value = JSON.stringify(value);
	expected = JSON.stringify(expected);
	Test.print(name, value === expected ? null : ('Expected: ' + expected + ', found: ' + value));
}

function matches(line, from, to, fn) {
	let check = Cron.make(line);
	let output = [];
	for (let i = from; i <= to; i++)
		check(fn(i)) && output.push(i);
	return output.join();
}

const minutes = (line, expected) => equal(line, matches(line, 0, 59, i => new Date(2026, 0, 5, 0, i)), expected);
const hours = (line, expected) => equal(line, matches(line, 0, 23, i => new Date(2026, 0, 5, i, 0)), expected);
const months = (line, expected) => equal(line, matches(line, 1, 12, i => new Date(2026, i - 1, 1, 0, 0)), expected);

// 4. 1. 2026 = Sunday, it returns 0 - 6
const weekdays = (line, expected) => equal(line, matches(line, 0, 6, i => new Date(2026, 0, 4 + i, 0, 0)), expected);

Test.push('CRON: expressions', function(next) {

	minutes('*/15 * * * *', '0,15,30,45');
	minutes('5/20 * * * *', '5,25,45');
	minutes('0-30/10 * * * *', '0,10,20,30');
	minutes('*/20,7 * * * *', '0,7,20,40');
	minutes(' 1,2,10-12\t*  * * * ', '1,2,10,11,12');
	minutes('58-1 * * * *', '0,1,58,59');
	minutes('@hourly', '0');

	hours('0 22-6/2 * * *', '0,2,4,6,22');
	hours('0 8-18/5 * * *', '8,13,18');
	hours('@daily', '0');

	weekdays('0 0 * * 7', '0');
	weekdays('0 0 * * 5-7', '0,5,6');
	weekdays('0 0 * * Fr-Mo', '0,1,5,6');
	weekdays('0 0 * * mon,Wednesday', '1,3');
	weekdays('@weekly', '0');

	months('0 0 1 jan,sep *', '1,9');
	months('0 0 1 mar-june *', '3,4,5,6');
	months('0 0 1 11-2 *', '1,2,11,12');
	months('@yearly', '1');

	// Both days must match
	equal('0 0 13 * fri', [Cron.make('0 0 13 * fri')(new Date(2026, 1, 13)), Cron.make('0 0 13 * fri')(new Date(2026, 0, 13))], [true, false]);

	let errors = [];

	for (let line of ['', null, '60 * * * *', '0 24 * * *', '0 0 0 * *', '0 0 * 13 *', '0 0 * * 8', '*/0 * * * *', '*/x * * * *', 'abc * * * *', '1- * * * *', '1-2-3 * * * *', '1,,2 * * * *', '-5 * * * *', '* * * * * *', '0 0 * ja *', '@reboot']) {
		try {
			CRON(line, NOOP);
			errors.push(line);
		} catch (e) {
			if (!e.message.startsWith('Invalid CRON'))
				errors.push(line + ': ' + e.message);
		}
	}

	equal('Invalid expressions', errors, []);
	equal('Invalid expressions are not registered', F.crons.length, 0);
	next();
});

Test.push('CRON: executing', function(next) {

	let output = [];
	let errors = [];
	let time = new Date(2026, 0, 5, 10, 0, 0).getTime();
	let error = F.error;

	F.error = (err, name) => errors.push(err.message + ' / ' + name);

	// Simulates the timer
	let tick = function(ms) {
		time += ms;
		global.NOW = new Date(time);
		F.cronservice();
	};

	let cron = function(line, fn) {
		let obj = CRON(line, fn);
		obj.minute = 0;
		return obj;
	};

	let flush = () => output.splice(0).join();

	F.internal.cron = Math.floor(time / MINUTE);

	// 30 days with a delayed timer
	let count = 0;
	let daily = 0;

	cron('* * * * *', () => count++);
	cron('0 3 * * *', () => daily++);

	let end = time + 30 * 24 * 60 * MINUTE;
	while (time < end)
		tick(5001);

	equal('Every minute in 30 days', count, 30 * 24 * 60);
	equal('Every day in 30 days', daily, 30);

	F.crons.length = 0;
	time = new Date(2026, 2, 5, 10, 0, 1).getTime();
	F.internal.cron = Math.floor(time / MINUTE);

	let a = cron('* * * * *', function() {
		output.push('a');
		a.remove();
		c.remove();
	});

	cron('* * * * *', () => output.push('b'));
	let c = cron('* * * * *', () => output.push('c'));

	tick(5000);
	equal('Nothing in the same minute', flush(), '');
	tick(MINUTE);
	equal('remove() in the handler', flush(), 'a,b');

	F.crons.length = 0;
	cron('* * * * *', () => { throw new Error('sync'); });
	cron('* * * * *', async () => { throw new Error('async'); });
	cron('* * * * *', () => output.push('next'));
	tick(MINUTE);
	equal('Error in the handler', flush(), 'next');

	F.crons.length = 0;
	cron('* * * * *', function() {
		output.push('a');
		F.crons.length < 2 && cron('* * * * *', () => output.push('new'));
	});

	tick(MINUTE);
	equal('CRON added in the handler', flush(), 'a');
	tick(MINUTE);
	equal('CRON added in the handler: the next minute', flush(), 'a,new');

	F.crons.length = 0;
	time = new Date(2026, 2, 5, 11, 0, 1).getTime();
	F.internal.cron = Math.floor(time / MINUTE);
	cron('* * * * *', () => output.push('every'));
	cron('2 11 * * *', () => output.push('missed'));
	cron('10 11 * * *', () => output.push('old'));

	tick(4 * MINUTE);
	equal('Blocked process: once for missed minutes', flush(), 'every,missed');
	tick(-2 * MINUTE);
	tick(MINUTE);
	equal('The clock moved back', flush(), '');
	tick(60 * MINUTE);
	equal('Old minutes are skipped', flush(), 'every');

	setImmediate(function() {
		F.error = error;
		equal('Errors are logged', errors, ['sync / CRON: * * * * *', 'async / CRON: * * * * *']);
		next();
	});
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
