/* eslint-disable */
require('../../index');
require('../../test');

// Lists, tables, code, links and safety of String.markdown()
const parseHTML = require('../../htmlparser').parseHTML;

function md(value, opt) {
	return value.markdown(Object.assign({ wrap: false, linetag: '' }, opt));
}

function check(name, value, expected) {
	Test.print(name, value === expected ? null : ('Expected: ' + expected + ', found: ' + value));
}

// Returns text of all cells: "a,b;c,d"
function table(value) {
	return parseHTML(md(value)).find('tr').map(tr => tr.children.filter(n => n.tagName !== 'TEXT').map(n => n.text()).join()).join(';');
}

// Returns a structure of lists: "a(b(c)d)e"
function list(value) {
	let browse = node => node.children.map(n => n.tagName === 'TEXT' ? n.textContent.trim() : n.tagName === 'LI' ? browse(n) : ('(' + browse(n) + ')')).join('');
	return browse(parseHTML(md(value)));
}

function code(value) {
	let el = parseHTML(md(value)).find('pre')[0];
	return el ? el.find('code')[0].text() : null;
}

function events(value) {
	let output = [];
	parseHTML(value.markdown()).browse(function(node) {
		for (let key in node.attrs) {
			if (key.substring(0, 2).toLowerCase() === 'on')
				output.push(key);
		}
	});
	return output;
}

Test.push('Markdown: blocks', function(next) {

	check('list: tabs', list('- a\n\t- b\n\t\t- c\n- d'), '(a(b(c))d)');
	check('list: 2 spaces', list('- a\n  - b\n    - c\n- d'), '(a(b(c))d)');
	check('list: 4 spaces', list('- a\n    - b\n    - c\n- d'), '(a(bc)d)');
	check('list: numbers', list('1. a\n   - b\n2. c'), '(a(b)c)');
	check('list: back to the middle level', list('- a\n  - b\n    - c\n  - d\n- e'), '(a(b(c)d)e)');
	check('list: indented', list('  - a\n  - b\n- c'), '(abc)');
	check('list: tasks', md('- [x] `[x]` [a](/[x])').indexOf('</i> <code>&#91;x]</code> <a href="/&#91;x]">a</a>') !== -1, true);

	let head = '| a | b |\n|---|--:|\n';
	check('table', table(head + '| 1 | 2 |'), 'a,b;1,2');
	check('table: align', md(head + '| 1 | 2 |').indexOf('<td class="right">2</td>') !== -1, true);
	check('table: negative number', table(head + '| -5 | - |'), 'a,b;-5,-');
	check('table: pipe in the code', table(head + '| `x|y` | [z](/a|b) |'), 'a,b;x|y,z');
	check('table: without the last pipe', table('| a | b\n|---|---\n| 1 | 2'), 'a,b;1,2');
	check('table: text behind', /<\/table>\ntext$/.test(md(head + '| 1 | 2 |\ntext')), true);
	check('table: one line', md('| a | b |'), '| a | b |');

	check('code: empty lines', code('```js\n\na\n\n\nb\n```'), '\na\n\n\nb');
	check('code: Windows lines', code('```js\r\na\r\nb\r\n```\r\nc'), 'a\nb');
	check('code: empty', code('```\n```'), '');
	check('code: unclosed', md('```\na').endsWith('a</code></pre></div>'), true);
	check('block: unclosed', md('::: a\nb').endsWith('b</div></div>'), true);

	next();
});

Test.push('Markdown: inline', function(next) {

	check('code: address', md('Use `curl https://a.b/c` now'), 'Use <code>curl https://a.b/c</code> now');
	check('code: other formats', md('`![a](b)` `:smile:` `{a}(b)` `[a](b)` `**a**`'), '<code>![a](b)</code> <code>:smile:</code> <code>{a}(b)</code> <code>[a](b)</code> <code>**a**</code>');
	check('format: words', md('**snake_case** and *a~b*'), '<strong>snake_case</strong> and <em>a~b</em>');
	check('format: link', md('[a **b**](/_c_/) **[d](/e_f)**'), '<a href="/_c_/">a <strong>b</strong></a> <strong><a href="/e_f">d</a></strong>');
	check('link: special characters', md('[a](https://a.b/_c_/:abc:/{k}(v)?q=$&)'), '<a href="https://a.b/_c_/:abc:/{k}(v)?q=$&" target="_blank">a</a>');
	check('link: parentheses', md('([a](/b_(c)) and [d](/e))'), '(<a href="/b_(c)">a</a> and <a href="/e">d</a>)');
	check('link: plain address', md('see https://a.b/_c_/d, end'), 'see <a href="https://a.b/_c_/d" target="_blank">https://a.b/_c_/d</a>, end');
	check('image: special characters', md('![a](/$&.png)'), '<img src="/$&.png" alt="a" class="img-responsive" border="0" loading="lazy" />');
	check('less-than', md('if a < b and c > d'), 'if a &lt; b and c &gt; d');
	check('tags', md('Array<String> and <a.b>'), 'Array&lt;String&gt; and <a href="http://a.b" target="_blank">a.b</a>');
	check('br', md('a<br>b<br/>c<br />d'), 'a<br />b<br />c<br />d');
	check('headline ID', md('# A <b> `<c>`').substring(0, 21), '<h1 id="a-b-ltc-gt" c');
	check('without formatting', md('`a` **b** [c](/d)', { formatting: false }), '`a` **b** <a href="/d">c</a>');
	check('without links', md('`a` **b** [c](/d)', { links: false }), '<code>a</code> <strong>b</strong> [c](/d)');

	next();
});

Test.push('Markdown: safety', function(next) {

	let errors = [];

	for (let payload of ['![<x onerror=alert(1)//>](y)', '![a](https://x/<x onerror=alert(1) >)', '[![a <x onerror=alert(1) >](y)](z)', '{a}(<x onclick=alert(1) >)', '- ![a](/[x] onerror=alert(1) )', '![`" onerror=alert(1) `](y)'])
		events(payload).length && errors.push(payload);

	check('attributes', errors.join(' | '), '');

	// Random combinations
	let parts = ['[', ']', '(', ')', '](', '![', '<', '>', '"', '\'', '`', '{', '}', '}(', '|', ':', '_', '**', '~', ' ', 'a', 'x onerror=alert(1) ', 'https://a.b/', 'www.a.b', '&', '[x]', '- ', '# ', '\0', '\0' + '0\0', ':abc:', '<br>', 'a@b.sk', '#1', '\n', '| a |\n|--|\n'];
	let seed = 1;

	for (let i = 0; i < 20000; i++) {
		let value = '';
		for (let j = 0; j < 14; j++) {
			seed = (seed * 48271) % 2147483647;
			value += parts[seed % parts.length];
		}
		if (events(value).length)
			errors.push(JSON.stringify(value));
	}

	check('random inputs', errors.slice(0, 3).join(' | '), '');

	for (let value of ['{}(', '{', '{}', '[](', '[', '![a](b) ', '<a> ', ' ', '`a ', '** ', '_a', '(', '[a](', '&lt;', 'https://a.b ', ' https://', '| ', ':a', '~a']) {
		let beg = Date.now();
		(value.repeat(Math.ceil(50000 / value.length)) + 'x)').markdown();
		let duration = Date.now() - beg;
		if (duration > 1000)
			errors.push(value + ': ' + duration + ' ms');
	}

	check('long inputs', errors.join(' | '), '');
	next();
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
