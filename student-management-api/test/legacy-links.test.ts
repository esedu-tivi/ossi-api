// Converting the old OSSI's links in theme and project texts (issue #77).
import { after, test } from 'node:test';
import assert from 'node:assert';
import { convertLegacyLinks, type LinkTargets } from '../src/legacy-ossi/links.js';

const targets: LinkTargets = {
  project: id => (id === 816 ? 12 : 'Projektia "Word" ei ole OSSI 2:ssa. Tuo se ensin.'),
  theme: id => (id === 5 ? 31 : 'Teema ei löydy vanhasta OSSIsta.'),
};

after(() => { delete process.env.LEGACY_OSSI_API_URL; });

test('HTML links to old projects and themes become OSSI 2 links', () => {
  const result = convertLegacyLinks(
    '<p><a href="/projects/details/816" target="_blank">#816 Word</a> ja <a href="/themes/details/5">Teema</a></p>', targets);
  assert.strictEqual(result.text, '<p><a href="/projects/12" target="_blank">#816 Word</a> ja <a href="/themes/31">Teema</a></p>');
  assert.strictEqual(result.converted, 2);
  assert.deepStrictEqual(result.unresolved, []);
});

test('Markdown links are converted too', () => {
  const result = convertLegacyLinks('Katso [Word](/projects/details/816) ja [teema](/themes/details/5/).', targets);
  assert.strictEqual(result.text, 'Katso [Word](/projects/12) ja [teema](/themes/31).');
});

test('a link without a match is left as it is and reported', () => {
  const result = convertLegacyLinks('<p><a title="x" href="/projects/details/817">#817 <strong>Excel</strong></a></p>', targets);
  assert.strictEqual(result.text, '<p><a title="x" href="/projects/details/817">#817 <strong>Excel</strong></a></p>');
  assert.deepStrictEqual(result.unresolved, [{ href: '/projects/details/817', text: '#817 Excel', reason: 'Projektia "Word" ei ole OSSI 2:ssa. Tuo se ensin.' }]);
});

test('full addresses of the old OSSI are converted, other sites are not', () => {
  process.env.LEGACY_OSSI_API_URL = 'https://ossi.esedu.fi/api/sisalto';
  const result = convertLegacyLinks(
    '<a href="https://ossi.esedu.fi/projects/details/816">a</a> <a href="https://muu.fi/projects/details/816">b</a> <a href="https://esedu.fi">c</a>', targets);
  assert.strictEqual(result.text, '<a href="/projects/12">a</a> <a href="https://muu.fi/projects/details/816">b</a> <a href="https://esedu.fi">c</a>');
});

test('converted text is not changed again', () => {
  const once = convertLegacyLinks('<a href="/projects/details/816">a</a>', targets).text;
  const twice = convertLegacyLinks(once, targets);
  assert.deepStrictEqual([twice.text, twice.converted], [once, 0]);
});
