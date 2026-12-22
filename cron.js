// Total.js Cron utility
// The MIT License
// Copyright 2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ALIASES = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };

const FIELDS = [
	{ name: 'minute', min: 0, max: 59 },
	{ name: 'hour', min: 0, max: 23 },
	{ name: 'day of the month', min: 1, max: 31 },
	{ name: 'month', min: 1, max: 12, names: MONTHS, length: 3 },
	{ name: 'day of the week', min: 0, max: 6, names: DAYS, length: 2 }
];

const REG_NUMBER = /^\d{1,2}$/;
const REG_WHITE = /\s+/;

function invalid(line, message) {
	throw new Error('Invalid CRON "' + line + '": ' + message);
}

function parsevalue(value, field, line) {

	if (REG_NUMBER.test(value)) {
		let number = +value;

		// 7 = Sunday
		if (number >= field.min && (number <= field.max || (number === 7 && field.names === DAYS)))
			return number;

	} else if (field.names && value.length >= field.length) {
		let index = field.names.findIndex(name => name.startsWith(value));
		if (index !== -1)
			return index + field.min;
	}

	invalid(line, 'unexpected value "' + value + '" (' + field.name + ')');
}

// Returns an array of allowed values, "null" means all values
function parsefield(value, field, line) {

	if (value === '*' || value === '?')
		return null;

	let output = [];

	for (let part of value.split(',')) {

		let arr = part.split('/');
		let step = 1;
		let beg = field.min;
		let end = field.max;

		if (arr.length > 2)
			invalid(line, 'unexpected value "' + part + '" (' + field.name + ')');

		if (arr.length === 2) {
			step = REG_NUMBER.test(arr[1]) ? +arr[1] : 0;
			if (!step)
				invalid(line, 'unexpected step "' + arr[1] + '" (' + field.name + ')');
		}

		if (arr[0] !== '*') {
			let range = arr[0].split('-');

			if (range.length > 2)
				invalid(line, 'unexpected value "' + part + '" (' + field.name + ')');

			beg = parsevalue(range[0], field, line);

			if (range.length === 2)
				end = parsevalue(range[1], field, line);
			else if (arr.length === 1)
				end = beg;
		}

		if (beg === 7 && field.names === DAYS) {
			beg = 0;
			if (end === 7)
				end = 0;
		}

		// 22-6: from 22 to 23 and from 0 to 6
		let size = field.max - field.min + 1;
		if (end < beg)
			end += size;

		for (let i = beg; i <= end; i += step)
			output.push((i - field.min) % size + field.min);
	}

	return output;
}

// A parser that returns "function(date)" that returns {Boolean}
exports.make = function(line) {

	// *         = every value
	// */15      = every 15
	// 5/15      = every 15 from 5
	// 1-2       = BETWEEN (22-6 is supported too)
	// 1-10/2    = every 2 BETWEEN 1 and 10
	// 1,2,10-12 = IN
	// mon, jan  = names of days and months
	// @hourly, @daily, @weekly, @monthly, @yearly

	let value = (line == null ? '' : (line + '')).trim().toLowerCase();

	if (!value)
		invalid(line, 'empty value');

	let arr = (ALIASES[value] || value).split(REG_WHITE);
	if (arr.length > FIELDS.length)
		invalid(line, 'expected 5 fields: minute, hour, day of the month, month, day of the week');

	// Missing fields are the same as "*"
	let [minutes, hours, days, months, weekdays] = arr.map((val, index) => parsefield(val, FIELDS[index], line));

	return function(date) {
		return (!minutes || minutes.includes(date.getMinutes()))
			&& (!hours || hours.includes(date.getHours()))
			&& (!days || days.includes(date.getDate()))
			&& (!months || months.includes(date.getMonth() + 1))
			&& (!weekdays || weekdays.includes(date.getDay()));
	};
};
