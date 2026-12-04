<?php

namespace App\Services\Crawler;

use DOMDocument;
use DOMElement;
use DOMNodeList;
use DOMXPath;

/**
 * Minimal jQuery-ish facade over DOMDocument/DOMXPath — the exact selector
 * subset the page auditors use (tag, tag[attr], [attr], [attr=v], [attr^=p],
 * [attr~=w], comma lists, ":not([attr])", one optional combinator like
 * "head script[src]"). Anything richer must be expressed as multiple calls.
 */
final class HtmlParser
{
    /** @var DOMDocument */
    public DOMDocument $dom;

    /** @var DOMXPath */
    private DOMXPath $xpath;

    public function __construct(string $html)
    {
        $this->dom = new DOMDocument('1.0', 'UTF-8');
        $this->dom->preserveWhiteSpace = false;
        $prev = libxml_use_internal_errors(true);
        $this->dom->loadHTML('<?xml encoding="utf-8" ?>' . $html, LIBXML_NOERROR | LIBXML_NOWARNING | LIBXML_NONET);
        libxml_clear_errors();
        libxml_use_internal_errors($prev);
        $this->xpath = new DOMXPath($this->dom);
        foreach ($this->xpath->query('//processing-instruction()') ?: [] as $pi) {
            $pi->parentNode?->removeChild($pi); // drop the encoding PI we injected
        }
    }

    /** @return array<int, DOMElement> */
    public function elements(string $selectorList, ?DOMElement $context = null): array
    {
        $queries = [];
        foreach (array_filter(array_map('trim', explode(',', $selectorList))) as $selector) {
            $queries[] = $this->selectorToXPath($selector, $context !== null);
        }
        if ($queries === []) { return []; }
        $out = [];
        // XPath union preserves document order and does not double-count matching elements.
        foreach ($this->xpath->query(implode(' | ', $queries), $context) ?: [] as $node) {
            if ($node instanceof DOMElement) { $out[] = $node; }
        }
        return $out;
    }

    public function count(string $selectorList): int
    {
        return count($this->elements($selectorList));
    }

    public function text(DOMElement $el): string
    {
        return trim($el->textContent ?? '');
    }

    /** Text for readability, keywords and content hashes; not inline script or stylesheet source. */
    public function bodyText(): string
    {
        $parts = [];
        foreach ($this->xpath->query('//body//text()[not(ancestor::script or ancestor::style or ancestor::template or ancestor::noscript)]') ?: [] as $text) {
            $parts[] = $text->nodeValue;
        }
        return trim(preg_replace('/\s+/u', ' ', implode(' ', $parts)) ?? '');
    }

    /** Attribute or null when absent (mirrors cheerio's undefined). */
    public function attr(DOMElement $el, string $name): ?string
    {
        return $el->hasAttribute($name) ? $el->getAttribute($name) : null;
    }

    public function innerHtml(DOMElement $el): string
    {
        $html = '';
        foreach ($el->childNodes as $child) {
            $html .= $this->dom->saveHTML($child);
        }
        return $html;
    }

    /** Ancestor search (the only shape rules use is closest('label')). */
    public function closest(DOMElement $el, string $tag): ?DOMElement
    {
        $node = $el->parentNode;
        while ($node instanceof DOMElement) {
            if (strcasecmp($node->nodeName, $tag) === 0) {
                return $node;
            }
            $node = $node->parentNode;
        }
        return null;
    }

    public function headScripts(): array
    {
        return $this->elements('head script[src]');
    }

    public function headStylesheets(): array
    {
        return $this->elements('head link[rel="stylesheet"]');
    }

    public function allElementsCount(): int
    {
        return (int) $this->xpath->query('//*')->length;
    }

    private function selectorToXPath(string $selector, bool $relative): string
    {
        $axis = $relative ? './/' : '//';
        // Whitespace inside an attribute value is not a descendant combinator.
        $steps = preg_split('/\[[^\]]*\](*SKIP)(*F)|\s+/', trim($selector)) ?: [];
        $parts = array_map(fn (string $step) => $this->simpleStepToXPath($step), $steps);
        return $axis . implode('//', $parts);
    }

    private function simpleStepToXPath(string $step): string
    {
        // pseudo-class only used in the form :not([attr])
        $not = [];
        if (preg_match_all('/:not\(\[([a-zA-Z-]+)\]\)/', $step, $m)) {
            $not = $m[1];
            $step = preg_replace('/:not\(\[[a-zA-Z-]+\]\)/', '', $step) ?? $step;
        }

        if (! preg_match('/^([a-zA-Z*][a-zA-Z0-9]*)?((?:\[[^\]]+\])*)$/', $step, $m)) {
            throw new \InvalidArgumentException("Unsupported selector step: {$step}");
        }
        $tag = ($m[1] === '' || $m[1] === null) ? '*' : strtolower($m[1]);

        $predicates = [];
        if (preg_match_all('/\[([^\]]+)\]/', $m[2] ?? '', $brackets)) {
            foreach ($brackets[1] as $expr) {
                $predicates[] = $this->attrPredicateToXPath($expr);
            }
        }
        foreach ($not as $attr) {
            $predicates[] = 'not(@' . strtolower($attr) . ')';
        }

        $suffix = $predicates === [] ? '' : '[' . implode(' and ', $predicates) . ']';
        return $tag . $suffix;
    }

    private function attrPredicateToXPath(string $expr): string
    {
        // forms: attr | attr="v" | attr='v' | attr=v | attr^="v" | attr~="word"
        if (preg_match('/^([a-zA-Z-]+)$/', $expr, $m)) {
            return '@' . strtolower($m[1]);
        }
        if (preg_match('/^([a-zA-Z-]+)(\^|~|\*)?=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\]]*))\s*$/', $expr, $m)) {
            $attr = strtolower($m[1]);
            $op = $m[2] ?? '=';
            $value = $m[3] !== '' ? $m[3] : ($m[4] !== '' ? $m[4] : ($m[5] ?? ''));
            $value = str_replace("'", '', $value); // XPath-quoted with single quotes; values never legitimately carry them here
            return match ($op) {
                '^' => "starts-with(@{$attr}, '{$value}')",
                '*' => "contains(@{$attr}, '{$value}')",
                '~' => "contains(concat(' ', normalize-space(@{$attr}), ' '), ' {$value} ')",
                default => "@{$attr} = '{$value}'",
            };
        }
        throw new \InvalidArgumentException("Unsupported attribute predicate: [{$expr}]");
    }
}
