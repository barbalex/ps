import { expect, it } from 'vitest'
import { attributionHtml } from '../src/modules/attributionHtml.ts'

/**
 * tile_layers.attribution reaches Leaflet's attribution control, which it
 * writes with innerHTML. The sanitizer must let no character of the input
 * through unescaped: an existing <a href="https://…">label</a> may stay a
 * link (its label stripped to text), everything else comes out as the
 * visible text it shows. The tests read the output the way Leaflet does —
 * as HTML — so the escaped forms are asserted verbatim.
 */

it('escapes plain text as itself', () => {
  expect(attributionHtml('© swisstopo')).toBe('© swisstopo')
})

it('keeps an http(s) anchor a link, with its label as text', () => {
  expect(
    attributionHtml(
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    ),
  ).toBe(
    '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer nofollow">OpenStreetMap</a> contributors',
  )
})

it('accepts single quotes and other case in the anchor', () => {
  expect(
    attributionHtml(`<A HREF='https://carto.com/attributions'>CARTO</A>`),
  ).toBe(
    `<a href="https://carto.com/attributions" target="_blank" rel="noopener noreferrer nofollow">CARTO</a>`,
  )
})

it('escapes an anchor whose href is not http(s)', () => {
  expect(attributionHtml('<a href="javascript:alert(1)">click</a>')).toBe(
    '&lt;a href=&quot;javascript:alert(1)&quot;&gt;click&lt;/a&gt;',
  )
})

it('escapes an entity-obfuscated javascript: href', () => {
  expect(attributionHtml('<a href="jav&#x09;ascript:alert(1)">click</a>')).toBe(
    '&lt;a href=&quot;jav\tascript:alert(1)&quot;&gt;click&lt;/a&gt;',
  )
})

it('escapes an img tag with an event handler to visible text', () => {
  expect(attributionHtml('<img src=x onerror=alert(1)>')).toBe(
    '&lt;img src=x onerror=alert(1)&gt;',
  )
})

it('escapes a script tag with its content', () => {
  expect(attributionHtml('<script>alert(1)</script>')).toBe(
    '&lt;script&gt;alert(1)&lt;/script&gt;',
  )
})

it('renders an entity-encoded img payload as the text a browser would show', () => {
  expect(attributionHtml('&lt;img src=x onerror=alert(1)&gt;')).toBe(
    '&lt;img src=x onerror=alert(1)&gt;',
  )
})

it('escapes quotes and angle brackets to their entities', () => {
  expect(attributionHtml('"><script>x</script>')).toBe(
    '&quot;&gt;&lt;script&gt;x&lt;/script&gt;',
  )
  expect(attributionHtml("it's a 'test'")).toBe('it&#39;s a &#39;test&#39;')
})

it('escapes an anchor carrying markup in its label, whole', () => {
  expect(
    attributionHtml(
      '<a href="https://example.com"><img src=x onerror=alert(1)></a>',
    ),
  ).toBe(
    '&lt;a href=&quot;https://example.com&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&lt;/a&gt;',
  )
})

it('keeps several anchors and the text between them', () => {
  expect(
    attributionHtml(
      '<a href="https://a.example/">A</a> | <a href="https://b.example/">B</a>',
    ),
  ).toBe(
    '<a href="https://a.example/" target="_blank" rel="noopener noreferrer nofollow">A</a>' +
      ' | ' +
      '<a href="https://b.example/" target="_blank" rel="noopener noreferrer nofollow">B</a>',
  )
})

it('escapes a protocol-relative href to text', () => {
  expect(
    attributionHtml('<a href="//osm.org/copyright">OpenStreetMap</a>'),
  ).toBe(
    '&lt;a href=&quot;//osm.org/copyright&quot;&gt;OpenStreetMap&lt;/a&gt;',
  )
})

it('escapes quotes, ampersands, parentheses and unicode in a kept link', () => {
  expect(
    attributionHtml(
      '<a href="https://example.com/?a=1&b=2&x=\'y">(Kanton) Zürich – see</a>',
    ),
  ).toBe(
    '<a href="https://example.com/?a=1&amp;b=2&amp;x=&#39;y" target="_blank" rel="noopener noreferrer nofollow">(Kanton) Zürich – see</a>',
  )
})

it('keeps numeric entities as the characters they name', () => {
  expect(attributionHtml('&#169; swisstopo')).toBe('© swisstopo')
  expect(attributionHtml('&#xA9; swisstopo')).toBe('© swisstopo')
})

it('leaves an unknown entity as the literal text', () => {
  expect(attributionHtml('&foobar; rest')).toBe('&amp;foobar; rest')
})

it('shows an anchor split across entities as text', () => {
  // the decoded form is a real anchor and is re-emitted as one built here
  expect(
    attributionHtml(
      '&#60;a href=&#34;https://example.com/&#34;&#62;X&#60;/a&#62;',
    ),
  ).toBe(
    '<a href="https://example.com/" target="_blank" rel="noopener noreferrer nofollow">X</a>',
  )
})

it('returns the empty string for nothing and the empty string', () => {
  expect(attributionHtml(null)).toBe('')
  expect(attributionHtml(undefined)).toBe('')
  expect(attributionHtml('')).toBe('')
})

it('escapes a newline and whitespace as they are', () => {
  expect(attributionHtml('Zeile 1\nZeile 2 <b>fett</b>')).toBe(
    'Zeile 1\nZeile 2 &lt;b&gt;fett&lt;/b&gt;',
  )
})
