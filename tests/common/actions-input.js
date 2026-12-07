/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8507;

CONF.$imprint = false;

NEWACTION('Input/read', {
	input: '*name:String',
	action: function($, model) {
		$.callback({ name: model.name, own: Object.prototype.hasOwnProperty.call($, 'input'), payloadown: Object.prototype.hasOwnProperty.call($, 'payload'), same: $.input === model && $.payload === model && $.model === model && $.value === model });
	}
});

NEWACTION('Input/set', {
	input: '*name:String',
	action: function($) {
		var value = { name: 'changed' };
		$.payload = value;
		var a = $.input === value;
		value = { name: 'again' };
		$.input = value;
		$.callback({ payload: a, input: $.payload === value && $.model === value });
	}
});

NEWACTION('Input/forward', {
	input: '*name:String',
	action: function($) {
		ACTION('Input/read').input($).callback($);
	}
});

NEWACTION('Input/forward2', {
	input: '*name:String',
	action: function($) {
		ACTION('Input/read').payload($).callback($);
	}
});

NEWACTION('Input/extend', {
	input: '*name:String',
	extend: 'extended',
	action: function($, model) {
		$.callback(model.name.toUpperCase());
	}
});

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Actions: input', function(next) {

		var arr = [];

		arr.push(function(resume) {
			var caller = ACTION('Input/read', { name: 'a' });
			Test.print('ACTION().input() and ACTION().payload() are methods', typeof(caller.input) === 'function' && typeof(caller.payload) === 'function' && caller.input === caller.payload ? null : 'input: ' + typeof(caller.input) + ', payload: ' + typeof(caller.payload));
			caller.callback(function(err, response) {
				Test.print('ACTION(name, data)', !err && response && response.name === 'a' ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				Test.print('$.input is a property, $.payload/$.model/$.value are getters', response && response.own && !response.payloadown && response.same ? null : 'Unexpected response: ' + JSON.stringify(response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/read', { name: 'a' }).input({ name: 'b' }).callback(function(err, response) {
				Test.print('ACTION().input(data)', !err && response && response.name === 'b' ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/read', { name: 'a' }).payload({ name: 'c' }).callback(function(err, response) {
				Test.print('ACTION().payload(data)', !err && response && response.name === 'c' ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/set', { name: 'a' }).callback(function(err, response) {
				Test.print('$.payload and $.input setters', !err && response && response.payload && response.input ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/forward', { name: 'd' }).callback(function(err, response) {
				Test.print('ACTION().input($)', !err && response && response.name === 'd' ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/forward2', { name: 'e' }).callback(function(err, response) {
				Test.print('ACTION().payload($)', !err && response && response.name === 'e' ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/extend', { name: 'f' }).callback(function(err, response) {
				Test.print('Action with "extend"', !err && response && response.name === 'f' && response.extended === 'F' ? null : 'Unexpected response: ' + JSON.stringify(err || response));
				resume();
			});
		});

		arr.push(function(resume) {
			ACTION('Input/read', {}).callback(function(err) {
				Test.print('Validation of the input', err ? null : 'Expected an error');
				resume();
			});
		});

		arr.async(next);
	});

	Test.run();
});
