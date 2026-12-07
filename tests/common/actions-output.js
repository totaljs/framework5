/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8508;

CONF.$imprint = false;

NEWACTION('Output/read', {
	input: '*name:String',
	query: 'page:Number',
	action: function($, model) {
		$.callback({ name: model.name });
	}
});

NEWACTION('Output/user', {
	user: true,
	action: function($) {
		$.success();
	}
});

NEWACTION('Output/invalid', {
	action: function($) {
		$.invalid('custom');
	}
});

NEWACTION('Output/second', {
	action: function($) {
		$.success('second');
	}
});

// The event "action"
var events = [];

ON('action', function(caller) {
	var $ = caller.$;
	events.push({ id: $.id, user: $.user ? $.user.name : null, input: caller.options.input });

	// A listener can wrap the handlers of the caller
	if (caller.options.$wrap && !caller.options.$wrapped) {
		let output = caller.options.output;
		caller.options.$wrapped = true;
		caller.options.output = function(err, response) {
			caller.options.$wrap.push(this.id);
			output && output.call(this, err, response);
		};
	}
});

// Calls the action and returns how many times the "output" handler and the callback were called
function call(caller, callback) {
	var output = [];
	var count = 0;
	caller.output(function(err, response) {
		output.push({ id: this.id, err: err, response: response });
	}).callback(function(err, response) {
		count++;
		// The "output" handler must be called before the callback
		var before = output.length;
		setTimeout(() => callback(err, response, output, count, before), 50);
	});
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Actions: output', function(next) {

		var arr = [];

		arr.push(function(resume) {
			events.length = 0;
			call(ACTION('Output/read', { name: 'a' }).user({ name: 'Peter' }), function(err, response, output, count, before) {
				Test.print('Output: a response', !err && count === 1 && before === 1 && output.length === 1 && !output[0].err && output[0].response.name === 'a' && output[0].id === 'Output/read' ? null : 'Unexpected output: ' + JSON.stringify(output));
				Test.print('Event "action": "$" is filled', events.length === 1 && events[0].id === 'Output/read' && events[0].user === 'Peter' && events[0].input && events[0].input.name === 'a' ? null : 'Unexpected events: ' + JSON.stringify(events));
				resume();
			});
		});

		arr.push(function(resume) {
			events.length = 0;
			call(ACTION('Output/read', {}), function(err, response, output, count, before) {
				Test.print('Output: invalid input', err && count === 1 && before === 1 && output.length === 1 && output[0].err === err && output[0].id === 'Output/read' ? null : 'Unexpected output: ' + JSON.stringify(output));
				Test.print('Event "action": invalid input', events.length === 1 && events[0].id === 'Output/read' ? null : 'Unexpected events: ' + JSON.stringify(events));
				resume();
			});
		});

		arr.push(function(resume) {
			call(ACTION('Output/read', { name: 'a' }).query({ page: 'x' }), function(err, response, output, count, before) {
				// "page" is converted to a number, so the query is valid
				Test.print('Output: query', count === 1 && before === 1 && output.length === 1 ? null : 'Unexpected output: ' + JSON.stringify(output));
				resume();
			});
		});

		arr.push(function(resume) {
			call(ACTION('Output/user'), function(err, response, output, count, before) {
				Test.print('Output: unauthorized', err && count === 1 && before === 1 && output.length === 1 && output[0].err === err && output[0].id === 'Output/user' ? null : 'Unexpected output: ' + JSON.stringify(output));
				resume();
			});
		});

		arr.push(function(resume) {
			call(ACTION('Output/invalid'), function(err, response, output, count, before) {
				Test.print('Output: $.invalid()', err && count === 1 && before === 1 && output.length === 1 && output[0].err === err ? null : 'Unexpected output: ' + JSON.stringify(output));
				resume();
			});
		});

		arr.push(function(resume) {
			call(ACTION('Output/notfound'), function(err, response, output, count, before) {
				Test.print('Output: action not found', err && count === 1 && before === 1 && output.length === 1 && output[0].err === err ? null : 'Unexpected output: ' + JSON.stringify(output));
				resume();
			});
		});

		arr.push(function(resume) {
			events.length = 0;
			call(ACTION('Output/second Output/read (response)', { name: 'b' }), function(err, response, output, count, before) {
				Test.print('Output: chained actions', !err && count === 1 && output.length === 2 && output[0].id === 'Output/second' && output[1].id === 'Output/read' && response.name === 'b' ? null : 'Unexpected output: ' + JSON.stringify(output));
				Test.print('Event "action": chained actions', events.length === 2 && events[0].id === 'Output/second' && events[1].id === 'Output/read' ? null : 'Unexpected events: ' + JSON.stringify(events));
				resume();
			});
		});

		arr.push(function(resume) {
			// The second action is refused, the first one is done
			call(ACTION('Output/second Output/read (response)', {}), function(err, response, output, count, before) {
				Test.print('Output: chained actions with invalid input', err && count === 1 && output.length === 2 && !output[0].err && output[1].err === err && output[1].id === 'Output/read' ? null : 'Unexpected output: ' + JSON.stringify(output));
				resume();
			});
		});

		arr.push(function(resume) {
			var wrap = [];
			var caller = ACTION('Output/read', {});
			caller.options.$wrap = wrap;
			call(caller, function(err, response, output, count) {
				Test.print('Event "action": a listener can wrap handlers', err && count === 1 && wrap.length === 1 && wrap[0] === 'Output/read' && output.length === 1 ? null : 'Unexpected output: ' + JSON.stringify(wrap) + ' ' + JSON.stringify(output));
				resume();
			});
		});

		arr.push(function(resume) {
			// Without the handler
			ACTION('Output/read', {}).callback(function(err) {
				Test.print('Without the "output" handler', err ? null : 'Expected an error');
				resume();
			});
		});

		arr.async(next);
	});

	Test.run();
});
