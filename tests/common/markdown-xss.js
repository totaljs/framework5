/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8506;

CONF.$imprint = false;

function md(value) {
	return value.markdown({ wrap: false, linetag: '' });
}

// Returns HTML attributes of all tags
function attributes(html) {
	var output = [];
	html.replace(/<[a-z]+\s([^>]*)>/gi, function(text, attrs) {
		attrs.replace(/([a-z-]+)="[^"]*"/gi, function(text, name) {
			output.push(name.toLowerCase());
			return '';
		});
		return '';
	});
	return output;
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Test.push('Markdown', function(next) {

		var errors = [];

		// Attributes can't be added via a quote
		var payloads = [
			'[click](https://a.com" onmouseover="alert(1))',
			'![a" onerror="alert(1)](missing.png)',
			'![a](x" onerror="alert(1))',
			'[![a" onerror="alert(1)](a.png)](https://a.com" onclick="alert(1))',
			'text <https://a.com" onmouseover="alert(1)> text',
			'{word}(type" onmouseover="alert(1)',
			'```js" onmouseover="alert(1)\ncode\n```',
			'[a](info@totaljs.com" onclick="alert(1))'
		];

		for (let payload of payloads) {
			let html = md(payload);
			let attrs = attributes(html);
			for (let attr of attrs) {
				if (attr.substring(0, 2) === 'on') {
					errors.push(payload);
					break;
				}
			}
		}

		Test.print('A quote does not create a new attribute', errors.length ? errors.join(' | ') : null);

		// Unsafe schemes
		errors = [];

		for (let payload of ['[a](javascript:alert(1))', '[a](JavaScript:alert(1))', '[a]( javascript:alert(1))', '[a](java\tscript:alert(1))', '[a](javascript&colon;alert(1))', '[a](javascript&#58;alert(1))', '[a](&#106;avascript:alert(1))', '[a](vbscript:msgbox)', '[a](data:text/html;base64,PHNjcmlwdD4=)', '[![a](a.png)](javascript:alert(1))', '[a](ftp://domain.com/file)']) {
			let html = md(payload);
			if (html.indexOf('<a href="#"') === -1)
				errors.push(payload + ' -> ' + html);
		}

		for (let payload of ['![a](javascript:alert(1))', '![a](data:text/html;base64,PHNjcmlwdD4=)']) {
			let html = md(payload);
			if (html.indexOf('<img src="#"') === -1)
				errors.push(payload + ' -> ' + html);
		}

		Test.print('Unsafe schemes are replaced', errors.length ? errors.join(' | ') : null);

		// Common links and images work as before
		errors = [];

		var samples = {
			'[a](https://www.totaljs.com/?a=1&b=2#x)': '<a href="https://www.totaljs.com/?a=1&b=2#x" target="_blank">a</a>',
			'[a](http://www.totaljs.com)': '<a href="http://www.totaljs.com" target="_blank">a</a>',
			'[a](www.totaljs.com)': '<a href="https://www.totaljs.com" target="_blank">a</a>',
			'[a](/docs/page.html?q="x")': '<a href="/docs/page.html?q=&quot;x&quot;">a</a>',
			'[a](page.html)': '<a href="page.html">a</a>',
			'[a](#anchor)': '<a href="#anchor">a</a>',
			'[a](?page=2)': '<a href="?page=2">a</a>',
			'[a](//cdn.totaljs.com/x.js)': '<a href="//cdn.totaljs.com/x.js">a</a>',
			'[a](info@totaljs.com)': '<a href="mailto:info@totaljs.com" rel="nofollow">a</a>',
			'[a](mailto:info@totaljs.com)': '<a href="mailto:info@totaljs.com">a</a>',
			'[a](tel:+421903163302)': '<a href="tel:+421903163302">a</a>',
			'[a](@nofollow)': '<a href="@nofollow" rel="nofollow">a</a>',
			'[1](#1)': '<sup data-id="1" class="markdown-footnote">1</sup>',
			'![alt](/img/a.png)': '<img src="/img/a.png" alt="alt" class="img-responsive" border="0" loading="lazy" />',
			'![+alt "quoted"](https://cdn.com/a.png)': '<img src="https://cdn.com/a.png" alt="alt &quot;quoted&quot;" border="0" loading="lazy" />',
			'![a](data:image/png;base64,AAAA)': '<img src="data:image/png;base64,AAAA" alt="a" class="img-responsive" border="0" loading="lazy" />',
			'[![a](/a.png)](https://totaljs.com)': '<a href="https://totaljs.com" target="_blank"><img src="/a.png" alt="a" class="img-responsive" border="0" loading="lazy" /></a>',
			'<https://www.totaljs.com>': '<a href="https://www.totaljs.com" target="_blank">https://www.totaljs.com</a>',
			'{keyword}(type)': '<span class="markdown-keyword" data-type="type">keyword</span>',
			'He said "hello" and **bold** `code "x"`': 'He said "hello" and <strong>bold</strong> <code>code "x"</code>'
		};

		for (let key in samples) {
			let html = md(key);
			if (html !== samples[key])
				errors.push(key + ' -> ' + html);
		}

		Test.print('Common links and images', errors.length ? errors.join(' | ') : null);
		next();
	});

	Test.run();
});
